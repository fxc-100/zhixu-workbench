const assert = require('node:assert/strict');
const { launch } = require('puppeteer-core');
process.env.QIANWEN_API_KEY = 'sk-ws-qwen-review-fixture-key';
process.env.DEEPSEEK_API_KEY = 'deepseek-review-fixture';
process.env.LONGCAT_API_KEY = 'longcat-review-fixture';
const review = require('./review-checklist.cjs');
const origin = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';
const ids = ['question', 'structure', 'evidence', 'methods', 'consistency'];
const manuscript = '研究对象是大学生。\n结论描述了全体居民。';
const mainQuote = '研究对象是大学生';
const calls = [];
let scenario = 'disagree';

global.fetch = async (url, options) => {
  const payload = JSON.parse(options.body);
  const prompt = payload.messages[0].content;
  const model = payload.model;
  const input = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
  const judge = model === 'LongCat-2.5';
  const first = model === 'qwen4-max';
  calls.push({ model, prompt, input });
  if (judge) {
    assert.equal(url, 'https://api.longcat.chat/openai/v1/chat/completions');
    assert.match(prompt, /独立终审/);
    assert.equal(input.opinions, undefined);
    if (scenario === 'fallback') return new Response('', { status: 429 });
  }
  const items = ids.map(id => {
    const posture = id === 'question' ? (judge || first || scenario === 'agree' ? 'issue' : 'clear') : id === 'structure' && judge ? 'issue' : 'clear';
    return {
      id, status: posture, reason: judge ? '终审依据' : '交叉审阅依据',
      findings: posture === 'issue' ? [{
        quote: id === 'structure' ? '虚构来源不可进入报告' : mainQuote,
        relatedQuote: '结论描述了全体居民',
        reason: '结论超出原文对象', suggestion: '收窄结论范围',
      }] : [],
    };
  });
  return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) } }] });
};

async function runApi(url, input) {
  const host = new URL(origin).host;
  const req = {
    method: input ? 'POST' : 'GET',
    headers: { host, origin, 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() { if (input) yield Buffer.from(JSON.stringify(input)); },
  };
  let status, body;
  await review.handle(req, { writeHead(value) { status = value; }, end(value) { body = value; } }, url);
  return { status, body };
}

async function verifyApi() {
  const config = await runApi('/api/review/config');
  assert.deepEqual(JSON.parse(config.body).advanced, { available: true, judge: 'LongCat-2.5', maxRounds: 2 });
  const input = { text: manuscript, mode: 'advanced' };
  calls.length = 0;
  const result = JSON.parse((await runApi('/api/review/run', input)).body);
  assert.equal(result.version, 'review-2.1');
  assert.equal(result.advanced.status, 'completed');
  assert.deepEqual(result.advanced.rounds.map(round => round.number), [1, 2]);
  assert.equal(calls.length, 7);
  assert.equal(calls.at(-1).model, 'LongCat-2.5');
  assert.ok(calls.slice(2, 6).every(call => call.input.opinions.length === 1));
  assert.equal(result.items[0].findings[0].anchor.quote, mainQuote);
  assert.equal(result.items[1].status, 'unconfirmed');
  assert.deepEqual(result.items[1].findings, []);
  assert.equal(result.items[2].status, 'unconfirmed');
  scenario = 'agree';
  calls.length = 0;
  const agree = JSON.parse((await runApi('/api/review/run', input)).body);
  assert.equal(agree.advanced.rounds.length, 0);
  assert.equal(calls.length, 3);
  scenario = 'fallback';
  const fallback = JSON.parse((await runApi('/api/review/run', input)).body);
  assert.equal(fallback.advanced.status, 'failed');
  assert.equal(fallback.items[0].status, 'disputed');
  assert.match(fallback.errors.join(' '), /LongCat-2\.5.*429/);
  scenario = 'disagree';
  calls.length = 0;
  const basic = JSON.parse((await runApi('/api/review/run', { text: manuscript })).body);
  assert.equal(basic.advanced, undefined);
  assert.equal(calls.length, 2);
  console.log('PASS 一期兼容、两轮上限、达成一致即停止、逐字校验、LongCat 独立终审及 429 降级');
}

async function verifyBrowser() {
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluateOnNewDocument(() => {
      if (window !== top || localStorage.getItem('zhixu-workspace-v1')) return;
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true, current: 'doc-a',
        projects: [{ id: 'doc-a', title: '二期审阅样例', html: '<h2>研究方法</h2><p>研究对象是大学生。</p><p>结论描述了全体居民。</p>', records: [] }],
        library: [],
      }));
    });
    await page.setRequestInterception(true);
    page.on('request', async request => {
      const route = new URL(request.url()).pathname;
      if (!['/api/review/config', '/api/review/run'].includes(route)) { await request.continue(); return; }
      try {
        const input = request.method() === 'POST' ? JSON.parse(request.postData()) : null;
        const response = await runApi(route, input);
        await request.respond({ ...response, contentType: 'application/json' });
      } catch (error) {
        errors.push(error.message);
        await request.abort();
      }
    });
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.click('#nav-review');
    await page.waitForSelector('#paper-review-advanced:not(:disabled)', { visible: true });
    await page.click('#paper-review-use-current');
    await page.click('#paper-review-advanced');
    await page.click('#checklist-ai-run');
    await page.waitForSelector('#paper-review-report');
    const report = await page.$eval('#paper-review-report', node => node.textContent);
    assert.match(report, /独立终审已完成.*LongCat-2\.5.*2 轮复核/s);
    assert.doesNotMatch(report, /虚构来源不可进入报告/);
    await page.click('#paper-review-report [data-review-action="locate"]');
    assert.equal(await page.evaluate(() => getSelection().toString()), mainQuote);
    await page.click('#paper-review-import');
    await page.waitForFunction(() => document.querySelector('#paper-review-panel .review-advanced-history')?.textContent.includes('独立终审已完成'));
    assert.match(await page.$eval('#editor', node => node.textContent), /研究对象是大学生/);
    await page.evaluate(() => document.getElementById('nav-workflow').click());
    const iframe = await page.waitForSelector('#chat-workflow-frame', { visible: true });
    const frame = await iframe.contentFrame();
    await frame.waitForSelector('#view-canvas', { visible: true });
    await frame.waitForFunction(() => document.querySelector('.runner-heading')?.textContent.includes('二期审阅样例'));
    await frame.click('#view-canvas');
    await frame.$eval('[data-node-type="task"]', card => card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true, pointerId: 101 })));
    await frame.waitForSelector('#workflow-inspector:not([hidden]) .inspector-config textarea');
    await frame.click('#view-runner');
    assert.match(await frame.$eval('.runner-heading', node => node.textContent), /二期审阅样例/);
    assert.deepEqual(errors, []);
    console.log('PASS 二期审阅入口、终审报告定位和导入、进阶画布检查器及切回面板，0 pageErrors');
  } finally { await browser.close(); }
}

verifyApi().then(verifyBrowser).catch(error => { console.error(error); process.exitCode = 1; });
