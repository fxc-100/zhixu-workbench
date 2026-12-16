'use strict';

const CHAT_LIMITS = Object.freeze({
  outputTokens: 2_048,
  inputChars: 8_000,
  historyReplyChars: 120_000,
  conversationChars: 160_000,
  messages: 20,
  idleTimeoutMs: 5 * 60_000,
  generationTimeoutMs: 30 * 60_000,
});

class ChatUpstreamError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function* readSseData(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
  const last = (buffer + decoder.decode()).trim();
  if (last.startsWith('data:')) yield last.slice(5).trim();
}

async function streamCompletion({ provider, messages, signal, emit }) {
  let response;
  try {
    response = await fetch(provider.url, {
      method: 'POST', headers: { Authorization: 'Bearer ' + provider.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: provider.model, messages, max_tokens: CHAT_LIMITS.outputTokens, stream: true, ...provider.options }), signal,
    });
  } catch (error) {
    throw new ChatUpstreamError(502, error.name === 'AbortError' ? '请求超时或已停止。' : '无法连接模型服务，请检查网络。');
  }
  if (!response.ok) {
    if (provider.id === 'longcat' && response.status === 402) {
      throw new ChatUpstreamError(402, 'LongCat API 可用额度不足，请到 LongCat 开放平台检查用量和计费状态。');
    }
    const errors = {
      401: '模型密钥无效或无权限。',
      402: '模型账户余额或额度不足。',
      403: '模型服务拒绝了此账户的请求。',
      404: '当前接口未提供该模型。',
      429: '请求过多或额度受限，请稍后重试。',
    };
    throw new ChatUpstreamError([402, 429].includes(response.status) ? response.status : 502,
      errors[response.status] || '模型服务暂不可用，请稍后重试。');
  }
  let finish = '', done = false;
  try {
    for await (const data of readSseData(response.body)) {
      if (data === '[DONE]') { done = true; continue; }
      let event;
      try { event = JSON.parse(data); } catch { continue; }
      const choice = event.choices?.[0];
      if (typeof choice?.delta?.content === 'string' && choice.delta.content) await emit({ text: choice.delta.content });
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (event.usage) await emit({ usage: event.usage });
    }
  } catch (error) {
    throw new ChatUpstreamError(502, error.name === 'AbortError' ? '请求超时。' : '模型响应中断，请重试。');
  }
  if (!done && !finish) throw new ChatUpstreamError(502, '模型响应中断，请重试。');
  return { finish };
}

async function streamAnthropicCompletion({ provider, messages, signal, emit }) {
  const systemParts = [];
  const chatMessages = [];
  for (const item of messages) {
    if (item.role === 'system') {
      if (item.content) systemParts.push(item.content);
    } else {
      chatMessages.push({ role: item.role === 'assistant' ? 'assistant' : 'user', content: item.content });
    }
  }
  let response;
  try {
    response = await fetch(provider.url, {
      method: 'POST',
      headers: {
        'x-api-key': provider.key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        max_tokens: CHAT_LIMITS.outputTokens,
        stream: true,
        ...(systemParts.length ? { system: systemParts.join('\n\n') } : {}),
        messages: chatMessages,
      }),
      signal,
    });
  } catch (error) {
    throw new ChatUpstreamError(502, error.name === 'AbortError' ? '请求超时或已停止。' : '无法连接模型服务，请检查网络。');
  }
  if (!response.ok) {
    const errors = {
      401: '模型密钥无效或无权限。',
      402: '模型账户余额或额度不足。',
      403: '模型服务拒绝了此账户的请求。',
      404: '当前接口未提供该模型。',
      429: '请求过多或额度受限，请稍后重试。',
    };
    throw new ChatUpstreamError([402, 429].includes(response.status) ? response.status : 502,
      errors[response.status] || '模型服务暂不可用，请稍后重试。');
  }
  let finish = '', done = false;
  try {
    for await (const data of readSseData(response.body)) {
      if (!data || data === '[DONE]') { done = true; continue; }
      let event;
      try { event = JSON.parse(data); } catch { continue; }
      if (event.type === 'error') {
        throw new ChatUpstreamError(502, event.error?.message || '模型返回错误，请重试。');
      }
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
        await emit({ text: event.delta.text });
      }
      if (event.type === 'message_delta' && event.delta?.stop_reason) {
        finish = event.delta.stop_reason === 'max_tokens' ? 'length' : 'stop';
      }
      if (event.type === 'message_stop') done = true;
    }
  } catch (error) {
    if (error instanceof ChatUpstreamError) throw error;
    throw new ChatUpstreamError(502, error.name === 'AbortError' ? '请求超时。' : '模型响应中断，请重试。');
  }
  if (!done && !finish) throw new ChatUpstreamError(502, '模型响应中断，请重试。');
  return { finish: finish || 'stop' };
}

async function serveChat(res, run, { engine, signal } = {}) {
  let started = false;
  const emit = event => {
    if (res.destroyed) return;
    if (!started) {
      const headers = {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store, no-transform', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no',
      };
      if (engine) headers['X-Workbench-Chat-Runtime'] = engine;
      res.writeHead(200, headers);
      started = true;
    }
    res.write(JSON.stringify(event) + '\n');
  };
  try {
    const result = await run(emit);
    if (signal?.aborted) throw new ChatUpstreamError(502, '请求超时或已停止。');
    if (result.sources) emit({ sources: result.sources });
    emit({ done: true, finish: result.finish });
  } catch (error) {
    if (res.destroyed) return;
    const failure = signal?.aborted && signal.reason instanceof ChatUpstreamError ? signal.reason : error;
    const known = failure instanceof ChatUpstreamError;
    const body = { error: known ? failure.message : '聊天运行失败，请重试。' };
    if (started) emit(body);
    else {
      res.writeHead(known ? failure.status : 502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
      return;
    }
  }
  if (!res.destroyed) res.end();
}

module.exports = { CHAT_LIMITS, ChatUpstreamError, readSseData, streamCompletion, streamAnthropicCompletion, serveChat };
