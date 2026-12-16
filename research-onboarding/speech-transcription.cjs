'use strict';

const { origin } = require('./qwen-provider.cjs');
const audioHeaders = {
  'audio/webm': buffer => buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
  'audio/ogg': buffer => buffer.toString('ascii', 0, 4) === 'OggS',
  'audio/wav': buffer => buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE',
};
async function transcribe({ audio, mime }, { key, signal, beforeUpstream }) {
  const check = typeof mime === 'string' && Object.prototype.hasOwnProperty.call(audioHeaders, mime) && audioHeaders[mime];
  if (!check || typeof audio !== 'string' || audio.length > 5592408 || audio.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
    return { status: 400, body: { error: '语音格式无效或超过 4 MB。' } };
  }
  const buffer = Buffer.from(audio, 'base64');
  if (buffer.length > 4 * 1024 * 1024 || !check(buffer)) {
    return { status: 400, body: { error: '语音文件无效或超过 4 MB。' } };
  }
  if (!key) return { status: 503, body: { error: '千问语音服务尚未配置。' } };
  const timeout = AbortSignal.timeout(90000);
  const deadline = AbortSignal.any([signal, timeout]);
  beforeUpstream?.();
  try {
    const response = await fetch(origin + '/api/v1/services/aigc/multimodal-generation/generation', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, signal: deadline,
      body: JSON.stringify({
        model: 'qwen3-asr-flash',
        input: { messages: [{ role: 'user', content: [{ audio: 'data:' + mime + ';base64,' + audio }] }] },
        parameters: { result_format: 'message', asr_options: { enable_itn: true } },
      }),
    });
    if (response.status === 401 || response.status === 403) return { status: 403, body: { error: '千问语音服务拒绝访问，请检查模型权限。' } };
    if (response.status === 429) return { status: 429, body: { error: '语音服务繁忙，请稍后再试。' } };
    if (!response.ok) return { status: 502, body: { error: '千问语音服务暂不可用。' } };
    const data = await response.json();
    const choice = data.output?.choices?.[0];
    if (!choice) return { status: 502, body: { error: '千问语音服务返回了无效响应。' } };
    const parts = choice.message?.content;
    const text = Array.isArray(parts) ? parts.map(part => part?.text || '').join('').trim() : '';
    return text
      ? { status: 200, body: { text, ...(choice.finish_reason === 'length' ? { truncated: true } : {}) } }
      : { status: 422, body: { error: '没有识别到可用文字。' } };
  } catch {
    if (timeout.aborted) return { status: 504, body: { error: '千问语音转写超时。' } };
    return { status: 502, body: { error: signal.aborted ? '语音转写已取消。' : '无法连接千问语音服务。' } };
  }
}

module.exports = { transcribe };
