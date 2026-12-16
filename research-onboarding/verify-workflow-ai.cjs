'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { launch } = require('puppeteer-core');
const base = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

async function verifyRouting() {
  process.env.AI_QUOTA_ENABLED = '0';
  process.env.QIANWEN_API_KEY = 'sk-workflow-test-qwen-fixture';
  delete process.env.LONGCAT_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.AI_DEFAULT_PROVIDER;
  delete process.env.WORKBENCH_DISABLE_LOCAL_INTEGRATIONS;
  const fakeProvider = { id: 'custom-fixture', model: 'workflow-user-model', name: '模型样例', key: 'workflow-test-custom', url: 'https://provider.example/v1/chat/completions', isCustom: true };
  let active = false;
  const providerModule = require('./custom-providers.cjs');
  const previous = providerModule.createProviderStore;
  providerModule.createProviderStore = () => ({
    resolveProvider: id => id === fakeProvider.id || !id && active ? fakeProvider : null,
    publicState: () => ({ items: [{ id: fakeProvider.id, hasKey: true }] }),
    activeId: () => active ? fakeProvider.id : 'default',
    hasConfigured: () => true,
  });
  const { handle } = require('./ai.cjs');
  providerModule.createProviderStore = previous;
  const server = http.createServer((req, res) => void handle(req, res, req.url).catch(error => res.destroy(error)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    if (String(url).startsWith(origin + '/')) return originalFetch(url, options);
    calls.push(JSON.parse(options.body));
    return new Response('data: {"choices":[{"delta":{"content":"样例生成"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  };
  const request = async (role, options = {}) => {
    const response = await originalFetch(origin + '/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ workflowRole: role, messages: [{ role: 'user', content: '验证工作流生成' }], ...options }),
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /样例生成/);
    return response;
  };
  try {
    assert.equal((await request('search')).headers.get('X-Zhixu-Workflow-Fallback'), '1');
    assert.equal(calls.at(-1).model, 'qwen4-max');
    assert.equal((await request('challenge')).headers.get('X-Zhixu-Workflow-Fallback'), '1');
    assert.equal(calls.at(-1).model, 'qwen4-max');
    await request('outline', { providerId: fakeProvider.id, workflowLength: 'detailed' });
    assert.equal(calls.at(-1).model, fakeProvider.model);
    assert.ok(calls.at(-1).max_tokens > 2048);
    active = true;
    await request('outline');
    assert.equal(calls.at(-1).model, fakeProvider.model);
    await request('outline', { providerId: 'default' });
    assert.equal(calls.at(-1).model, 'qwen3.7-plus');
    active = false;
    require('./qwen-provider.cjs').qwen.key = undefined;
    await request('search', { providerId: 'default' });
    assert.equal(calls.at(-1).model, fakeProvider.model);
  } finally {
    global.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
  }
  console.log('PASS 自定义模型优先、显式默认角色、缺 Key 自动回退与详尽流式预算');
}

async function verifyBrowser() {
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const errors = [];
    const messages = [];
    const requests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      const send = data => request.respond({ contentType: 'application/json', body: JSON.stringify(data) });
      if (url.pathname === '/api/wf/search') {
        requests.push(JSON.parse(request.postData()));
        return void send({ ok: true, mode: 'live', records: [{ id: 'wf', sourceId: 'wf', title: '课堂评价', doi: '10.1/work' }] });
      }
      if (url.pathname === '/api/literature/search') {
        const source = url.searchParams.get('source');
        requests.push(source);
        return void send({ records: [
          { id: source, title: '课堂评价。', doi: 'https://doi.org/10.1/work', abstract: '题录摘要' },
          { id: source + '-unique', title: '独有来源 ' + source },
        ] });
      }
      if (url.pathname === '/api/library/chunks') {
        requests.push(url.searchParams.get('assetId'));
        return void send({ ok: true, chunks: [{ page_start: 7, text_content: '课堂观察区分两类评价任务。' }] });
      }
      if (url.pathname === '/api/ai/chat') {
        const input = JSON.parse(request.postData());
        messages.push(input);
        const continuation = input.messages.length > 1;
        const reply = continuation ? '预稿尾句。' : input.workflowRole === 'delivery' ? '预稿正文。'.repeat(240) : '证据总结 [资料1]。';
        return void request.respond({ contentType: 'application/x-ndjson', body: [
          JSON.stringify({ text: reply }),
          JSON.stringify({ done: true, finish: input.workflowRole === 'delivery' && !continuation ? 'length' : 'stop' }),
        ].join('\n') });
      }
      return void request.continue();
    });
    await page.goto(base + '/workflow-canvas.html', { waitUntil: 'networkidle0' });
    const result = await page.evaluate(async () => {
      const graph = window.zhixuWorkflowGraph, live = window.workbenchWorkflowLive;
      const signal = new AbortController().signal;
      const found = await live.findPapers('课堂评价', signal, { source: 'mixed', rows: '8' });
      let flow = graph.initial('原文切片验证');
      const [task, library, evidence, draft, preview] = ['task', 'library', 'evidence', 'draft', 'preview'].map((type, index) => graph.makeNode(type, index * 300, 0));
      task.config.text = '比较课堂评价方法';
      library.config.records = ['local-library'];
      evidence.config.length = 'concise';
      draft.config.length = 'detailed';
      flow.nodes.push(task, library, evidence, draft, preview);
      for (const [from, out, to, into] of [[library, 'papers', evidence, 'papers'], [task, 'text', draft, 'task'], [evidence, 'text', draft, 'notes'], [draft, 'text', preview, 'text']]) {
        flow = graph.connect(flow, { from: from.id, out, to: to.id, into });
      }
      const plan = graph.trace(flow);
      const result = new Map();
      const workspace = { projects: [], library: [{ id: 'local-library', title: '课堂评价原文', attachments: [{ id: 'local-pdf', type: 'application/pdf' }] }] };
      await graph.execute(plan, workspace, live, new Map(), signal, (id, state) => result.set(id, state));
      return { found, text: result.get(preview.id).values.text.text, errors: plan.errors };
    });
    assert.deepEqual(result.errors, []);
    assert.equal(result.found.length, 4);
    assert.deepEqual(requests.filter(item => ['papers', 'medical', 'doaj'].includes(item)).sort(), ['doaj', 'medical', 'papers']);
    assert.ok(requests.some(request => request.rows === 8));
    assert.deepEqual(requests.filter(value => value === 'local-pdf'), ['local-pdf']);
    assert.match(messages.find(input => input.workflowRole === 'read').messages[0].content, /第 7 页 课堂观察区分两类评价任务/);
    assert.match(messages.find(input => input.workflowRole === 'delivery').messages[0].content, /详尽[\s\S]*课堂观察区分两类评价任务/);
    assert.ok(result.text.length > 750);
    assert.match(result.text, /预稿尾句。$/);
    assert.deepEqual(errors, []);
    console.log('PASS 多源混合去重、PDF 切片流入证据和预稿、长输出续接，0 page errors');
  } finally {
    await browser.close();
  }
}

verifyRouting().then(verifyBrowser).catch(error => { console.error(error); process.exitCode = 1; });
