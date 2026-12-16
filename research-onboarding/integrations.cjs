'use strict';

const ZOTERO_API = 'https://api.zotero.org';
const ZOTERO_LOCAL = 'http://127.0.0.1:23119/api/users/0';
const LOCAL_ADDRESSES = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
const ZOTERO_TYPES = { journalArticle: 'J', thesis: 'D', book: 'M', bookSection: 'M', conferencePaper: 'C', report: 'R', patent: 'P' };

function reject(status, code, message) {
  throw Object.assign(new Error(message), { status, code });
}

function apiKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!/^[\x21-\x7e]{1,256}$/.test(key)) {
    reject(400, 'INVALID_API_KEY', '请输入有效的 API 密钥。');
  }
  return key;
}

async function providerRequest(url, options, provider, local = false) {
  let response;
  try {
    response = await fetch(url, {
      ...options, redirect: 'error',
      signal: AbortSignal.timeout(local ? 5000 : 30000),
    });
  } catch (error) {
    if (local) reject(503, 'ZOTERO_UNAVAILABLE', '请启动 Zotero，并在设置 → 高级中允许本机应用通信。');
    if (error.name === 'TimeoutError') reject(504, 'UPSTREAM_TIMEOUT', `${provider} 响应超时，请稍后重试。`);
    reject(502, 'UPSTREAM_UNAVAILABLE', `服务器无法连接 ${provider}，请稍后重试。`);
  }
  if (response.ok) return response;
  if (local && response.status === 403) reject(403, 'ZOTERO_DISABLED', '请在 Zotero 设置 → 高级中允许本机应用通信。');
  if (provider === 'DeepL' && response.status === 456) reject(429, 'DEEPL_QUOTA_EXCEEDED', 'DeepL 翻译额度已用尽。');
  if (response.status === 429) reject(429, 'UPSTREAM_RATE_LIMIT', `${provider} 请求过于频繁，请稍后重试。`);
  if (!local && [401, 403].includes(response.status)) {
    reject(403, 'UPSTREAM_AUTH', provider === 'Zotero'
      ? 'Zotero 拒绝访问，请检查密钥及个人文献库读取权限。'
      : 'DeepL 拒绝了此密钥，请检查 API 密钥和订阅状态。');
  }
  reject(502, 'UPSTREAM_ERROR', `${provider} 暂时无法处理请求，请稍后重试。`);
}

async function providerJson(response, provider) {
  try {
    return await response.json();
  } catch (_) {
    reject(502, 'UPSTREAM_RESPONSE', `${provider} 返回了无法读取的数据。`);
  }
}

function zoteroHeaders(key) {
  return key ? { 'Zotero-API-Version': '3', 'Zotero-API-Key': key } : { 'Zotero-API-Version': '3' };
}

async function zoteroAccount(key) {
  const response = await providerRequest(ZOTERO_API + '/keys/current', { headers: zoteroHeaders(key) }, 'Zotero');
  const info = await providerJson(response, 'Zotero');
  if (!Number.isSafeInteger(info?.userID) || info.userID < 1) {
    reject(502, 'UPSTREAM_RESPONSE', 'Zotero 未返回有效的用户编号。');
  }
  if (info.access?.user?.library !== true) {
    reject(403, 'ZOTERO_LIBRARY_PERMISSION', '请为此密钥开启个人文献库读取权限。');
  }
  return { userId: info.userID, username: typeof info.username === 'string' ? info.username : '' };
}

async function zoteroItems(body, key) {
  const userId = String(body.userId || '');
  if (key && !/^[1-9]\d{0,15}$/.test(userId)) reject(400, 'INVALID_ZOTERO_USER', '请重新连接 Zotero 账号。');
  const q = typeof body.q === 'string' ? body.q.trim().slice(0, 200) : '';
  const start = Math.max(0, Math.min(100000, Math.trunc(Number(body.start)) || 0));
  const query = new URLSearchParams({ limit: '30', start: String(start), sort: 'dateAdded', direction: 'desc' });
  if (q) query.set('q', q);
  const library = key ? `${ZOTERO_API}/users/${userId}` : ZOTERO_LOCAL;
  const response = await providerRequest(`${library}/items/top?${query}`, { headers: zoteroHeaders(key) }, 'Zotero', !key);
  const data = await providerJson(response, 'Zotero');
  if (!Array.isArray(data)) reject(502, 'UPSTREAM_RESPONSE', 'Zotero 返回了无法读取的文献列表。');
  const records = data.map(item => {
    const d = item?.data || {};
    const creators = Array.isArray(d.creators) ? d.creators.filter(Boolean) : [];
    return {
      zoteroKey: String(item?.key || d.key || ''),
      title: String(d.title || ''),
      author: creators.map(c => c.name || [c.firstName, c.lastName].filter(Boolean).join(' ')).filter(Boolean).join(', '),
      year: (String(d.date || '').match(/\b\d{4}\b/) || [])[0] || '',
      source: String(d.publicationTitle || d.publisher || d.university || ''),
      doi: String(d.DOI || ''),
      abstract: String(d.abstractNote || ''),
      type: ZOTERO_TYPES[d.itemType] || 'Z',
    };
  }).filter(item => item.title && item.zoteroKey);
  const totalHeader = response.headers.get('Total-Results');
  const total = totalHeader != null && /^\d+$/.test(totalHeader) ? Number(totalHeader) : start + data.length;
  return { records, start, total };
}

async function deeplRequest(key, action, body) {
  const free = key.endsWith(':fx');
  const base = free ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const headers = { Authorization: 'DeepL-Auth-Key ' + key };
  if (action === 'usage') {
    const response = await providerRequest(base + '/v2/usage', { headers }, 'DeepL');
    const data = await providerJson(response, 'DeepL');
    if (!Number.isFinite(data?.character_count) || !Number.isFinite(data?.character_limit)) {
      reject(502, 'UPSTREAM_RESPONSE', 'DeepL 返回了无法读取的用量。');
    }
    const keyLimitReached = Number.isFinite(data.api_key_character_limit)
      && Number.isFinite(data.api_key_character_count)
      && data.api_key_character_count >= data.api_key_character_limit;
    return { plan: free ? 'Free' : 'Pro', quotaExhausted: keyLimitReached || data.character_count >= data.character_limit };
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const target = typeof body.target === 'string' ? body.target.toUpperCase() : 'ZH';
  if (!text || Array.from(text).length > 10000) reject(400, 'BAD_TEXT', '请输入 1 至 10000 个字符。');
  if (!['ZH', 'EN-US', 'EN-GB'].includes(target)) reject(400, 'BAD_LANGUAGE', '不支持该目标语言。');
  const response = await providerRequest(base + '/v2/translate', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: [text], target_lang: target }),
  }, 'DeepL');
  const data = await providerJson(response, 'DeepL');
  const translation = data?.translations?.[0];
  if (typeof translation?.text !== 'string') reject(502, 'UPSTREAM_RESPONSE', 'DeepL 返回了无法读取的译文。');
  return { text: translation.text, source: translation.detected_source_language || '' };
}

function localAllowed(req) {
  const host = req.headers.host || '';
  return process.env.WORKBENCH_DISABLE_LOCAL_INTEGRATIONS !== '1'
    && LOCAL_ADDRESSES.includes(req.socket.remoteAddress)
    && /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)
    && (!req.headers.origin || req.headers.origin === `http://${host}`);
}

function checkOrigin(req) {
  const { origin, host, 'sec-fetch-site': fetchSite } = req.headers;
  if ((fetchSite && fetchSite !== 'same-origin') || (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
    reject(403, 'INVALID_ORIGIN', '请从工作台页面发起连接。');
  }
}

async function handle(req, url, readJson) {
  checkOrigin(req);
  const route = url.pathname.slice('/api/integrations/'.length);
  const method = req.method;
  if (!route.startsWith('cloud/')) {
    if (!localAllowed(req)) reject(403, 'LOCAL_ONLY', '此入口仅供本机工作台使用。');
    if (route === 'zotero' && method === 'GET') return zoteroItems(Object.fromEntries(url.searchParams));
    const key = (process.env.DEEPL_API_KEY || '').trim();
    if (route === 'translate/status' && method === 'GET') return { configured: Boolean(key) };
    if (method === 'POST' && (route === 'translate' || route === 'translate/status')) {
      if (!key) reject(503, 'DEEPL_NOT_CONFIGURED', '请在工作台中连接你的 DeepL API 密钥。');
      if (route === 'translate/status') return deeplRequest(apiKey(key), 'usage');
      return deeplRequest(apiKey(key), 'translate', (await readJson(req)) || {});
    }
  } else if (method === 'POST') {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      reject(415, 'JSON_REQUIRED', '此接口需要 JSON 请求。');
    }
    let body;
    try {
      body = await readJson(req);
    } catch (error) {
      if (error.code !== 'BAD_JSON') throw error;
      reject(400, 'BAD_JSON', '请求体格式无效。');
    }
    const key = apiKey(body?.key);
    if (route === 'cloud/zotero/check') return zoteroAccount(key);
    if (route === 'cloud/zotero/items') return zoteroItems(body, key);
    if (route === 'cloud/deepl/check') return deeplRequest(key, 'usage');
    if (route === 'cloud/deepl/translate') return deeplRequest(key, 'translate', body);
  }
  reject(404, 'API_NOT_FOUND', '接口不存在。');
}

module.exports = { handle };
