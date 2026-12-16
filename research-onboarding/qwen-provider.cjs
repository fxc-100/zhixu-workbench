'use strict';

const origin = 'https://maas.qianwenaiapi.com';
const key = process.env.QIANWEN_API_KEY?.trim() || '';

const qwen = {
  id: 'qwen',
  name: '千问 · qwen4-max',
  model: 'qwen4-max',
  key: /^sk-(?!sp-)[A-Za-z0-9._-]{16,}$/.test(key) ? key : undefined,
  url: origin + '/compatible-mode/v1/chat/completions',
  options: { enable_thinking: false },
};

module.exports = { qwen, origin };
