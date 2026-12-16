/* 知序工作台 · 万方 API 后端代理
 * 用途：浏览器只访问本服务；AppKey 只存在于服务端环境变量，绝不进入前端。
 * 启动：WFDATA_APP_KEY=你的key node server.cjs
 * 端口：默认 8766（与原有纯静态 qa-server.cjs 的 8765 错开）。
 */
'use strict';

const seat = require('./local-seat.cjs').configure(process.env);
const http = require('http');
const fs = require('fs');
const path = require('path');
const ai = require('./ai.cjs');
const review = require('./review-checklist.cjs');
const literature = require('./literature.cjs');
const books = require('./book-sources.cjs');
const libraryStore = require('./library-store.cjs');
const {storeBackup} = require('./disk-backup.cjs');
const sourceRegistry = require('./source-registry.cjs');

const ROOT = path.resolve(__dirname, '../论文写作工作台-HTML版');
const PORT = Number(process.env.PORT || 8766);
const HOST = '127.0.0.1'; // The local edition has one OS owner, no remote accounts.
const APP_KEY = String(process.env.WFDATA_APP_KEY || process.env.WANFANG_APP_KEY || '').trim();
const integrations = require('./integrations.cjs');
const API_BASE = String(process.env.WFDATA_API_BASE || 'https://api.wfdata.com').replace(/\/$/, '');
// 万方官方下载接口：GET，鉴权头是 X-Ca-AppKey（与检索/详情的 X-App-Key 不同）。
const FULLTEXT_URL = String(process.env.WFDATA_FULLTEXT_URL || 'https://api.wfdata.com/openwanfang/fulltextDownloadStream').trim();
const FULLTEXT_STATUS_URL = String(process.env.WFDATA_FULLTEXT_STATUS_URL || 'https://api.wfdata.com/openwanfang/fulltext/status').trim();
const CACHE_TTL_MS = Math.max(0, Number(process.env.WF_CACHE_TTL || 600)) * 1000;
const cache = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

const COLLECTION_BY_TYPE = {
  J: ['OpenPeriodicalChi'],
  D: ['OpenThesis'],
  C: ['OpenConference'],
  P: ['OpenPatent'],
  S: ['OpenStandard'],
  R: ['OpenNstr'],
  Z: ['OpenClaw'],
  M: [],
  N: [],
};

const TYPE_CODE = {
  Periodical: 'J', OpenPeriodical: 'J', OpenPeriodicalChi: 'J', OpenPeriodicalEng: 'J',
  Thesis: 'D', OpenThesis: 'D', Degree: 'D',
  Conference: 'C', OpenConference: 'C',
  Patent: 'P', OpenPatent: 'P',
  Standard: 'S', OpenStandard: 'S',
  Claw: 'Z', OpenClaw: 'Z',
  Nstr: 'R', OpenNstr: 'R',
  Cstad: 'Z', OpenCstad: 'Z',
};

// 检索结果里的 collection 是 Periodical/Thesis，getDoc 要求 OpenPeriodicalChi/OpenThesis。
const DETAIL_COLLECTION = {
  J: 'OpenPeriodicalChi', Periodical: 'OpenPeriodicalChi', OpenPeriodical: 'OpenPeriodicalChi',
  D: 'OpenThesis', Thesis: 'OpenThesis', Degree: 'OpenThesis',
  C: 'OpenConference', Conference: 'OpenConference',
  P: 'OpenPatent', Patent: 'OpenPatent',
  S: 'OpenStandard', Standard: 'OpenStandard',
  Z: 'OpenClaw', Claw: 'OpenClaw',
  R: 'OpenNstr', Nstr: 'OpenNstr',
};

function json(res, status, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

function fail(res, status, code, message, extra = {}) {
  json(res, status, { ok: false, error: { code, message, ...extra } });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const limit = req.url === '/api/library/sync' ? 16 * 1024 * 1024 : 1024 * 1024;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413, code: 'PAYLOAD_TOO_LARGE' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > limit) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(Object.assign(new Error('请求体不是合法 JSON'), { status:400, code:'BAD_JSON' })); }
    });
    req.on('error', reject);
  });
}

function readBuffer(req, maxBytes = 50 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('文件体积超过 ' + (maxBytes / 1048576) + ' MB 上限'), { status: 413, code: 'PAYLOAD_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) resolve(Buffer.concat(chunks, total));
    });
    req.on('error', err => {
      if (!settled) reject(err);
    });
  });
}

function checkSameOrigin(req) {
  const { origin, host, 'sec-fetch-site': fetchSite } = req.headers;
  if ((fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') || (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
    throw Object.assign(new Error('仅允许从工作台同源页面发起操作。'), { status: 403, code: 'INVALID_ORIGIN' });
  }
}

function isLocalRequest(req) {
  const host = req.headers.host || '';
  const remote = req.socket?.remoteAddress || '';
  if (seat) return remote === HOST && host === seat.host + ':' + req.socket.localPort;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote) && /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host);
}

function first(value) {
  if (Array.isArray(value)) {
    const found = value.find(v => v !== '' && v !== null && v !== undefined);
    return found === undefined ? '' : found;
  }
  return value === null || value === undefined ? '' : value;
}

function list(value) {
  if (value === null || value === undefined || value === '') return [];
  return (Array.isArray(value) ? value : [value]).map(v => String(v)).filter(Boolean);
}

// 万方详情接口会把字段包成 { stringValue / numberValue / boolValue / listValue } 结构，
// 这里统一拆包，避免详情面板出现 [object Object]。
function unwrap(value) {
  if (Array.isArray(value)) return value.map(unwrap);
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return unwrap(value.stringValue);
  if ('numberValue' in value) return value.numberValue;
  if ('boolValue' in value) return value.boolValue;
  if ('listValue' in value) {
    const inner = value.listValue || {};
    return unwrap(inner.values || []);
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = unwrap(item);
  return out;
}

function pick(fields, names) {
  for (const name of names) if (fields[name] !== undefined && fields[name] !== null) return fields[name];
  return undefined;
}

function prefixedDocId(typeRaw, id) {
  if (!id) return '';
  const prefix = TYPE_CODE[typeRaw] ? Object.keys(TYPE_CODE).find(k => TYPE_CODE[k] === TYPE_CODE[typeRaw] && k.length < 20) : 'Periodical';
  const safePrefix = /^[A-Za-z]+$/.test(String(prefix)) ? prefix : 'Periodical';
  return `${safePrefix}_${String(id).trim()}`;
}

function normalizeDoc(doc) {
  const fields = {};
  if (doc.fields && typeof doc.fields === 'object') Object.assign(fields, unwrap(doc.fields));
  for (const [key, value] of Object.entries(doc)) {
    if (key === 'fields' || key === 'uid') continue;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) Object.assign(fields, unwrap(value));
    else if (value !== null && typeof value !== 'object' && fields[key] === undefined) fields[key] = unwrap(value);
  }

  const typeRaw = String(first(pick(fields, ['Type'])) || doc.resource_type || doc.resourceType || 'Periodical');
  const type = TYPE_CODE[typeRaw] || 'J';
  const id = String(first(pick(fields, ['Id', 'id', 'DocId'])) || '');
  const title = String(first(pick(fields, ['Title', 'ArticleTitle', 'name'])) || '未命名文献');
  const author = list(pick(fields, ['Creator', 'Author', 'CreatorForSearch'])).join('; ') || '作者待补充';
  const year = String(first(pick(fields, ['PublishYear', 'Year', 'Date'])) || '');
  const sourceFields = type === 'D'
    ? ['OriginalOrganization', 'OrganizationNorm', 'Organization']
    : ['PeriodicalTitle', 'JournalTitle', 'MeetingTitle', 'Publisher', 'Organization'];
  const source = String(first(pick(fields, sourceFields)) || '来源待补充');
  const abstractOf = first(pick(fields, ['Abstract', 'Summary', 'Description']));
  const abstract = abstractOf ? String(abstractOf) : '';
  const keywords = list(pick(fields, ['Keywords', 'Keyword']));
  const doi = String(first(pick(fields, ['DOI'])) || '');
  const volume = String(first(pick(fields, ['Volume', 'VolumeNum'])) || '');
  const issue = String(first(pick(fields, ['Issue', 'IssueNum'])) || '');
  const page = String(first(pick(fields, ['Page', 'PageNo', 'PageRange'])) || '');
  const organization = list(pick(fields, ['AuthorOrg', 'Organization', 'OrganizationNew', 'FirstOrganization'])).join('; ');
  const fund = list(pick(fields, ['Fund'])).join('; ');
  const issn = String(first(pick(fields, ['ISSN'])) || '');
  const cn = String(first(pick(fields, ['CN', 'CNNumber'])) || '');
  const language = String(first(pick(fields, ['Language'])) || '');
  const citedCount = Number(first(pick(fields, ['CitedCount', 'CitedScore'])) || 0) || 0;
  const rawFulltext = pick(fields, ['HasFulltext']);
  const hasFulltext = rawFulltext === true || rawFulltext === 'true' || rawFulltext === 1;
  const availability = hasFulltext ? 'fulltext' : (abstract ? 'abstract' : 'citation');

  return {
    id: `wf_${typeRaw}_${id || Math.random().toString(36).slice(2)}`,
    provider: 'wanfang',
    sourceId: id,
    docId: prefixedDocId(typeRaw, id),
    collection: String(doc.resource_type || doc.resourceType || typeRaw),
    title,
    author,
    year,
    source,
    type,
    doi,
    volume,
    issue,
    page,
    organization,
    fund,
    issn,
    cn,
    language,
    citedCount,
    keywords,
    abstract,
    availability,
    hasFulltext,
    origin: '在线检索',
  };
}

function buildPQ(text, yearFrom, yearTo) {
  const raw = String(text || '').trim().replace(/[“”]/g, '"');
  const doi = literature.doiOf(raw);
  let base;
  if (doi) {
    const clauses = [...new Set([doi, doi.toLowerCase()])].map(value => `DOI:"${value.replace(/\\/g, '\\\\')}"`);
    base = clauses.length === 1 ? clauses[0] : `(${clauses.join(' OR ')})`;
  } else {
    const clean = value => value.replace(/["\[\]{}()]/g, ' ').replace(/\s+/g, ' ').trim();
    const term = clean(raw);
    if (!term) return '';
    const words = /\p{Script=Han}/u.test(term)
      ? [...new Set([...(raw.match(/"[^"]+"|[^\s"]+/g) || [])].map(clean).filter(Boolean))]
      : [term];
    const clauses = words.map(word => `标题:"${word}" OR 关键词:"${word}" OR 摘要:"${word}"`);
    base = clauses.length === 1 ? clauses[0] : clauses.map(clause => `(${clause})`).join(' AND ');
  }
  const from = /^\d{4}$/.test(String(yearFrom || '')) ? String(yearFrom) : '';
  const to = /^\d{4}$/.test(String(yearTo || '')) ? String(yearTo) : '';
  if (!from && !to) return base;
  return `(${base}) AND 年份:[${from || '1900'} TO ${to || '*'}]`;
}

async function upstream(pathname, body) {
  if (!APP_KEY) {
    const err = new Error('服务端尚未配置检索服务密钥，无法调用在线检索。');
    err.code = 'NOT_CONFIGURED';
    err.status = 503;
    throw err;
  }
  let response;
  try {
    response = await fetch(`${API_BASE}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-App-Key': APP_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    const err = new Error('连接检索服务失败：' + (e && e.message ? e.message : '网络错误'));
    err.code = 'UPSTREAM_UNREACHABLE';
    err.status = 502;
    throw err;
  }
  let payload = null;
  try { payload = await response.json(); } catch (_) { payload = null; }
  if (!response.ok) {
    const err = new Error('检索服务返回错误');
    err.status = response.status;
    err.code = response.status === 452 ? 'MONEY_NOT_ENOUGH'
      : response.status === 401 || response.status === 403 ? 'UNAUTHORIZED'
        : response.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR';
    err.detail = payload && (payload.message || payload.error || payload.code) || '';
    throw err;
  }
  return payload || {};
}

function handleError(res, e) {
  const status = e && e.status ? e.status : 500;
  const code = e && e.code ? e.code : 'INTERNAL_ERROR';
  const message = e && e.message ? e.message : '服务内部错误';
  const detail = e && e.detail ? { detail: e.detail } : {};
  if (code === 'MONEY_NOT_ENOUGH') {
    return fail(res, status, code, '检索服务账户余额不足，请检查订阅用量后再试。', detail);
  }
  if (code === 'UNAUTHORIZED') {
    return fail(res, status, code, '检索服务拒绝了当前密钥，请确认密钥有效且已订阅对应接口。', detail);
  }
  if (code === 'RATE_LIMITED') {
    return fail(res, status, code, '全文服务请求过于频繁，请稍后重试。', detail);
  }
  if (code === 'FULLTEXT_NOT_FOUND') {
    return fail(res, status, code, '该文献暂未提供可下载全文。', detail);
  }
  if (code === 'PAPER_NOT_FOUND') {
    return fail(res, status, code, '未找到该文献，请确认题录标识。', detail);
  }
  if (code === 'BAD_DOC_ID') {
    return fail(res, status, code, '文献标识不正确，请从检索结果重新选择。', detail);
  }
  fail(res, status, code, message, detail);
}

async function handleStatus(req, res) {
  json(res, 200, {
    ok: true,
    mode: APP_KEY ? 'live' : 'demo',
    configured: Boolean(APP_KEY),
    apiBase: API_BASE,
    capabilities: {
      search: Boolean(APP_KEY),
      detail: Boolean(APP_KEY),
      fulltext: Boolean(APP_KEY && FULLTEXT_URL),
    },
    note: APP_KEY ? '在线检索已配置' : '未配置检索服务密钥，前端继续使用本地示例库',
  });
}

async function handleSearch(req, res) {
  if (!sourceRegistry.isSourceEnabled('wanfang')) {
    return fail(res, 503, 'SOURCE_DISABLED', '万方检索已在设置中停用。');
  }
  const body = await readJson(req);
  const q = String(body.q || body.query || '').trim();
  if (!q) return fail(res, 400, 'EMPTY_QUERY', '请输入检索词');
  const type = String(body.type || '').trim().toUpperCase();
  const yearFrom = body.yearFrom || '';
  const yearTo = body.yearTo || '';
  const rows = Math.max(1, Math.min(50, Number(body.rows) || 10));
  const start = Math.max(0, Number(body.start) || 0);
  const query = buildPQ(q, yearFrom, yearTo);

  const collections = type && COLLECTION_BY_TYPE[type]
    ? COLLECTION_BY_TYPE[type]
    : ['OpenPeriodicalChi', 'OpenThesis'];
  if (type && collections.length === 0) {
    return json(res, 200, { ok: true, mode: 'live', total: 0, records: [], note: `在线检索暂不覆盖「${type}」类型，请改用期刊或学位论文。` });
  }

  const payload = {
    collections,
    query,
    rows,
    start,
    returned_fields: ['Id', 'Type', 'Title', 'Creator', 'Keywords', 'Abstract', 'PublishYear', 'PeriodicalTitle', 'OriginalOrganization', 'OrganizationNorm', 'DOI', 'HasFulltext', 'IsOA', 'CitedCount', 'CitedScore', 'Issue', 'Page', 'PageNo', 'AuthorOrg', 'Fund', 'ISSN', 'Language'],
    sort: { sorts: [{ by: 'score', order: 'DESC' }] },
  };
  const cacheKey = JSON.stringify([query, collections, rows, start]);
  if (cache.has(cacheKey)) {
    const hit = cache.get(cacheKey);
    if (Date.now() - hit.at < CACHE_TTL_MS) return json(res, 200, { ...hit.value, cached: true });
    cache.delete(cacheKey);
  }
  const data = await upstream('/openwanfang/getQuery', payload);
  const docs = Array.isArray(data.documents) ? data.documents : [];
  const records = docs.map(normalizeDoc).filter(r => r.sourceId);
  const totalValue = pick(data, ['numFound', 'num_found']);
  const total = totalValue === undefined || totalValue === null ? records.length : Number(totalValue) || 0;
  const value = {
    ok: true,
    mode: 'live',
    total,
    start,
    rows,
    hasMore: start + records.length < total,
    records,
    query,
  };
  cache.set(cacheKey, { at: Date.now(), value });
  json(res, 200, value);
}

async function handleDetail(req, res) {
  const body = await readJson(req);
  const id = String(body.id || '').trim();
  if (!id) return fail(res, 400, 'EMPTY_ID', '缺少文献 ID');
  const requested = String(body.collection || '').trim();
  const collection = DETAIL_COLLECTION[requested] || 'OpenPeriodicalChi';
  const data = await upstream('/openwanfang/getDoc', {
    collection,
    id,
    returned_fields: ['Id', 'Type', 'Title', 'Creator', 'Keywords', 'Abstract', 'PublishYear', 'PeriodicalTitle', 'OriginalOrganization', 'OrganizationNorm', 'DOI', 'HasFulltext', 'IsOA', 'CitedCount', 'CitedScore', 'Issue', 'Page', 'PageNo', 'AuthorOrg', 'Fund', 'ISSN', 'Language', 'PublishDate', 'CN', 'FulltextOnlineDate'],
  });
  const doc = data.document || data.doc || data;
  json(res, 200, { ok: true, mode: 'live', collection, record: normalizeDoc(doc) });
}

function validDocId(docId) {
  return /^[A-Za-z]+_.{1,200}$/.test(docId) && !/[\r\n]/.test(docId);
}

function withDocId(base, docId) {
  if (base.includes('{docId}')) return base.replace('{docId}', encodeURIComponent(docId));
  return base + (base.includes('?') ? '&' : '?') + 'docId=' + encodeURIComponent(docId);
}

function fulltextUpstreamError(status, payload) {
  const upstreamCode = String((payload && (payload.code || (payload.status && payload.status.code))) || '');
  const message = String((payload && (payload.msg || payload.message)) || '');
  const code = status === 429 ? 'RATE_LIMITED'
    : status === 452 || upstreamCode === 'moneyNotEnough' ? 'MONEY_NOT_ENOUGH'
    : status === 401 || status === 403 || upstreamCode === 'userExpired' ? 'UNAUTHORIZED'
      : upstreamCode === 'fulltextNotFound' ? 'FULLTEXT_NOT_FOUND'
        : upstreamCode === 'paperNotFound' ? 'PAPER_NOT_FOUND'
          : upstreamCode === 'docIdFormatError' || upstreamCode === 'parameterEmpty' ? 'BAD_DOC_ID'
            : 'UPSTREAM_ERROR';
  return Object.assign(new Error(message || '全文服务返回错误'), { status, code, detail: upstreamCode });
}

async function handleFulltextStatus(req, res, url) {
  const docId = String(url.searchParams.get('docId') || '').trim();
  if (!validDocId(docId)) return fail(res, 400, 'BAD_DOC_ID', '文献标识格式不正确');
  if (!APP_KEY) return fail(res, 503, 'NOT_CONFIGURED', '服务端尚未配置 WFDATA_APP_KEY。');
  let response;
  try {
    response = await fetch(withDocId(FULLTEXT_STATUS_URL, docId), {
      headers: { 'X-Ca-AppKey': APP_KEY },
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    return fail(res, 502, 'UPSTREAM_UNREACHABLE', '连接全文状态服务失败：' + (e && e.message ? e.message : '网络错误'));
  }
  let payload = {};
  try { payload = await response.json(); } catch (_) {}
  if (!response.ok) return handleError(res, fulltextUpstreamError(response.status, payload));
  const code = String((payload.status && payload.status.code) || '');
  const data = payload.data || {};
  const rawPrice = data.price;
  const amount = typeof rawPrice === 'number' || (typeof rawPrice === 'string' && rawPrice.trim())
    ? Number(rawPrice) : NaN;
  const price = Number.isFinite(amount) && amount >= 0 ? amount : null;
  const available = code === '200' && Number(data.doc_status) === 1;
  json(res, 200, {
    ok: true,
    available,
    code,
    msg: String((payload.status && payload.status.msg) || ''),
    price,
    priceYuan: price === null ? null : Math.round(price) / 100,
    fileMd5: String(data.file_md5 || ''),
    downloadUrl: String(data.download_url || ''),
  });
}

async function handleFulltext(req, res, url) {
  const docId = String(url.searchParams.get('docId') || '').trim();
  if (!validDocId(docId)) return fail(res, 400, 'BAD_DOC_ID', '文献标识格式不正确');
  if (!APP_KEY || !FULLTEXT_URL) return fail(res, 501, 'FULLTEXT_NOT_CONFIGURED', '全文下载未配置。');
  let response;
  try {
    response = await fetch(withDocId(FULLTEXT_URL, docId), {
      headers: { 'X-Ca-AppKey': APP_KEY, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    return fail(res, 502, 'UPSTREAM_UNREACHABLE', '连接全文下载接口失败：' + (e && e.message ? e.message : '网络错误'));
  }
  if (!response.ok) {
    let payload = {};
    try { payload = await response.json(); } catch (_) {}
    return handleError(res, fulltextUpstreamError(response.status, payload));
  }
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  if (contentType.includes('application/json')) {
    const data = await response.json();
    return json(res, 200, { ok: true, ...data });
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const ext = contentType.includes('html') ? 'html' : 'pdf';
  const filename = 'fulltext-' + docId.replace(/[^\w.-]/g, '_').slice(0, 80) + '.' + ext;
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Content-Disposition': 'inline; filename="' + filename + '"',
    'Cache-Control': 'no-store',
  });
  res.end(buffer);
}

function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const file = path.resolve(ROOT, '.' + pathname);
  if (file !== path.join(ROOT, 'index.html') && !file.startsWith(ROOT + path.sep)) {
    return fail(res, 403, 'FORBIDDEN', '禁止访问');
  }
  fs.readFile(file, (err, buffer) => {
    if (err) return fail(res, 404, 'NOT_FOUND', '文件不存在');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(buffer);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    if (!isLocalRequest(req) || req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['x-zhixu-user']) {
      return fail(res,403,'LOCAL_ONLY','此版本只允许本机单用户直接访问。');
    }
    const url = new URL(req.url, 'http://localhost');
    if (seat) {
      checkSameOrigin(req);
      if (!await seat.allow(req,res,url,readBuffer)) return;
    }
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    checkSameOrigin(req);
    if (url.pathname === '/api/workspace/backup' && req.method === 'POST') {
      if (req.headers['x-zhixu-backup'] !== '1') return fail(res,400,'INVALID_BACKUP','请通过本机备份功能保存。');
      const saved = await storeBackup(await readBuffer(req, 128 * 1024 * 1024));
      return json(res,200,{ok:true,...saved});
    }
    if (url.pathname.startsWith('/api/review/')) return await review.handle(req,res,url.pathname);
    if (url.pathname.startsWith('/api/ai/')) return await ai.handle(req,res,url.pathname);
    if (url.pathname.startsWith('/api/integrations/')) {
      const result = await integrations.handle(req, url, readJson);
      return json(res, 200, { ok: true, ...result });
    }
    if (url.pathname === '/api/wf/status' && req.method === 'GET') return await handleStatus(req, res);
    if (url.pathname === '/api/wf/search' && req.method === 'POST') return await handleSearch(req, res);
    if (url.pathname === '/api/wf/detail' && req.method === 'POST') return await handleDetail(req, res);
    if (url.pathname === '/api/wf/fulltext/status' && req.method === 'GET') return await handleFulltextStatus(req, res, url);
    if (url.pathname === '/api/wf/fulltext' && req.method === 'GET') return await handleFulltext(req, res, url);
    if (req.method === 'GET' && url.pathname === '/api/books/modern') {
      return json(res, 200, { ok: true, ...await books.modern(url.searchParams) });
    }
    if (url.pathname === '/api/books/classical' || url.pathname === '/api/books/classical/item') {
      return fail(res, 410, 'SOURCE_REMOVED', '公版古籍（archive-cadal）源已下线，请使用 DOAJ 开放期刊或现代书籍检索。');
    }

    // --- P0-1: 图书馆题录与分权原文后端持久化 ---
    if (url.pathname === '/api/library/state' && req.method === 'GET') {
      const userId = libraryStore.sanitizeUserId(req);
      return json(res, 200, { ok: true, ...libraryStore.getUserState(userId) });
    }
    if (url.pathname === '/api/library/sync' && req.method === 'POST') {
      checkSameOrigin(req);
      const userId = libraryStore.sanitizeUserId(req);
      const body = await readJson(req);
      return json(res, 200, { ok: true, ...libraryStore.syncUserState(userId, body || {}) });
    }
    if (url.pathname === '/api/library/items' && req.method === 'POST') {
      checkSameOrigin(req);
      const userId = libraryStore.sanitizeUserId(req);
      const body = await readJson(req);
      const saved = libraryStore.upsertItem(userId, body?.record || body);
      return json(res, 200, { ok: true, ...saved });
    }
    if (url.pathname.startsWith('/api/library/items/') && req.method === 'DELETE') {
      checkSameOrigin(req);
      const userId = libraryStore.sanitizeUserId(req);
      const entryId = decodeURIComponent(url.pathname.slice('/api/library/items/'.length));
      return json(res, 200, { ok: true, ...libraryStore.deleteItem(userId, entryId) });
    }
    if (url.pathname === '/api/library/assets' && req.method === 'POST') {
      checkSameOrigin(req);
      const userId = libraryStore.sanitizeUserId(req);
      const contentType = String(req.headers['content-type'] || '');
      let assetInput;
      if (contentType.includes('application/json')) {
        const body = await readJson(req);
        const buf = Buffer.from(String(body?.base64 || ''), 'base64');
        assetInput = {
          assetId: body?.assetId,
          workId: body?.workId,
          fileName: body?.fileName || 'original.pdf',
          mimeType: body?.mimeType || 'application/pdf',
          fileFormat: body?.fileFormat || '',
          storageScope: body?.storageScope === 'shared_oa' ? 'shared_oa' : 'user_private',
          license: body?.license || '',
          sourceUrl: body?.sourceUrl || '',
          buffer: buf,
        };
      } else {
        const buf = await readBuffer(req);
        const rawName = req.headers['x-file-name'] ? decodeURIComponent(String(req.headers['x-file-name'])) : 'original.pdf';
        assetInput = {
          assetId: req.headers['x-asset-id'],
          workId: req.headers['x-work-id'],
          fileName: rawName,
          mimeType: contentType.split(';')[0].trim() || 'application/octet-stream',
          fileFormat: req.headers['x-file-format'] || '',
          storageScope: req.headers['x-storage-scope'] === 'shared_oa' ? 'shared_oa' : 'user_private',
          license: req.headers['x-license'] || '',
          sourceUrl: req.headers['x-source-url'] ? decodeURIComponent(String(req.headers['x-source-url'])) : '',
          buffer: buf,
        };
      }
      const asset = libraryStore.saveAsset(userId, assetInput);
      return json(res, 200, { ok: true, asset });
    }
    if (url.pathname.startsWith('/api/library/assets/') && ['GET', 'HEAD'].includes(req.method)) {
      const userId = libraryStore.sanitizeUserId(req);
      const assetId = decodeURIComponent(url.pathname.slice('/api/library/assets/'.length));
      const { meta, buffer, size } = libraryStore.getAssetForUser(userId, assetId, { metadataOnly: req.method === 'HEAD' });
      res.writeHead(200, {
        'Content-Type': meta.mime_type || 'application/octet-stream',
        'Content-Length': size ?? buffer.length,
        'Content-Disposition': `${meta.mime_type==='application/pdf'?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.file_name || 'original')}`,
        'X-Storage-Scope': meta.storage_scope,
        'X-Parse-Status': meta.parse_status || 'stored',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      return res.end(buffer);
    }
    if (url.pathname.startsWith('/api/library/assets/') && req.method === 'DELETE') {
      checkSameOrigin(req);
      const userId = libraryStore.sanitizeUserId(req);
      const assetId = decodeURIComponent(url.pathname.slice('/api/library/assets/'.length));
      return json(res, 200, { ok: true, ...libraryStore.deleteAssetForUser(userId, assetId) });
    }
    if (url.pathname === '/api/library/chunks' && req.method === 'GET') {
      const userId = libraryStore.sanitizeUserId(req);
      const chunks = libraryStore.getChunks({
        userId,
        assetId: url.searchParams.get('assetId') || '',
        workId: url.searchParams.get('workId') || '',
      });
      return json(res, 200, { ok: true, chunks });
    }
    if (url.pathname === '/api/library/fetch-original' && req.method === 'POST') {
      checkSameOrigin(req);
      const userId = libraryStore.sanitizeUserId(req);
      const body = await readJson(req);
      const rec = body?.record || body || {};
      if (!rec.title) return fail(res, 400, 'INVALID_RECORD', '缺少文献题录信息。');
      let buffer = null;
      let fileFormat = 'pdf';
      let mimeType = 'application/pdf';
      let sourceUrl = rec.fulltextUrl || rec.url || '';
      const oaId = String(rec.sourceId || '').match(/W\d{1,20}$/)?.[0] || '';
      if (rec.pmcid && rec.medicalXml) {
        buffer = await literature.openMedicalOriginal(rec.pmcid);
        fileFormat = 'xml';
        mimeType = 'application/xml';
        sourceUrl = `https://pmc.ncbi.nlm.nih.gov/articles/${rec.pmcid}/`;
      } else if (rec.provider === 'openalex' && oaId) {
        const pdf = await literature.writingPdf(oaId);
        buffer = pdf.buffer;
        sourceUrl = pdf.url;
      } else {
        return fail(res, 404, 'ORIGINAL_UNAVAILABLE', '该题录暂不支持自动抓取开放全文，请使用本地文件上传收录。');
      }
      const assetId = libraryStore.sanitizeId(`oa_${rec.id || oaId || rec.pmcid || Date.now()}`, 'oa');
      const safeTitle = String(rec.title || '文献原文').replace(/[\\/:*?"<>|]/g, '_').slice(0, 100);
      const fileName = `${safeTitle}.${fileFormat}`;
      const asset = libraryStore.saveAsset(userId, {
        assetId,
        workId: rec.id || oaId || rec.pmcid,
        fileName,
        mimeType,
        fileFormat,
        storageScope: 'shared_oa',
        license: rec.license || 'open-access',
        sourceUrl,
        buffer,
      });
      const existingAttachments = Array.isArray(rec.attachments) ? rec.attachments.filter(a => a?.id !== asset.assetId) : [];
      const attachment = {
        id: asset.assetId,
        name: asset.fileName,
        type: asset.mimeType,
        size: asset.sizeBytes,
        originalFormat: fileFormat,
        storageScope: 'shared_oa',
        parseStatus: asset.parseStatus,
        chunkCount: asset.chunkCount,
      };
      const updatedRecord = { ...rec, attachments: [...existingAttachments, attachment] };
      const saved = libraryStore.upsertItem(userId, updatedRecord);
      return json(res, 200, { ok: true, asset, attachment, record: saved.record });
    }

    // --- P0-5: 数据源状态、配置与真实性验证 ---
    if (url.pathname === '/api/sources/status' && req.method === 'GET') {
      return json(res, 200, {
        ok: true,
        ...sourceRegistry.getStatusPayload({ wanfangConfigured: Boolean(APP_KEY), wanfangApiBase: API_BASE }),
      });
    }
    if (url.pathname === '/api/sources/config' && req.method === 'POST') {
      checkSameOrigin(req);
      if (!isLocalRequest(req)) return fail(res, 403, 'LOCAL_ONLY', '数据源凭据配置仅限本机工作台修改。');
      const body = await readJson(req);
      const updated = sourceRegistry.updateSourceConfig(body);
      return json(res, 200, {
        ok: true,
        updated,
        ...sourceRegistry.getStatusPayload({ wanfangConfigured: Boolean(APP_KEY), wanfangApiBase: API_BASE }),
      });
    }
    if (url.pathname === '/api/sources/verify' && req.method === 'POST') {
      checkSameOrigin(req);
      const body = await readJson(req);
      const wanfangProbe = async q => {
        if (!APP_KEY) throw Object.assign(new Error('未配置 WFDATA_APP_KEY'), { status: 503, code: 'NOT_CONFIGURED' });
        const data = await upstream('/openwanfang/getQuery', {
          collections: ['OpenPeriodicalChi', 'OpenThesis'],
          query: buildPQ(q),
          rows: 6,
          start: 0,
          returned_fields: ['Id', 'Type', 'Title', 'Creator', 'PublishYear', 'PeriodicalTitle', 'DOI'],
          sort: { sorts: [{ by: 'score', order: 'DESC' }] },
        });
        const docs = Array.isArray(data.documents) ? data.documents : [];
        return { records: docs.map(normalizeDoc).filter(r => r.sourceId) };
      };
      const report = await sourceRegistry.verifySource(body?.sourceKey || 'all', { literature, books, wanfangProbe });
      return json(res, 200, {
        ok: true,
        report,
        ...sourceRegistry.getStatusPayload({ wanfangConfigured: Boolean(APP_KEY), wanfangApiBase: API_BASE }),
      });
    }
    if (url.pathname === '/api/literature/search' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...await literature.search(url.searchParams) });
    }
    if (url.pathname === '/api/literature/writing-pdf' && req.method === 'GET') {
      const pdf=await literature.writingPdf(url.searchParams.get('id'));
      res.writeHead(200, {'Content-Type':'application/pdf','Content-Disposition':'attachment','Content-Length':pdf.buffer.length,
        'X-Original-URL':pdf.url,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
      return res.end(pdf.buffer);
    }
    if (url.pathname === '/api/literature/medical-original' && req.method === 'GET') {
      const original = await literature.openMedicalOriginal(url.searchParams.get('pmcid'));
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff', 'Content-Length': original.length });
      return res.end(original);
    }
    fail(res, 404, 'API_NOT_FOUND', '接口不存在');
  } catch (e) {
    handleError(res, e);
  }
});

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，工作台未启动。请先关闭占用该端口的服务，再重新启动。`);
  } else {
    console.error(`工作台启动失败：${err.message}`);
  }
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  console.log(`知序工作台： http://${seat?.host || HOST}:${server.address().port}`);
  if (seat) return;
  console.log(`万方模式：${APP_KEY ? 'live（已读取服务端 AppKey）' : 'demo（未配置 WFDATA_APP_KEY，使用本地示例库）'}`);
  console.log(`API 基址：${API_BASE}`);
});
