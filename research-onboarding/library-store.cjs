'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_CATEGORIES = [
  { id: 'uncategorized', name: '未分类', builtin: true },
  { id: 'theory', name: '理论框架' },
  { id: 'method', name: '研究方法' },
  { id: 'key', name: '核心文献' },
  { id: 'toread', name: '待读' },
];

const SAFE_USER_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;

let cachedDb = null;
let cachedDataDir = '';

function resolveDataDir() {
  return path.resolve(process.env.ZHIXU_DATA_DIR || path.join(__dirname, 'data'));
}

function ensureDirs(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'fulltext', 'shared_oa'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'fulltext', 'users'), { recursive: true });
}

function sanitizeUserId(raw) {
  if (raw && typeof raw === 'object' && raw.headers) {
    return 'local-default';
  }
  const str = String(raw || '').trim();
  return SAFE_USER_RE.test(str) ? str : 'local-default';
}

function sanitizeId(raw, fallbackPrefix = 'id') {
  const str = String(raw || '').trim();
  if (SAFE_ID_RE.test(str) && !str.includes('..')) return str;
  return `${fallbackPrefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function getDb() {
  const dataDir = resolveDataDir();
  if (cachedDb && cachedDataDir === dataDir) return cachedDb;
  if (cachedDb) {
    try { cachedDb.close(); } catch (_) {}
    cachedDb = null;
  }
  ensureDirs(dataDir);
  const dbPath = path.join(dataDir, 'zhixu-library.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS library_works (
      id TEXT PRIMARY KEY,
      doi TEXT,
      pmid TEXT,
      pmcid TEXT,
      arxiv_id TEXT,
      wanfang_id TEXT,
      title TEXT NOT NULL,
      title_zh TEXT,
      authors_json TEXT,
      year TEXT,
      venue TEXT,
      issn TEXT,
      gbt_type TEXT,
      language TEXT,
      is_preprint INTEGER DEFAULT 0,
      published_doi TEXT,
      is_retracted INTEGER DEFAULT 0,
      peer_review_status TEXT,
      source_dbs_json TEXT,
      abstract TEXT,
      abstract_zh TEXT,
      verification_status TEXT,
      verified_at INTEGER,
      raw_json TEXT,
      created_at INTEGER,
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS fulltext_assets (
      asset_id TEXT PRIMARY KEY,
      work_id TEXT,
      storage_scope TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      file_name TEXT,
      mime_type TEXT,
      file_format TEXT,
      file_path TEXT NOT NULL,
      size_bytes INTEGER,
      sha256 TEXT NOT NULL,
      license TEXT,
      source_url TEXT,
      parse_status TEXT DEFAULT 'pending',
      page_count INTEGER DEFAULT 0,
      extracted_text TEXT,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS user_library_entries (
      entry_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      work_id TEXT NOT NULL,
      category_json TEXT,
      source_type TEXT,
      origin TEXT,
      personal_notes TEXT,
      private_asset_ids_json TEXT,
      record_json TEXT NOT NULL,
      saved_at INTEGER,
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS user_categories (
      user_id TEXT PRIMARY KEY,
      categories_json TEXT NOT NULL,
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS document_chunks (
      chunk_id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      work_id TEXT,
      section_name TEXT,
      page_start INTEGER DEFAULT 0,
      page_end INTEGER DEFAULT 0,
      text_content TEXT NOT NULL,
      token_count INTEGER DEFAULT 0,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS source_configs (
      source_key TEXT PRIMARY KEY,
      enabled INTEGER DEFAULT 1,
      api_base TEXT,
      config_json TEXT,
      rate_limit_rps REAL,
      last_verified_at INTEGER,
      verification_status TEXT DEFAULT 'unverified',
      verification_summary TEXT,
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS source_verification_logs (
      log_id TEXT PRIMARY KEY,
      source_key TEXT NOT NULL,
      probe_query TEXT,
      passed INTEGER NOT NULL,
      checked_count INTEGER DEFAULT 0,
      valid_id_ratio REAL DEFAULT 0,
      error_detail TEXT,
      result_json TEXT,
      verified_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS journal_tier_issn (
      issn TEXT PRIMARY KEY,
      journal_name TEXT,
      tier_tags_json TEXT,
      catalog_version TEXT,
      updated_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_entries_user ON user_library_entries(user_id, saved_at DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_work ON fulltext_assets(work_id);
    CREATE INDEX IF NOT EXISTS idx_assets_sha_scope ON fulltext_assets(sha256, storage_scope);
    CREATE INDEX IF NOT EXISTS idx_chunks_asset ON document_chunks(asset_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_work ON document_chunks(work_id);
    CREATE INDEX IF NOT EXISTS idx_verif_logs_source ON source_verification_logs(source_key, verified_at DESC);
  `);
  cachedDb = db;
  cachedDataDir = dataDir;
  return db;
}

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try { return JSON.parse(raw); } catch (_) { return fallback; }
}

function computeCanonicalWorkId(record) {
  const doi = String(record.doi || '').trim().toLowerCase();
  if (doi) return `doi:${doi}`;
  const pmid = String(record.pmid || '').trim();
  if (pmid) return `pmid:${pmid}`;
  const arxivId = String(record.arxivId || record.arxiv_id || '').trim().toLowerCase();
  if (arxivId) return `arxiv:${arxivId}`;
  const docId = String(record.docId || record.wanfang_id || '').trim();
  if (docId) return `wf:${docId}`;
  const provider = String(record.provider || '').trim().toLowerCase();
  const sourceId = String(record.sourceId || '').trim();
  if (provider && sourceId) return `${provider}:${sourceId}`;
  return sanitizeId(record.id, 'work');
}

function upsertWorkRecord(db, record, now) {
  const workId = computeCanonicalWorkId(record);
  const title = String(record.title || '未命名文献').trim() || '未命名文献';
  const authors = Array.isArray(record.authors)
    ? record.authors
    : String(record.author || '').split(/[;,、；]/).map(s => s.trim()).filter(Boolean);
  const sourceDbs = Array.isArray(record.sourceRefs)
    ? [...new Set(record.sourceRefs.map(s => s?.provider).filter(Boolean))]
    : (record.provider ? [record.provider] : []);
  const isPreprint = (record.isPreprint || record.type === 'R' || ['arxiv', 'chinaxiv', 'biorxiv', 'medrxiv'].includes(String(record.provider || '').toLowerCase())) ? 1 : 0;

  db.prepare(`
    INSERT INTO library_works (
      id, doi, pmid, pmcid, arxiv_id, wanfang_id, title, title_zh, authors_json,
      year, venue, issn, gbt_type, language, is_preprint, published_doi, is_retracted,
      peer_review_status, source_dbs_json, abstract, abstract_zh, verification_status,
      verified_at, raw_json, created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?
    )
    ON CONFLICT(id) DO UPDATE SET
      doi = COALESCE(NULLIF(excluded.doi, ''), library_works.doi),
      pmid = COALESCE(NULLIF(excluded.pmid, ''), library_works.pmid),
      pmcid = COALESCE(NULLIF(excluded.pmcid, ''), library_works.pmcid),
      arxiv_id = COALESCE(NULLIF(excluded.arxiv_id, ''), library_works.arxiv_id),
      wanfang_id = COALESCE(NULLIF(excluded.wanfang_id, ''), library_works.wanfang_id),
      title = COALESCE(NULLIF(excluded.title, ''), library_works.title),
      title_zh = COALESCE(NULLIF(excluded.title_zh, ''), library_works.title_zh),
      authors_json = COALESCE(NULLIF(excluded.authors_json, '[]'), library_works.authors_json),
      year = COALESCE(NULLIF(excluded.year, ''), library_works.year),
      venue = COALESCE(NULLIF(excluded.venue, ''), library_works.venue),
      issn = COALESCE(NULLIF(excluded.issn, ''), library_works.issn),
      gbt_type = COALESCE(NULLIF(excluded.gbt_type, ''), library_works.gbt_type),
      language = COALESCE(NULLIF(excluded.language, ''), library_works.language),
      abstract = COALESCE(NULLIF(excluded.abstract, ''), library_works.abstract),
      abstract_zh = COALESCE(NULLIF(excluded.abstract_zh, ''), library_works.abstract_zh),
      raw_json = excluded.raw_json,
      updated_at = excluded.updated_at
  `).run(
    workId,
    String(record.doi || ''),
    String(record.pmid || ''),
    String(record.pmcid || ''),
    String(record.arxivId || record.arxiv_id || ''),
    String(record.docId || record.wanfang_id || ''),
    title,
    String(record.titleZh || record.title_zh || ''),
    JSON.stringify(authors),
    String(record.year || ''),
    String(record.source || record.venue || ''),
    String(record.issn || ''),
    String(record.type || 'J'),
    String(record.language || ''),
    isPreprint,
    String(record.publishedDoi || ''),
    record.isRetracted ? 1 : 0,
    String(record.peerReviewStatus || (isPreprint ? 'preprint' : 'unknown')),
    JSON.stringify(sourceDbs),
    String(record.abstract || ''),
    String(record.abstractZh || record.abstract_zh || ''),
    String(record.verificationStatus || 'unverified'),
    record.verifiedAt || null,
    JSON.stringify(record),
    now,
    now
  );
  return workId;
}

function getUserState(rawUserId) {
  const userId = sanitizeUserId(rawUserId);
  const db = getDb();
  const rows = db.prepare(`
    SELECT entry_id, record_json, saved_at, updated_at
    FROM user_library_entries
    WHERE user_id = ?
    ORDER BY saved_at DESC, updated_at DESC, entry_id
  `).all(userId);
  const items = rows.map(row => safeJsonParse(row.record_json, null)).filter(Boolean);
  const catRow = db.prepare('SELECT categories_json FROM user_categories WHERE user_id = ?').get(userId);
  const categories = catRow ? safeJsonParse(catRow.categories_json, DEFAULT_CATEGORIES) : DEFAULT_CATEGORIES.map(c => ({ ...c }));
  const revision = crypto.createHash('sha256').update(JSON.stringify([items, categories])).digest('hex');
  return { userId, items, categories, revision };
}

function upsertItem(rawUserId, record) {
  if (!record || !record.title) throw Object.assign(new Error('缺少题名，无法保存题录。'), { status: 400, code: 'INVALID_RECORD' });
  const userId = sanitizeUserId(rawUserId);
  const db = getDb();
  const now = Date.now();
  const entryId = sanitizeId(record.id, 'lib');
  const normalized = { ...record, id: entryId };
  const assetIds = Array.isArray(normalized.attachments) ? normalized.attachments.map(a => a?.id).filter(Boolean) : [];
  db.exec('BEGIN');
  try {
    const workId = upsertWorkRecord(db, normalized, now);
    db.prepare(`
      INSERT INTO user_library_entries (
        entry_id, user_id, work_id, category_json, source_type, origin,
        personal_notes, private_asset_ids_json, record_json, saved_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(entry_id) DO UPDATE SET
        work_id = excluded.work_id,
        category_json = excluded.category_json,
        source_type = excluded.source_type,
        origin = excluded.origin,
        personal_notes = excluded.personal_notes,
        private_asset_ids_json = excluded.private_asset_ids_json,
        record_json = excluded.record_json,
        updated_at = excluded.updated_at
    `).run(
      entryId,
      userId,
      workId,
      JSON.stringify(Array.isArray(normalized.categories) ? normalized.categories : ['uncategorized']),
      String(normalized.sourceType || 'personal'),
      String(normalized.origin || ''),
      String(normalized.notes || normalized.personalNotes || ''),
      JSON.stringify(assetIds),
      JSON.stringify(normalized),
      Number(normalized.savedAt) || now,
      now
    );
    db.exec('COMMIT');
    return { entryId, workId, record: normalized };
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function syncUserState(rawUserId, { items, categories, baseRevision, deletedIds = [] } = {}) {
  const userId = sanitizeUserId(rawUserId);
  const db = getDb();
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!baseRevision || baseRevision !== getUserState(userId).revision) {
      throw Object.assign(Error('文献库已更新，请刷新合并后再同步。'),{status:409,code:'STALE_LIBRARY'});
    }
    if (!Array.isArray(deletedIds) || deletedIds.some(id => typeof id !== 'string' || !SAFE_ID_RE.test(id))) {
      throw Object.assign(Error('删除列表格式不正确。'),{status:400,code:'INVALID_DELETES'});
    }
    if (Array.isArray(items)) {
      for (const rec of items) {
        if (!rec || !rec.title) continue;
        const entryId = sanitizeId(rec.id, 'lib');
        const normalized = { ...rec, id: entryId };
        const workId = upsertWorkRecord(db, normalized, now);
        const assetIds = Array.isArray(normalized.attachments) ? normalized.attachments.map(a => a?.id).filter(Boolean) : [];
        db.prepare(`
          INSERT INTO user_library_entries (
            entry_id, user_id, work_id, category_json, source_type, origin,
            personal_notes, private_asset_ids_json, record_json, saved_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(entry_id) DO UPDATE SET
            work_id = excluded.work_id,
            category_json = excluded.category_json,
            source_type = excluded.source_type,
            origin = excluded.origin,
            personal_notes = excluded.personal_notes,
            private_asset_ids_json = excluded.private_asset_ids_json,
            record_json = excluded.record_json,
            updated_at = excluded.updated_at
        `).run(
          entryId,
          userId,
          workId,
          JSON.stringify(Array.isArray(normalized.categories) ? normalized.categories : ['uncategorized']),
          String(normalized.sourceType || 'personal'),
          String(normalized.origin || ''),
          String(normalized.notes || normalized.personalNotes || ''),
          JSON.stringify(assetIds),
          JSON.stringify(normalized),
          Number(normalized.savedAt) || now,
          now
        );
      }
    }
    const delStmt = db.prepare('DELETE FROM user_library_entries WHERE user_id = ? AND entry_id = ?');
    for (const id of deletedIds) delStmt.run(userId, id);
    if (Array.isArray(categories) && categories.length) {
      db.prepare(`
        INSERT INTO user_categories (user_id, categories_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET categories_json = excluded.categories_json, updated_at = excluded.updated_at
      `).run(userId, JSON.stringify(categories), now);
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
  return getUserState(userId);
}

function deleteItem(rawUserId, rawEntryId) {
  const userId = sanitizeUserId(rawUserId);
  const entryId = sanitizeId(rawEntryId, 'lib');
  const db = getDb();
  const res = db.prepare('DELETE FROM user_library_entries WHERE user_id = ? AND entry_id = ?').run(userId, entryId);
  return { deleted: res.changes > 0, entryId };
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitLongText(text, sectionName, maxLen = 1200) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out = [];
  for (let i = 0; i < clean.length; i += maxLen) {
    const slice = clean.slice(i, i + maxLen).trim();
    if (slice) out.push({ sectionName, textContent: slice, pageStart: 0, pageEnd: 0 });
  }
  return out;
}

function extractAndChunk(buffer, fileFormat) {
  const fmt = String(fileFormat || '').toLowerCase();
  if (fmt === 'pdf') {
    const head = buffer.subarray(0, 1024);
    if (!head.includes(Buffer.from('%PDF-'))) {
      throw Object.assign(new Error('文件头不是有效 PDF。'), { status: 400, code: 'INVALID_PDF' });
    }
    const rawStr = buffer.toString('latin1');
    const matches = rawStr.match(/\/Type\s*\/Page\b/g);
    const pageCount = matches ? matches.length : 0;
    return { parseStatus: 'stored', pageCount, extractedText: '', chunks: [] };
  }

  if (fmt === 'xml') {
    const xmlText = buffer.toString('utf8');
    const bodyMatch = xmlText.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    const scope = bodyMatch ? bodyMatch[1] : xmlText;
    const chunks = [];
    const secRegex = /<sec\b[^>]*>([\s\S]*?)<\/sec>/gi;
    let secMatch;
    let matchedSections = false;
    while ((secMatch = secRegex.exec(scope)) !== null) {
      matchedSections = true;
      const block = secMatch[1];
      const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
      const secTitle = titleMatch ? decodeXmlEntities(titleMatch[1]) : '正文节';
      const bodyOnly = titleMatch ? block.replace(titleMatch[0], '') : block;
      const text = decodeXmlEntities(bodyOnly);
      chunks.push(...splitLongText(text, secTitle));
    }
    if (!matchedSections) {
      const pMatches = [...scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => decodeXmlEntities(m[1])).filter(Boolean);
      const text = pMatches.length ? pMatches.join('\n\n') : decodeXmlEntities(scope);
      chunks.push(...splitLongText(text, '正文'));
    }
    const extractedText = chunks.map(c => `[${c.sectionName}] ${c.textContent}`).join('\n\n').slice(0, 200000);
    return { parseStatus: chunks.length ? 'parsed' : 'stored', pageCount: 0, extractedText, chunks };
  }

  if (fmt === 'html' || fmt === 'htm') {
    let html = buffer.toString('utf8')
      .replace(/<(script|style|noscript|iframe|object)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|div|h1|h2|h3|h4|li|tr)>/gi, '\n');
    const plain = decodeXmlEntities(html);
    const chunks = splitLongText(plain, '正文');
    return { parseStatus: chunks.length ? 'parsed' : 'stored', pageCount: 0, extractedText: plain.slice(0, 200000), chunks };
  }

  if (fmt === 'txt' || fmt === 'md') {
    const plain = buffer.toString('utf8').trim();
    const chunks = splitLongText(plain, '正文');
    return { parseStatus: chunks.length ? 'parsed' : 'stored', pageCount: 0, extractedText: plain.slice(0, 200000), chunks };
  }

  return { parseStatus: 'stored', pageCount: 0, extractedText: '', chunks: [] };
}

function inferFormat(fileName, mimeType, explicitFormat) {
  const exp = String(explicitFormat || '').trim().toLowerCase();
  if (exp) return exp;
  const ext = path.extname(String(fileName || '')).replace(/^\./, '').toLowerCase();
  if (ext) return ext;
  const mime = String(mimeType || '').toLowerCase();
  if (mime.includes('pdf')) return 'pdf';
  if (mime.includes('xml')) return 'xml';
  if (mime.includes('html')) return 'html';
  if (mime.includes('text/plain')) return 'txt';
  return 'bin';
}

function saveAsset(rawUserId, { assetId, workId = '', fileName = 'original.pdf', mimeType = 'application/pdf', fileFormat = '', storageScope = 'user_private', license = '', sourceUrl = '', buffer }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw Object.assign(new Error('附件内容为空。'), { status: 400, code: 'EMPTY_ASSET' });
  }
  const userId = sanitizeUserId(rawUserId);
  const scope = storageScope === 'shared_oa' ? 'shared_oa' : 'user_private';
  const safeAssetId = sanitizeId(assetId, 'asset');
  const fmt = inferFormat(fileName, mimeType, fileFormat);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const dataDir = resolveDataDir();
  ensureDirs(dataDir);

  const db = getDb();
  const parsed = extractAndChunk(buffer, fmt);
  let targetRelPath = '';

  if (scope === 'shared_oa') {
    const existing = db.prepare('SELECT file_path FROM fulltext_assets WHERE sha256 = ? AND storage_scope = ? LIMIT 1').get(sha256, 'shared_oa');
    if (existing && existing.file_path && fs.existsSync(path.join(dataDir, existing.file_path))) {
      targetRelPath = existing.file_path;
    } else {
      const subDir = sha256.slice(0, 2);
      const absDir = path.join(dataDir, 'fulltext', 'shared_oa', subDir);
      fs.mkdirSync(absDir, { recursive: true });
      targetRelPath = path.join('fulltext', 'shared_oa', subDir, `${sha256}.${fmt}`);
      fs.writeFileSync(path.join(dataDir, targetRelPath), buffer);
    }
  } else {
    const absDir = path.join(dataDir, 'fulltext', 'users', userId);
    fs.mkdirSync(absDir, { recursive: true });
    targetRelPath = path.join('fulltext', 'users', userId, `${safeAssetId}.${fmt}`);
    fs.writeFileSync(path.join(dataDir, targetRelPath), buffer);
  }

  const now = Date.now();
  const ownerId = scope === 'shared_oa' ? 'shared' : userId;
  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO fulltext_assets (
        asset_id, work_id, storage_scope, owner_user_id, file_name, mime_type,
        file_format, file_path, size_bytes, sha256, license, source_url,
        parse_status, page_count, extracted_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_id) DO UPDATE SET
        work_id = COALESCE(NULLIF(excluded.work_id, ''), fulltext_assets.work_id),
        file_name = excluded.file_name,
        mime_type = excluded.mime_type,
        file_format = excluded.file_format,
        file_path = excluded.file_path,
        size_bytes = excluded.size_bytes,
        sha256 = excluded.sha256,
        parse_status = excluded.parse_status,
        page_count = excluded.page_count,
        extracted_text = excluded.extracted_text
    `).run(
      safeAssetId,
      String(workId || ''),
      scope,
      ownerId,
      String(fileName || `${safeAssetId}.${fmt}`),
      String(mimeType || 'application/octet-stream'),
      fmt,
      targetRelPath,
      buffer.length,
      sha256,
      String(license || ''),
      String(sourceUrl || ''),
      parsed.parseStatus,
      parsed.pageCount,
      parsed.extractedText,
      now
    );

    db.prepare('DELETE FROM document_chunks WHERE asset_id = ?').run(safeAssetId);
    const insChunk = db.prepare(`
      INSERT INTO document_chunks (chunk_id, asset_id, work_id, section_name, page_start, page_end, text_content, token_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    parsed.chunks.forEach((c, idx) => {
      insChunk.run(
        `${safeAssetId}:c${idx}`,
        safeAssetId,
        String(workId || ''),
        c.sectionName,
        c.pageStart,
        c.pageEnd,
        c.textContent,
        c.textContent.length,
        now
      );
    });
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  return {
    assetId: safeAssetId,
    workId: String(workId || ''),
    storageScope: scope,
    ownerUserId: ownerId,
    fileName: String(fileName || `${safeAssetId}.${fmt}`),
    mimeType: String(mimeType || 'application/octet-stream'),
    fileFormat: fmt,
    sizeBytes: buffer.length,
    sha256,
    parseStatus: parsed.parseStatus,
    pageCount: parsed.pageCount,
    chunkCount: parsed.chunks.length,
    createdAt: now,
  };
}

function getAssetForUser(rawUserId, rawAssetId, { metadataOnly = false } = {}) {
  const userId = sanitizeUserId(rawUserId);
  const assetId = sanitizeId(rawAssetId, 'asset');
  const db = getDb();
  const row = db.prepare('SELECT * FROM fulltext_assets WHERE asset_id = ?').get(assetId);
  if (!row) throw Object.assign(new Error('原文附件不存在。'), { status: 404, code: 'ASSET_NOT_FOUND' });
  if (row.storage_scope !== 'shared_oa' && row.owner_user_id !== userId) {
    throw Object.assign(new Error('无权访问该私有原文附件。'), { status: 403, code: 'ASSET_FORBIDDEN' });
  }
  const absPath = path.join(resolveDataDir(), row.file_path);
  const stats = fs.statSync(absPath, { throwIfNoEntry: false });
  if (!stats?.isFile()) {
    throw Object.assign(new Error('后端原文文件已缺失。'), { status: 404, code: 'ASSET_FILE_MISSING' });
  }
  if (metadataOnly) return { meta: row, size: stats.size };
  const buffer = fs.readFileSync(absPath);
  return { meta: row, buffer };
}

function deleteAssetForUser(rawUserId, rawAssetId) {
  const userId = sanitizeUserId(rawUserId);
  const assetId = sanitizeId(rawAssetId, 'asset');
  const db = getDb();
  const row = db.prepare('SELECT * FROM fulltext_assets WHERE asset_id = ?').get(assetId);
  if (!row) return { deleted: false };
  if (row.storage_scope !== 'shared_oa' && row.owner_user_id !== userId) {
    throw Object.assign(new Error('无权删除该私有原文附件。'), { status: 403, code: 'ASSET_FORBIDDEN' });
  }
  const referenced=db.prepare(`SELECT 1 FROM user_library_entries e, json_each(e.private_asset_ids_json) a
    WHERE a.value=? LIMIT 1`).get(assetId);
  if(referenced)throw Object.assign(Error('仍有文献引用此附件。'),{status:409,code:'ASSET_IN_USE'});
  db.prepare('DELETE FROM document_chunks WHERE asset_id = ?').run(assetId);
  db.prepare('DELETE FROM fulltext_assets WHERE asset_id = ?').run(assetId);
  const refCount = db.prepare('SELECT COUNT(*) AS cnt FROM fulltext_assets WHERE file_path = ?').get(row.file_path)?.cnt || 0;
  if (refCount === 0) {
    const absPath = path.join(resolveDataDir(), row.file_path);
    try { if (fs.existsSync(absPath)) fs.unlinkSync(absPath); } catch (_) {}
  }
  return { deleted: true, assetId };
}

function getChunks({ userId: rawUserId, assetId = '', workId = '' }) {
  const userId = sanitizeUserId(rawUserId);
  const db = getDb();
  if (assetId) {
    const safeAsset = sanitizeId(assetId, 'asset');
    const asset = db.prepare('SELECT storage_scope, owner_user_id FROM fulltext_assets WHERE asset_id = ?').get(safeAsset);
    if (!asset) return [];
    if (asset.storage_scope !== 'shared_oa' && asset.owner_user_id !== userId) {
      throw Object.assign(new Error('无权查看该原文切片。'), { status: 403, code: 'ASSET_FORBIDDEN' });
    }
    return db.prepare('SELECT chunk_id, asset_id, work_id, section_name, page_start, page_end, text_content, token_count FROM document_chunks WHERE asset_id = ? ORDER BY chunk_id').all(safeAsset);
  }
  if (workId) {
    return db.prepare(`
      SELECT c.chunk_id, c.asset_id, c.work_id, c.section_name, c.page_start, c.page_end, c.text_content, c.token_count
      FROM document_chunks c
      JOIN fulltext_assets a ON a.asset_id = c.asset_id
      WHERE c.work_id = ? AND (a.storage_scope = 'shared_oa' OR a.owner_user_id = ?)
      ORDER BY c.chunk_id
    `).all(String(workId), userId);
  }
  return [];
}

function getSourceConfigRow(sourceKey) {
  const db = getDb();
  return db.prepare('SELECT * FROM source_configs WHERE source_key = ?').get(String(sourceKey));
}

function listSourceConfigRows() {
  const db = getDb();
  return db.prepare('SELECT * FROM source_configs').all();
}

function saveSourceConfigRow({ sourceKey, enabled, apiBase = '', configJson = '{}', rateLimitRps = null, lastVerifiedAt = undefined, verificationStatus = undefined, verificationSummary = undefined }) {
  const db = getDb();
  const now = Date.now();
  const existing = getSourceConfigRow(sourceKey);
  const nextEnabled = enabled === undefined ? (existing ? existing.enabled : 1) : (enabled ? 1 : 0);
  const nextApiBase = apiBase || (existing ? existing.api_base : '');
  const nextConfig = configJson !== undefined ? configJson : (existing ? existing.config_json : '{}');
  const nextRps = rateLimitRps !== null && rateLimitRps !== undefined ? rateLimitRps : (existing ? existing.rate_limit_rps : null);
  const nextVerifiedAt = lastVerifiedAt !== undefined ? lastVerifiedAt : (existing ? existing.last_verified_at : null);
  const nextVerifStatus = verificationStatus !== undefined ? verificationStatus : (existing ? existing.verification_status : 'unverified');
  const nextSummary = verificationSummary !== undefined ? verificationSummary : (existing ? existing.verification_summary : '');

  db.prepare(`
    INSERT INTO source_configs (source_key, enabled, api_base, config_json, rate_limit_rps, last_verified_at, verification_status, verification_summary, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_key) DO UPDATE SET
      enabled = excluded.enabled,
      api_base = excluded.api_base,
      config_json = excluded.config_json,
      rate_limit_rps = excluded.rate_limit_rps,
      last_verified_at = excluded.last_verified_at,
      verification_status = excluded.verification_status,
      verification_summary = excluded.verification_summary,
      updated_at = excluded.updated_at
  `).run(String(sourceKey), nextEnabled, String(nextApiBase || ''), String(nextConfig || '{}'), nextRps, nextVerifiedAt, String(nextVerifStatus || 'unverified'), String(nextSummary || ''), now);
  return getSourceConfigRow(sourceKey);
}

function addVerificationLog({ sourceKey, probeQuery, passed, checkedCount, validIdRatio, errorDetail = '', resultJson = '{}' }) {
  const db = getDb();
  const now = Date.now();
  const logId = `v_${now}_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO source_verification_logs (log_id, source_key, probe_query, passed, checked_count, valid_id_ratio, error_detail, result_json, verified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(logId, String(sourceKey), String(probeQuery || ''), passed ? 1 : 0, Number(checkedCount) || 0, Number(validIdRatio) || 0, String(errorDetail || ''), String(resultJson || '{}'), now);
  return { logId, verifiedAt: now };
}

function listVerificationLogs(sourceKey = '', limit = 20) {
  const db = getDb();
  if (sourceKey) {
    return db.prepare('SELECT * FROM source_verification_logs WHERE source_key = ? ORDER BY verified_at DESC LIMIT ?').all(String(sourceKey), Number(limit) || 20);
  }
  return db.prepare('SELECT * FROM source_verification_logs ORDER BY verified_at DESC LIMIT ?').all(Number(limit) || 20);
}

module.exports = {
  DEFAULT_CATEGORIES,
  close() { cachedDb?.close(); cachedDb = null; },
  getDb,
  resolveDataDir,
  sanitizeUserId,
  sanitizeId,
  computeCanonicalWorkId,
  getUserState,
  upsertItem,
  syncUserState,
  deleteItem,
  saveAsset,
  getAssetForUser,
  deleteAssetForUser,
  getChunks,
  getSourceConfigRow,
  listSourceConfigRows,
  saveSourceConfigRow,
  addVerificationLog,
  listVerificationLogs,
};
