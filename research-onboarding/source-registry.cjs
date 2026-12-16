'use strict';

const store = require('./library-store.cjs');

const SOURCES = [
  {
    key: 'wanfang',
    name: '万方数据（AI Hub）',
    category: '中文核心期刊与学位论文',
    apiBase: 'https://api.wfdata.com',
    rateLimitNote: '由服务端 WFDATA_APP_KEY 控制配额',
    credentialFields: [],
    verifiable: true,
    probeQuery: '机器学习',
  },
  {
    key: 'openalex',
    name: 'OpenAlex',
    category: '国际全学科元数据与 OA 定位',
    apiBase: 'https://api.openalex.org',
    rateLimitNote: '免费账号每日 $1 额度，单篇免费',
    credentialFields: [
      { key: 'OPENALEX_API_KEY', label: 'OPENALEX_API_KEY（可选）', secret: true, placeholder: '留空可使用匿名基础额度' },
    ],
    verifiable: true,
    probeQuery: 'machine learning',
  },
  {
    key: 'crossref',
    name: 'Crossref',
    category: '全球 DOI 权威校验与图书兜底',
    apiBase: 'https://api.crossref.org',
    rateLimitNote: '配置 mailto 进入 Polite Pool（10 req/s）',
    credentialFields: [
      { key: 'CROSSREF_MAILTO', label: 'Crossref Polite Pool 邮箱 (mailto)', secret: false, placeholder: 'example@university.edu.cn' },
    ],
    verifiable: true,
    probeQuery: '10.1038/nature12373',
  },
  {
    key: 'pubmed',
    name: 'PubMed (NCBI)',
    category: '生物医学权威文献索引',
    apiBase: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/',
    rateLimitNote: '无 Key 3 req/s；配置 NCBI_API_KEY 后 10 req/s',
    credentialFields: [
      { key: 'NCBI_API_KEY', label: 'NCBI_API_KEY（可选）', secret: true, placeholder: '填写可提升至 10 req/s' },
      { key: 'NCBI_EMAIL', label: 'NCBI_EMAIL（可选）', secret: false, placeholder: '联系邮箱' },
    ],
    verifiable: true,
    probeQuery: 'diabetes',
  },
  {
    key: 'europepmc',
    name: 'Europe PMC',
    category: '医学与生命科学开放全文 (JATS XML)',
    apiBase: 'https://www.ebi.ac.uk/europepmc/webservices/rest/',
    rateLimitNote: '无需密钥，直连开放全文与元数据',
    credentialFields: [],
    verifiable: true,
    probeQuery: 'diabetes',
  },
  {
    key: 'doaj',
    name: 'DOAJ 开放期刊',
    category: '同行评审中外文开放获取期刊',
    apiBase: 'https://doaj.org/api/',
    rateLimitNote: '免费公开 REST API（元数据 CC0）',
    credentialFields: [],
    verifiable: true,
    probeQuery: 'education',
  },
  {
    key: 'doab',
    name: 'DOAB 开放图书（本地索引）',
    category: '同行评审开放获取学术专著（59,208 条）',
    apiBase: 'local://catalog-data/doab.json.gz',
    rateLimitNote: '本地离线索引，零外部限流',
    credentialFields: [],
    verifiable: true,
    probeQuery: 'machine learning',
  },
  {
    key: 'openlibrary',
    name: 'Open Library',
    category: '国际图书馆藏与 ISBN 书目',
    apiBase: 'https://openlibrary.org',
    rateLimitNote: '服务端内置 1 req/s 节流保护',
    credentialFields: [],
    verifiable: true,
    probeQuery: 'machine learning',
  },
  {
    key: 'modern_books',
    name: '现代书籍（Google Books / Crossref）',
    category: '中外文出版图书书目检索',
    apiBase: 'https://www.googleapis.com/books/v1',
    rateLimitNote: 'Google Books 优先，未配置 Key 时自动用 Crossref 兜底',
    credentialFields: [
      { key: 'GOOGLE_BOOKS_API_KEY', label: 'GOOGLE_BOOKS_API_KEY（可选）', secret: true, placeholder: '未填时自动使用 Crossref 书籍检索' },
    ],
    verifiable: true,
    probeQuery: '机器学习',
  },
  {
    key: 'semanticscholar',
    name: 'Semantic Scholar（凭据预留）',
    category: '引文图谱与关联推荐（Phase 2 接入）',
    apiBase: 'https://api.semanticscholar.org/graph/v1',
    rateLimitNote: '配置 S2_API_KEY 可获 1 req/s 专用额度',
    credentialFields: [
      { key: 'S2_API_KEY', label: 'S2_API_KEY（可选）', secret: true, placeholder: '用于后续 Phase 2 引文与推荐接入' },
    ],
    verifiable: false,
    probeQuery: '',
  },
  {
    key: 'core',
    name: 'CORE（凭据预留）',
    category: '全球机构仓储 OA 全文（Phase 2 接入）',
    apiBase: 'https://api.core.ac.uk/v3',
    rateLimitNote: '获取全文需免费申请 CORE_API_KEY',
    credentialFields: [
      { key: 'CORE_API_KEY', label: 'CORE_API_KEY（可选）', secret: true, placeholder: '用于后续 Phase 2 OA 全文补全' },
    ],
    verifiable: false,
    probeQuery: '',
  },
  {
    key: 'unpaywall',
    name: 'Unpaywall（凭据预留）',
    category: '按 DOI 探测合法 OA PDF（Phase 2 接入）',
    apiBase: 'https://api.unpaywall.org/v2',
    rateLimitNote: '需真实邮箱参数（占位邮箱将被 HTTP 422 拒绝）',
    credentialFields: [
      { key: 'UNPAYWALL_EMAIL', label: 'UNPAYWALL_EMAIL（真实邮箱）', secret: false, placeholder: 'example@university.edu.cn' },
    ],
    verifiable: false,
    probeQuery: '',
  },
];

const SOURCE_MAP = new Map(SOURCES.map(s => [s.key, s]));

function parseConfigJson(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '***';
  return `${s.slice(0, 2)}***${s.slice(-4)}`;
}

function getRuntimeCredential(envKey) {
  const key = String(envKey || '').trim();
  if (!key) return '';
  const rows = store.listSourceConfigRows();
  for (const row of rows) {
    const cfg = parseConfigJson(row.config_json);
    const val = cfg?.credentials?.[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return String(process.env[key] || '').trim();
}

function isSourceEnabled(sourceKey) {
  const row = store.getSourceConfigRow(sourceKey);
  if (!row) return true;
  return Number(row.enabled) !== 0;
}

function getStatusPayload(context = {}) {
  const rows = new Map(store.listSourceConfigRows().map(r => [r.source_key, r]));
  const recentLogs = store.listVerificationLogs('', 30);
  const logsBySource = new Map();
  for (const log of recentLogs) {
    if (!logsBySource.has(log.source_key)) logsBySource.set(log.source_key, []);
    logsBySource.get(log.source_key).push({
      logId: log.log_id,
      probeQuery: log.probe_query,
      passed: Boolean(log.passed),
      checkedCount: log.checked_count,
      validIdRatio: log.valid_id_ratio,
      errorDetail: log.error_detail,
      verifiedAt: log.verified_at,
      result: parseConfigJson(log.result_json),
    });
  }

  const items = SOURCES.map(def => {
    const row = rows.get(def.key);
    const cfg = parseConfigJson(row?.config_json);
    const creds = {};
    const credentialStatus = {};
    for (const f of def.credentialFields) {
      const saved = String(cfg?.credentials?.[f.key] || '').trim();
      const envVal = String(process.env[f.key] || '').trim();
      const active = saved || envVal;
      creds[f.key] = f.secret ? maskSecret(active) : active;
      credentialStatus[f.key] = {
        configured: Boolean(active),
        from: saved ? 'workbench' : (envVal ? 'env' : 'none'),
        maskedValue: f.secret ? maskSecret(active) : active,
      };
    }

    let configured = true;
    if (def.key === 'wanfang') configured = Boolean(context.wanfangConfigured);
    else if (def.key === 'semanticscholar') configured = Boolean(getRuntimeCredential('S2_API_KEY'));
    else if (def.key === 'core') configured = Boolean(getRuntimeCredential('CORE_API_KEY'));
    else if (def.key === 'unpaywall') configured = Boolean(getRuntimeCredential('UNPAYWALL_EMAIL'));

    return {
      key: def.key,
      name: def.name,
      category: def.category,
      apiBase: def.key === 'wanfang' && context.wanfangApiBase ? context.wanfangApiBase : def.apiBase,
      rateLimitNote: def.rateLimitNote,
      enabled: row ? Number(row.enabled) !== 0 : true,
      configured,
      verifiable: def.verifiable,
      probeQuery: def.probeQuery,
      credentialFields: def.credentialFields,
      credentials: creds,
      credentialStatus,
      verificationStatus: row?.verification_status || 'unverified',
      verificationSummary: row?.verification_summary || '',
      lastVerifiedAt: row?.last_verified_at || null,
      recentLogs: (logsBySource.get(def.key) || []).slice(0, 3),
    };
  });

  return { sources: items };
}

function updateSourceConfig(body) {
  const sourceKey = String(body?.sourceKey || '').trim();
  const def = SOURCE_MAP.get(sourceKey);
  if (!def) {
    throw Object.assign(new Error('未知数据源标识。'), { status: 400, code: 'UNKNOWN_SOURCE' });
  }
  const existingRow = store.getSourceConfigRow(sourceKey);
  const existingCfg = parseConfigJson(existingRow?.config_json);
  const nextCreds = { ...(existingCfg.credentials || {}) };
  const incomingCreds = body?.credentials && typeof body.credentials === 'object' ? body.credentials : {};

  for (const field of def.credentialFields) {
    if (!Object.hasOwn(incomingCreds, field.key)) continue;
    const raw = String(incomingCreds[field.key] ?? '').trim();
    if (!raw) {
      delete nextCreds[field.key];
      continue;
    }
    if (field.secret && raw.includes('***')) continue; // keep existing secret if masked placeholder echoed
    if (/[\r\n]/.test(raw) || raw.length > 256) {
      throw Object.assign(new Error(`${field.label} 格式无效。`), { status: 400, code: 'INVALID_CREDENTIAL' });
    }
    if (!field.secret && /email|mailto/i.test(field.key) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      throw Object.assign(new Error('请输入合法邮箱地址（占位邮箱将被上游拒绝）。'), { status: 400, code: 'INVALID_EMAIL' });
    }
    nextCreds[field.key] = raw;
  }

  const enabled = body?.enabled === undefined ? (existingRow ? Number(existingRow.enabled) !== 0 : true) : Boolean(body.enabled);
  store.saveSourceConfigRow({
    sourceKey,
    enabled,
    apiBase: def.apiBase,
    configJson: JSON.stringify({ ...existingCfg, credentials: nextCreds }),
  });

  return { sourceKey, enabled };
}

function hasValidIdentifier(sourceKey, rec) {
  if (!rec || typeof rec !== 'object') return false;
  const doi = String(rec.doi || '').trim();
  const doiOk = /^10\.\d{4,9}\/[^\s<>"']+$/i.test(doi);
  const pmidOk = /^\d{1,10}$/.test(String(rec.pmid || '').trim());
  const pmcidOk = /^PMC\d{1,10}$/i.test(String(rec.pmcid || '').trim());
  const sid = String(rec.sourceId || '').trim();

  switch (sourceKey) {
    case 'wanfang':
      return Boolean(sid || rec.docId);
    case 'openalex':
      return /^https:\/\/openalex\.org\/W\d+|^W\d+/i.test(sid) || doiOk;
    case 'crossref':
      return doiOk;
    case 'pubmed':
      return pmidOk;
    case 'europepmc':
      return pmidOk || pmcidOk || doiOk || Boolean(sid);
    case 'doaj':
      return /^[a-f0-9]{16,64}$/i.test(sid) || doiOk || Boolean(rec.url);
    case 'doab':
      return Boolean(sid || rec.isbn || doiOk);
    case 'openlibrary':
      return /^\/works\/OL\d+W$/i.test(sid) || /^\/books\/OL\d+M$/i.test(sid);
    case 'modern_books':
      return Boolean(sid || doiOk || rec.isbn);
    default:
      return Boolean(sid || doiOk);
  }
}

async function crossCheckSingleDoi(doi) {
  const mailto = getRuntimeCredential('CROSSREF_MAILTO');
  const url = new URL('https://api.crossref.org/works/' + encodeURIComponent(doi));
  if (mailto) url.searchParams.set('mailto', mailto);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': mailto ? `zhixu-workbench/1.0 (mailto:${mailto})` : 'zhixu-workbench/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.message?.title?.[0]) return { status: 'matched', via: 'Crossref' };
    }
    if (response.status !== 404 && !response.ok) {
      return { status: 'skipped', message: `Crossref 返回 HTTP ${response.status}` };
    }
  } catch (err) {
    return { status: 'skipped', message: err.message };
  }
  try {
    const handleUrl = 'https://doi.org/api/handles/' + doi.split('/').map(encodeURIComponent).join('/');
    const hResp = await fetch(handleUrl, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (hResp.ok) {
      const hData = await hResp.json();
      if (hData?.responseCode === 1) return { status: 'matched', via: 'doi.org' };
    }
    if (hResp.status === 404) return { status: 'not_found', message: doi };
    return { status: 'skipped', message: `doi.org 返回 HTTP ${hResp.status}` };
  } catch (err) {
    return { status: 'skipped', message: err.message };
  }
}

async function crossCheckDois(sample) {
  const doiCandidates = [...new Set(sample.map(r => String(r?.doi || '').trim()).filter(d => /^10\.\d{4,9}\/[^\s<>"']+$/i.test(d)))].slice(0, 3);
  if (!doiCandidates.length) return { passed: true, detail: '样本未含 DOI，已按原生权威 ID 校验通过' };
  const matched = [];
  const missing = [];
  const skipped = [];
  for (const doi of doiCandidates) {
    const res = await crossCheckSingleDoi(doi);
    if (res.status === 'matched') matched.push(`${doi} (${res.via})`);
    else if (res.status === 'not_found') missing.push(doi);
    else skipped.push(doi);
  }
  if (matched.length > 0) {
    const note = missing.length ? `；另有 ${missing.length} 条未解析 (${missing.join(', ')})` : '';
    return { passed: true, detail: `跨库核验 ${matched.length}/${doiCandidates.length} 条 DOI 真实存在 (${matched[0]})${note}` };
  }
  if (skipped.length === doiCandidates.length) {
    return { passed: true, detail: `DOI 抽检超时或限流（已跳过）：${skipped.join(', ')}` };
  }
  return { passed: false, detail: `抽检样本 DOI 均未在 Crossref / doi.org 解析：${missing.join(', ')}` };
}

async function verifySingleSource(sourceKey, helpers) {
  const def = SOURCE_MAP.get(sourceKey);
  if (!def) throw Object.assign(new Error(`未知数据源：${sourceKey}`), { status: 400, code: 'UNKNOWN_SOURCE' });
  if (!def.verifiable) {
    return {
      sourceKey,
      name: def.name,
      passed: false,
      skipped: true,
      summary: '该数据源为 Phase 2 凭据预留项，当前仅校验凭据格式。',
      checks: [],
    };
  }

  const startedAt = Date.now();
  const checks = [];
  let records = [];
  let rawProbeError = '';
  let silentFailureDetected = false;

  try {
    if (sourceKey === 'wanfang') {
      const data = await helpers.wanfangProbe(def.probeQuery);
      records = Array.isArray(data?.records) ? data.records : [];
    } else if (sourceKey === 'openalex') {
      const data = await helpers.literature.search(new URLSearchParams({ q: def.probeQuery, source: 'papers', page: '1' }));
      records = Array.isArray(data?.records) ? data.records : [];
    } else if (sourceKey === 'crossref') {
      const data = await helpers.literature.search(new URLSearchParams({ q: def.probeQuery, source: 'papers', page: '1' }));
      records = Array.isArray(data?.records) ? data.records : [];
    } else if (sourceKey === 'pubmed') {
      const data = await helpers.literature.search(new URLSearchParams({ q: def.probeQuery, source: 'medical', page: '1' }));
      records = Array.isArray(data?.records) ? data.records : [];
    } else if (sourceKey === 'europepmc') {
      records = await helpers.literature.probeEuropePmc(def.probeQuery);
    } else if (sourceKey === 'doaj') {
      const data = await helpers.literature.search(new URLSearchParams({ q: def.probeQuery, source: 'doaj', page: '1' }));
      records = Array.isArray(data?.records) ? data.records : [];
    } else if (sourceKey === 'doab') {
      const data = await helpers.literature.search(new URLSearchParams({ q: def.probeQuery, source: 'books', page: '1' }));
      records = Array.isArray(data?.records) ? data.records : [];
    } else if (sourceKey === 'openlibrary') {
      const data = await helpers.literature.search(new URLSearchParams({ q: def.probeQuery, source: 'openlibrary', page: '1' }));
      records = Array.isArray(data?.records) ? data.records : [];
    } else if (sourceKey === 'modern_books') {
      const data = await helpers.books.modern(new URLSearchParams({ q: def.probeQuery, titleOnly: '0' }));
      records = Array.isArray(data?.records) ? data.records : [];
    }
  } catch (err) {
    rawProbeError = err?.message || '探针请求失败';
  }

  const latencyMs = Date.now() - startedAt;
  const connected = !rawProbeError;
  checks.push({
    name: '1. 连通性与响应耗时',
    passed: connected,
    detail: connected ? `成功响应（${latencyMs} ms）` : rawProbeError,
  });

  if (connected) {
    const hasErrorTitle = records.some(r => /^error$/i.test(String(r?.title || '').trim()));
    if (!Array.isArray(records) || records.length === 0 || hasErrorTitle) silentFailureDetected = true;
  }
  checks.push({
    name: '2. HTTP 200 静默失败拦截',
    passed: connected && !silentFailureDetected,
    detail: !connected
      ? '连接未成功，跳过'
      : silentFailureDetected
        ? '返回结果为空或包含异常 Error 伪装条目'
        : `返回 ${records.length} 条有效结构记录`,
  });

  const sample = records.slice(0, 12);
  const metadataValidCount = sample.filter(r => {
    const titleOk = String(r?.title || '').trim().length >= 2;
    const auxOk = Boolean(String(r?.author || '').trim() || String(r?.source || '').trim() || String(r?.year || '').trim() || String(r?.firstPublishedYear || '').trim());
    return titleOk && auxOk;
  }).length;
  const metadataRatio = sample.length ? metadataValidCount / sample.length : 0;
  const metadataPassed = sample.length > 0 && metadataRatio >= 0.8;
  checks.push({
    name: '3. 必填元数据完整性',
    passed: metadataPassed,
    detail: sample.length ? `${metadataValidCount}/${sample.length} 条具备完整题名与作者/来源/年份（${Math.round(metadataRatio * 100)}%）` : '无样本记录',
  });

  const idValidCount = sample.filter(r => hasValidIdentifier(sourceKey, r)).length;
  const validIdRatio = sample.length ? idValidCount / sample.length : 0;
  const idPassed = sample.length > 0 && validIdRatio >= 0.8;
  checks.push({
    name: '4. 权威标识符规范校验',
    passed: idPassed,
    detail: sample.length ? `${idValidCount}/${sample.length} 条通过权威 ID 正则校验（${Math.round(validIdRatio * 100)}%）` : '无样本记录',
  });

  let crossCheckPassed = true;
  let crossCheckDetail = '无样本记录';
  if (sample.length) {
    if (sourceKey === 'crossref') {
      const doiCandidate = sample.find(r => /^10\.\d{4,9}\/[^\s<>"']+$/i.test(String(r?.doi || '').trim()));
      crossCheckDetail = doiCandidate ? `Crossref 原生 DOI 格式合法 (${doiCandidate.doi})` : 'Crossref 样本未含 DOI';
    } else {
      const cc = await crossCheckDois(sample);
      crossCheckPassed = cc.passed;
      crossCheckDetail = cc.detail;
    }
  }
  checks.push({
    name: '5. 跨库 DOI 真实性抽检',
    passed: sample.length > 0 && crossCheckPassed,
    detail: sample.length ? crossCheckDetail : '无样本记录',
  });

  const passed = checks.slice(0, 4).every(c => c.passed) && crossCheckPassed;
  const verificationStatus = passed ? 'verified' : 'failed';
  const summary = passed
    ? `通过真实性核验（${latencyMs} ms · ${sample.length} 条样本 · 权威 ID 率 ${Math.round(validIdRatio * 100)}%）`
    : (checks.find(c => !c.passed)?.detail || '真实性核验未通过');

  const sampleTitles = sample.slice(0, 3).map(r => ({
    title: r.title,
    year: r.year || r.firstPublishedYear || '',
    doi: r.doi || '',
    id: r.pmid || r.sourceId || '',
  }));

  const log = store.addVerificationLog({
    sourceKey,
    probeQuery: def.probeQuery,
    passed,
    checkedCount: sample.length,
    validIdRatio,
    errorDetail: passed ? '' : summary,
    resultJson: JSON.stringify({ latencyMs, checks, sampleTitles }),
  });

  store.saveSourceConfigRow({
    sourceKey,
    apiBase: def.apiBase,
    lastVerifiedAt: log.verifiedAt,
    verificationStatus,
    verificationSummary: summary,
  });

  return {
    sourceKey,
    name: def.name,
    passed,
    verificationStatus,
    latencyMs,
    checkedCount: sample.length,
    validIdRatio,
    summary,
    checks,
    sampleTitles,
    verifiedAt: log.verifiedAt,
  };
}

async function verifySource(targetKey, helpers) {
  if (!targetKey || targetKey === 'all') {
    const targets = SOURCES.filter(s => s.verifiable && isSourceEnabled(s.key)).map(s => s.key);
    const results = [];
    for (const key of targets) {
      results.push(await verifySingleSource(key, helpers));
    }
    const passedCount = results.filter(r => r.passed).length;
    return {
      all: true,
      total: results.length,
      passedCount,
      failedCount: results.length - passedCount,
      results,
    };
  }
  const single = await verifySingleSource(targetKey, helpers);
  return { all: false, result: single };
}

module.exports = {
  SOURCES,
  getRuntimeCredential,
  isSourceEnabled,
  getStatusPayload,
  updateSourceConfig,
  verifySource,
};
