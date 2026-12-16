/* AI 调用桥：统一封装 /api/ai/chat 的 NDJSON 流式调用，供写作流各模块复用。
 * 不改动现有 ai-chat.js / ai-flow.js 的专属调用，仅新增共用入口。
 * 挂载：window.ZhixuAIBridge
 */
(() => {
  'use strict';

  // 读取流式响应：逐行解析 NDJSON，回调 onText(text, full)、onDone(meta)。
  async function streamChat({ messages, signal, onText, onDone, extra = {} }) {
    const pid = extra.projectId ?? document.getElementById('projects')?.value ?? '';
    const response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, harness: 'pi', ...(pid ? { projectId: pid } : {}), ...extra }),
      signal,
    });
    if (!response.ok) {
      let detail = '';
      try { const d = await response.json(); detail = typeof d.error === 'string' ? d.error : d.error?.message || d.message || ''; } catch (_) {}
      throw new Error(detail || `AI 服务返回 ${response.status}`);
    }
    if (!response.body) throw new Error('AI 服务未返回流式内容');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', full = '', finished = false, meta = {};
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let item;
          try { item = JSON.parse(line); } catch (_) { continue; }
          if (item.error) throw new Error(item.error);
          if (item.text) { full += item.text; onText?.(item.text, full); }
          if (item.done) { finished = true; meta = item; }
        }
      }
    } finally { reader.releaseLock(); }
    onDone?.(meta, full, finished);
    return { text: full, finished, meta };
  }

  // 一次性取完整结果（内部复用 streamChat）。
  async function chat(messages, extra = {}) {
    let full = '';
    const r = await streamChat({
      messages, extra,
      onText: (t) => { full += t; },
    });
    return r.text || full;
  }

  window.ZhixuAIBridge = { streamChat, chat };
})();
