const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const fsSync = require('node:fs');
const scratchDir = path.resolve(__dirname, 'verify-downloads');
fsSync.mkdirSync(scratchDir, { recursive: true });
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(root, route === '/' ? 'index.html' : route);
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox'],
    pipe: true
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.evaluateOnNewDocument(() => {
      if (window.top !== window) return;
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true,
        profile: { role: '研究生' },
        current: 'p1',
        projects: [{ id: 'p1', title: '论文工作台测试', html: '<h2>引言</h2><p>测试正文段落内容。</p>', records: [] }],
        library: [{ id: 'l1', title: '结构化阅读与学术写作效率研究', author: '陈一', year: '2024', abstract: '探讨精读与写作联动机制。' }],
        trash: []
      }));
      localStorage.removeItem('zhixu-ai-chat-history-v1');
      window.__streamControllers = [];
      window.__chatBodies = [];
      const origFetch = window.fetch;
      window.fetch = (url, options) => {
        if (url === '/api/ai/status') return Promise.resolve(Response.json({ configured: true }));
        if (url === '/api/ai/chat') {
          window.__chatBodies.push(JSON.parse(options.body));
          const stream = new ReadableStream({ start(c) { window.__streamControllers.push(c); } });
          return Promise.resolve(new Response(stream));
        }
        return origFetch(url, options);
      };
    });

    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.click('#nav-chat');
    await page.waitForSelector('.ai-welcome .ai-prompt-chip', { visible: true });
    const promptCount = await page.$$eval('.ai-welcome .ai-prompt-chip', els => els.length);
    assert.equal(promptCount, 4, '应显示 4 个 Antigravity 起步提示词');

    // Select text on left page -> must remain hidden in UI yet silently readable by AI
    await page.evaluate(() => {
      const p = document.querySelector('#editor p');
      const r = document.createRange();
      r.selectNodeContents(p);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const ctxVisible = await page.$eval('.workbench-chat-context', el => getComputedStyle(el).display !== 'none');
    assert.equal(ctxVisible, false, '选中左侧文本后，右侧不应显现上下文条');

    // Screenshot 1: Empty welcome state
    await page.screenshot({ path: path.join(scratchDir, 'after_chat_welcome.png') });

    // Click first starter prompt -> populates draft & triggers auto-resize
    await page.click('.ai-welcome .ai-prompt-chip');
    const draftVal = await page.$eval('#assistant-draft', el => el.value);
    assert.ok(draftVal.length > 5, '点击建议词应自动填入输入框');

    // Submit message and verify left-page selection was silently included in AI payload
    await page.click('.send-button');
    await page.waitForFunction(() => window.__streamControllers.length === 1);
    const sentContent = await page.evaluate(() => window.__chatBodies[0].messages.at(-1).content);
    assert.ok(sentContent.includes('测试正文段落内容') && sentContent.includes('论文工作台测试 / 引言'), `AI 应静默读取左侧选中内容与章节，实际: ${sentContent}`);
    await page.waitForSelector('.ai-message.assistant.is-streaming .ai-agent-live', { visible: true });
    await page.evaluate(() => {
      const c = window.__streamControllers[0];
      c.enqueue(new TextEncoder().encode(JSON.stringify({
        text: '### 核心论点梳理\n\n1. **研究背景明确**：指出了现阶段学术精读与写作脱节的核心痛点。\n2. **结构化批注**：使用 `viewBox` 百分比坐标对齐与 `harness` 多模态分析。\n\n> 建议补充对照实验中的量化指标说明。'
      }) + '\n' + JSON.stringify({ done: true }) + '\n'));
      c.close();
    });
    await page.waitForFunction(() => !document.querySelector('.ai-message.assistant.is-streaming'));
    await page.waitForFunction(() => document.querySelector('.ai-welcome')?.hidden === true);
    await page.waitForSelector('.ai-message-actions .ai-copy-reply', { visible: true });
    const sentCtxVisible = await page.$eval('.ai-sent-context', el => getComputedStyle(el).display !== 'none');
    assert.equal(sentCtxVisible, false, '发送后的用户气泡也不应显露参考折叠框');

    // Check overflow on desktop right panel
    const deskOverflow = await page.$eval('#workspace-assistant', el => el.scrollWidth - el.clientWidth);
    assert.ok(deskOverflow <= 2, `右侧栏不应存在水平溢出，当前差值: ${deskOverflow}`);

    // Screenshot 2: Conversation thread with agent badge, markdown, actions & elevated composer
    await page.screenshot({ path: path.join(scratchDir, 'after_chat_thread.png') });

    // Check narrow mobile viewport too
    await page.setViewport({ width: 390, height: 844 });
    const mobOverflow = await page.$eval('#workspace-assistant', el => el.scrollWidth - el.clientWidth);
    assert.ok(mobOverflow <= 2, `窄屏聊天栏不应存在水平溢出，当前差值: ${mobOverflow}`);

    assert.deepEqual(errors, [], `不允许 pageerror: ${errors.join('; ')}`);
    console.log('PASS: Antigravity-style AI Chat UI verified cleanly!');
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => server.close());
