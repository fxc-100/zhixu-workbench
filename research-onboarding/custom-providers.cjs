'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_FILE = path.join(__dirname, '.local-ai-providers.json');

const PRESETS = Object.freeze({
  openai: {
    id: 'openai',
    label: 'ChatGPT (OpenAI)',
    api: 'openai',
    url: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o',
    models: ['gpt-4o', 'gpt-4.1', 'gpt-4o-mini', 'o3-mini'],
  },
  anthropic: {
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    api: 'anthropic',
    url: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-5',
    models: ['claude-sonnet-4-5', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini (Google)',
    api: 'openai',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.5-pro',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    api: 'openai',
    url: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  moonshot: {
    id: 'moonshot',
    label: 'Moonshot AI (Kimi)',
    api: 'openai',
    url: 'https://api.moonshot.cn/v1/chat/completions',
    defaultModel: 'kimi-k2-0711-preview',
    models: ['kimi-k2-0711-preview', 'moonshot-v1-32k', 'moonshot-v1-8k'],
  },
  custom: {
    id: 'custom',
    label: '自定义兼容接口',
    api: 'openai',
    url: '',
    defaultModel: '',
    models: [],
  },
});

function isLocalUrl(rawUrl) {
  try {
    const host = new URL(String(rawUrl || '')).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

function maskKey(key) {
  const raw = String(key || '').trim();
  if (!raw) return '';
  if (raw.length <= 8) return '••••';
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

function normalizeEndpoint(rawUrl, api = 'openai') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) throw new Error('请输入合法的接口地址（URL）。');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('接口地址格式无效，请以 https:// 或 http:// 开头。');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('仅支持 http:// 或 https:// 接口地址，且不可包含内嵌账号密码。');
  }
  let p = parsed.pathname.replace(/\/+$/, '');
  if (api === 'anthropic') {
    if (!p || p === '') p = '/v1/messages';
    else if (p === '/v1') p = '/v1/messages';
  } else {
    if (!p || p === '') p = '/v1/chat/completions';
    else if (/\/(?:v1|openai)$/i.test(p)) p = `${p}/chat/completions`;
  }
  parsed.pathname = p;
  return parsed.toString();
}

function createProviderStore(file = DEFAULT_FILE) {
  function read() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const items = Array.isArray(raw?.items)
        ? raw.items.filter(x => x && typeof x.id === 'string' && typeof x.url === 'string' && typeof x.model === 'string')
        : [];
      const activeId = typeof raw?.activeId === 'string' ? raw.activeId : 'default';
      return {
        activeId: activeId === 'default' || items.some(x => x.id === activeId) ? activeId : 'default',
        items,
      };
    } catch {
      return { activeId: 'default', items: [] };
    }
  }

  function write(data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  }

  function publicState() {
    const data = read();
    return {
      activeId: data.activeId,
      presets: PRESETS,
      items: data.items.map(({ key, ...rest }) => ({
        ...rest,
        isLocal: isLocalUrl(rest.url),
        keyMask: maskKey(key),
        hasKey: Boolean(key),
      })),
    };
  }

  function saveProvider(input) {
    if (!input || typeof input !== 'object') throw new Error('参数无效。');
    const presetKey = Object.hasOwn(PRESETS, input.preset) ? input.preset : 'custom';
    const preset = PRESETS[presetKey];
    const api = input.api === 'anthropic' ? 'anthropic' : (input.api === 'openai' ? 'openai' : preset.api);
    const label = String(input.label || preset.label || '').trim().slice(0, 60);
    const model = String(input.model || '').trim().slice(0, 120);
    const url = normalizeEndpoint(input.url || preset.url, api);
    if (!label) throw new Error('请填写模型显示名称。');
    if (!model || /[\r\n]/.test(model)) throw new Error('请填写模型名称（Model ID），例如 gpt-4o。');

    const data = read();
    const existing = input.id ? data.items.find(x => x.id === input.id) : null;
    const rawKey = typeof input.key === 'string' ? input.key.trim() : '';
    const key = rawKey || existing?.key || '';
    if (!key || /[\r\n]/.test(key)) throw new Error('请填写有效的 API Key。');

    const record = {
      id: existing ? existing.id : `ext_${crypto.randomBytes(6).toString('hex')}`,
      preset: presetKey,
      label,
      api,
      url,
      model,
      key,
      updatedAt: Date.now(),
    };
    if (existing) {
      data.items = data.items.map(x => (x.id === existing.id ? record : x));
    } else {
      if (data.items.length >= 20) throw new Error('最多保存 20 个外部模型配置。');
      data.items.unshift(record);
    }
    if (input.makeActive !== false) data.activeId = record.id;
    write(data);
    return publicState();
  }

  function selectProvider(id) {
    const target = String(id || 'default').trim();
    const data = read();
    if (target !== 'default' && !data.items.some(x => x.id === target)) {
      throw new Error('未找到指定的模型配置。');
    }
    data.activeId = target;
    write(data);
    return publicState();
  }

  function deleteProvider(id) {
    const target = String(id || '').trim();
    const data = read();
    data.items = data.items.filter(x => x.id !== target);
    if (data.activeId === target) data.activeId = 'default';
    write(data);
    return publicState();
  }

  function resolveProvider(id) {
    const data = read();
    const target = id || data.activeId;
    if (!target || target === 'default') return null;
    const item = data.items.find(x => x.id === target);
    if (!item || !item.key) return null;
    return {
      id: item.id,
      name: item.label,
      model: item.model,
      key: item.key,
      url: item.url,
      api: item.api,
      isCustom: true,
    };
  }

  function hasConfigured() {
    return read().items.some(x => Boolean(x.key && x.url && x.model));
  }

  function activeId() {
    return read().activeId;
  }

  async function testProvider(input) {
    const data = read();
    const saved = input?.id ? data.items.find(x => x.id === input.id) : null;
    const presetKey = Object.hasOwn(PRESETS, input?.preset) ? input.preset : (saved?.preset || 'custom');
    const preset = PRESETS[presetKey];
    const api = input?.api === 'anthropic' ? 'anthropic' : (input?.api === 'openai' ? 'openai' : (saved?.api || preset.api));
    const url = normalizeEndpoint(input?.url || saved?.url || preset.url, api);
    const model = String(input?.model || saved?.model || '').trim();
    const key = String(input?.key || '').trim() || saved?.key || '';
    if (!model) throw new Error('请填写模型名称（Model ID）。');
    if (!key) throw new Error('请填写 API Key。');

    const started = Date.now();
    const signal = AbortSignal.timeout(15000);
    let response;
    try {
      if (api === 'anthropic') {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model,
            max_tokens: 16,
            messages: [{ role: 'user', content: 'Hi' }],
          }),
          signal,
        });
      } else {
        response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            max_tokens: 16,
            messages: [{ role: 'user', content: 'Hi' }],
          }),
          signal,
        });
      }
    } catch (error) {
      throw new Error(error?.name === 'AbortError' ? '连接超时，请检查接口地址或网络。' : '无法连接到该接口，请检查地址与网络设置。');
    }
    if (!response.ok) {
      let detail = '';
      try {
        const body = await response.json();
        detail = body?.error?.message || body?.message || '';
      } catch {}
      const hint = {
        401: 'API Key 无效或未授权',
        402: '账户余额或额度不足',
        403: '无访问权限或区域受限',
        404: '接口地址或模型名称不存在',
        429: '请求过多或配额受限',
      }[response.status] || `接口返回状态 ${response.status}`;
      throw new Error(detail ? `${hint}：${String(detail).slice(0, 120)}` : hint);
    }
    await response.body?.cancel();
    return { ok: true, latencyMs: Date.now() - started };
  }

  return {
    PRESETS,
    publicState,
    saveProvider,
    selectProvider,
    deleteProvider,
    resolveProvider,
    hasConfigured,
    activeId,
    testProvider,
  };
}

module.exports = { PRESETS, normalizeEndpoint, createProviderStore };
