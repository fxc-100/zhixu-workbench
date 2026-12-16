import { Agent } from '@earendil-works/pi-agent-core';
import { contentText, createAssistantMessageEventStream, getSystemMessageText } from '@earendil-works/pi-ai';
import { CHAT_LIMITS } from '../chat-upstream.cjs';

const noCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const emptyUsage = { ...noCost, totalTokens: 0, cost: { ...noCost, total: 0 } };

// An agent instance owns one HTTP request. The browser supplies its existing conversation history.
export async function runPiChat({ messages, images, systemPrompt, provider, signal, requestModel, emit }) {
  signal.throwIfAborted();
  const model = {
    id: provider.model, name: provider.name, provider: provider.id, baseUrl: provider.url,
    api: 'openai-completions', input: images.length ? ['text', 'image'] : ['text'], cost: noCost, reasoning: false,
    contextWindow: 1_000_000, maxTokens: CHAT_LIMITS.outputTokens,
  };
  const assistantMessage = text => ({
    role: 'assistant', content: [{ type: 'text', text }], api: model.api,
    provider: model.provider, model: model.id, usage: emptyUsage, stopReason: 'stop', timestamp: Date.now(),
  });
  const history = messages.slice(0, -1).map(({ role, content }) => role === 'assistant'
    ? assistantMessage(content) : { role, content, timestamp: Date.now() });

  let result, failure, usage, answer;
  const agent = new Agent({
    initialState: { systemPrompt, model, messages: history, tools: [] },
    streamFn(_model, context, options) {
      const stream = createAssistantMessageEventStream();
      const partial = assistantMessage('');
      const text = partial.content[0];
      let started = false;

      async function consume() {
        try {
          const transcript = context.messages.map(message => {
            if (message.role === 'system') return { role: message.role, content: getSystemMessageText(message) };
            if (message.role === 'user' && Array.isArray(message.content) && message.content.some(part => part.type === 'image')) {
              return {
                role: message.role,
                content: message.content.map(part => part.type === 'image'
                  ? { type: 'image_url', image_url: { url: 'data:' + part.mimeType + ';base64,' + part.data } }
                  : { type: 'text', text: part.text }),
              };
            }
            return { role: message.role, content: contentText(message.content) };
          });
          result = await requestModel(transcript, options.signal, event => {
            if (event.usage) usage = event.usage;
            if (!event.text) return;
            if (!started) {
              started = true;
              stream.push({ type: 'start', partial });
              stream.push({ type: 'text_start', contentIndex: 0, partial });
            }
            text.text += event.text;
            stream.push({ type: 'text_delta', contentIndex: 0, delta: event.text, partial });
          });
          options.signal.throwIfAborted();
          if (!text.text.trim()) throw Error('模型返回了空回复。');
          partial.stopReason = result.finish === 'length' ? 'length' : 'stop';
          stream.push({ type: 'text_end', contentIndex: 0, content: text.text, partial });
          stream.push({ type: 'done', reason: partial.stopReason, message: partial });
        } catch (error) {
          failure = error;
          partial.stopReason = options.signal.aborted ? 'aborted' : 'error';
          partial.errorMessage = error.message;
          stream.push({ type: 'error', reason: partial.stopReason, error: partial });
        }
      }

      void consume();
      return stream;
    },
  });

  const unsubscribe = agent.subscribe(event => {
    if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
      emit({ text: event.assistantMessageEvent.delta });
    } else if (event.type === 'message_end' && event.message.role === 'assistant') {
      answer = event.message;
    }
  });
  const cancel = () => agent.abort();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const question = messages.at(-1).content;
    if (images.length) {
      const content = images.map(({ mime, data }) => ({ type: 'image', mimeType: mime, data }));
      content.push({ type: 'text', text: question });
      await agent.prompt({ role: 'user', content, timestamp: Date.now() });
    } else await agent.prompt(question);
    if (failure) throw failure;
    signal.throwIfAborted();
    if (!answer || answer.stopReason === 'error' || answer.stopReason === 'aborted') {
      throw Error('Pi 未完成当前回复。');
    }
    if (usage) emit({ usage });
    return result;
  } finally {
    signal.removeEventListener('abort', cancel);
    unsubscribe();
  }
}
