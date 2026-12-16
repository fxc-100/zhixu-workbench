const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
const inputChars = 8000;
const memoryRequests = [];
const chatRequests = [];
let configured = true;
let responseMode = 'complete';
let heldResponse;
let abortedRequests = 0;

function writeMemory(res, memory, complete = true) {
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.end(JSON.stringify({ text: JSON.stringify(memory) }) + '\n' + (complete ? '{"done":true,"finish":"stop"}\n' : ''));
}

const server = http.createServer(async (req, res) => {
  const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (route === '/api/ai/status') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ configured, activeProviderId: 'fixture-model', localAiSettings: false, chatLimits: { inputChars, messages: 20, conversationChars: 160000, historyReplyChars: 120000 } }));
  }
  if (route === '/api/ai/chat' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString());
    const content = request.messages.at(-1).content;
    if (request.purpose !== 'section-memory') {
      chatRequests.push(content);
      res.setHeader('Content-Type', 'application/x-ndjson');
      return res.end('{"text":"聊天请求仍可完成。"}\n{"done":true,"finish":"stop"}\n');
    }
    memoryRequests.push(request);
    const evidence = content.match(/N=\d+/)?.[0] || '';
    const marker = ['全文首段证据', '全文中段统计', '全文末段证据'].filter(word => content.includes(word)).join('、');
    const memory = { claim: evidence ? '控制地区后仍有差异' : '提炼后的章节论点', evidence: evidence ? `模型提炼${evidence}，控制地区` : marker, terms: '分层回归' };
    if (responseMode === 'hold') {
      heldResponse = () => writeMemory(res, memory);
      res.once('close', () => { if (!res.writableEnded) abortedRequests++; });
      return;
    }
    return writeMemory(res, memory, responseMode !== 'truncate');
  }
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + route);
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});

const sample = '本地首句描述数据来源。';
const longParagraph = '研究团队依据统一编码规则检查各地样本并保留分组口径。'.repeat(350);
const html = [
  '<p>实证论文的研究范围与背景。</p>',
  `<h2>研究发现</h2><p>${sample}${'具体方法遵循预注册方案。'.repeat(20)}</p><p id="memory-evidence">回归结果的有效样本 N=480，控制地区固定效应。</p><p>本地尾句提示后续验证。</p>`,
  `<h2>分层分析</h2><p>全文首段证据。${longParagraph}</p><p>全文中段统计。${longParagraph}</p><p>${longParagraph}全文末段证据。</p>`,
  '<h3>研究发现</h3><p>同名小节的独立结论。</p>',
  '<h2>结语</h2><p id="memory-caret">研究局限需要在未来验证。</p>',
  '<h3>待写小节</h3><p><br></p>',
].join('');
const seed = { completed: true, current: 'phase4-paper', projects: [{ id: 'phase4-paper', title: '章节记忆验证稿', html, records: [] }], library: [], trash: [] };
const refresh = '#ai-section-memory-refresh';
const stop = '#ai-section-memory-stop';
const status = '#ai-section-memory-status';

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'], pipe: true });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.evaluateOnNewDocument(workspace => {
      if (window.top === window && !localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify(workspace));
      }
    }, seed);
    const openAssistant = async () => {
      await page.waitForSelector('#editor #memory-evidence');
      if (await page.$eval('#nav-chat', el => el.getAttribute('aria-expanded') !== 'true')) await page.click('#nav-chat');
      await page.waitForSelector(refresh, { visible: true });
    };
    const waitStatus = text => page.waitForFunction((status, text) => document.querySelector(status)?.textContent.includes(text), {}, status, text);
    const refreshAndWait = async text => { await page.click(refresh); await waitStatus(text); };
    const stored = () => page.evaluate(async () => {
      await window.ZhixuStorageEngine.flushIdbWrites();
      const { WorkspaceStore } = window.ZhixuStore;
      const project = await WorkspaceStore.get('projects', 'phase4-paper');
      return { memory: project.sectionSummaries, writes: WorkspaceStore.stats.projectWrites };
    });
    const edit = async sampleSize => {
      await page.$eval('#memory-evidence', (el, sampleSize) => {
        el.textContent = el.textContent.replace(/N=\d+/, `N=${sampleSize}`);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      }, sampleSize);
      await page.waitForFunction(() => document.querySelector('#save-status').textContent === '已保存到此浏览器');
    };
    const setCaret = async () => {
      await page.$eval('#memory-caret', el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        el.closest('#editor').focus();
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      });
    };
    const sendChat = async () => {
      const previous = chatRequests.length;
      await setCaret();
      await page.$eval('#assistant-draft', el => {
        el.value = '请检查章节之间的呼应。';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForFunction(() => !document.querySelector('.send-button').disabled);
      await page.click('.send-button');
      await page.waitForFunction(() => document.querySelector('#ai-stop').hidden);
      assert.equal(chatRequests.length, previous + 1);
      return chatRequests.at(-1).split('[各章摘要')[1]?.split('\n\n')[0];
    };

    await page.goto(url);
    await openAssistant();
    await page.$eval('#memory-evidence', el => {
      const ghost = document.createElement('span');
      ghost.className = 'flow-ghost';
      ghost.textContent = '临时预览不参与提炼';
      el.append(ghost);
    });
    await refreshAndWait('已更新 5 节');
    await page.$eval('#editor .flow-ghost', el => el.remove());
    const initial = (await stored()).memory;
    assert.deepEqual(Object.keys(initial), ['__intro__', '研究发现', '分层分析', '研究发现 #2', '结语']);
    assert.match(initial['研究发现'].summary, /模型提炼N=480/);
    assert.match(initial['分层分析'].summary, /全文首段证据、全文中段统计、全文末段证据/);
    const prompts = memoryRequests.map(req => req.messages.at(-1).content);
    assert(prompts.every(prompt => prompt.length <= inputChars && !prompt.includes('临时预览不参与提炼')));
    assert(prompts.some(prompt => /合并以下各片段的记忆/.test(prompt) && prompt.includes('全文中段统计')));
    assert(memoryRequests.every(req => req.projectId === seed.current && req.providerId === 'fixture-model' && !req.webSearch));
    const firstRunCount = memoryRequests.length;
    await refreshAndWait('已跳过 5 节');
    assert.equal(memoryRequests.length, firstRunCount);
    console.log('PASS 1: 全篇提炼、重复标题、长章节分片归并及跳过未改章节');

    await edit(481);
    const before = await stored();
    assert.match(await sendChat(), new RegExp(sample));
    assert.doesNotMatch(chatRequests.at(-1), /模型提炼N=480/);
    await refreshAndWait('已更新 1 节');
    assert.equal(memoryRequests.length, firstRunCount + 1);
    assert.match(memoryRequests.at(-1).messages[0].content, /N=481/);
    const updated = await stored();
    assert.equal(updated.writes - before.writes, 1);
    assert.equal(JSON.stringify(initial).length, JSON.stringify(updated.memory).length);
    assert.match(updated.memory['研究发现'].summary, /模型提炼N=481/);
    assert.deepEqual(updated.memory['研究发现 #2'], initial['研究发现 #2']);

    // Clear the hot copies to exercise hydration from the actual IndexedDB project row.
    await page.evaluate(() => {
      const key = 'zhixu-workspace-v1';
      const manifest = JSON.parse(localStorage.getItem(key));
      const project = manifest.projects.find(item => item.id === manifest.current);
      delete project.sectionSummaries;
      delete project.html;
      project._idbBody = true;
      localStorage.setItem(key, JSON.stringify(manifest));
    });
    await page.reload();
    await openAssistant();
    assert.deepEqual(await page.evaluate(() => window.workbenchActiveProject().sectionSummaries), updated.memory);
    assert.match(await sendChat(), /论点：控制地区后仍有差异；证据：模型提炼N=481/);
    console.log('PASS 2: 单章同长度改写独立落库，刷新后恢复并优先注入 L1');

    await edit(482);
    responseMode = 'truncate';
    await refreshAndWait('提炼失败');
    assert.match(await sendChat(), new RegExp(sample));
    assert.doesNotMatch(chatRequests.at(-1), /模型提炼N=48[12]/);
    configured = false;
    const beforeOffline = memoryRequests.length;
    await refreshAndWait('AI 服务未配置或暂不可用');
    assert.equal(memoryRequests.length, beforeOffline);

    configured = true;
    responseMode = 'hold';
    await page.click(refresh);
    await waitStatus('正在刷新 1 / 1 节');
    assert.match(await sendChat(), new RegExp(sample));
    assert.equal(memoryRequests.length, beforeOffline + 1);
    await page.click(stop);
    await waitStatus('已停止');
    const deadline = Date.now() + 3000;
    while (!abortedRequests && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(abortedRequests, 1);
    assert.equal((await stored()).memory['研究发现'].summary, updated.memory['研究发现'].summary);

    heldResponse = undefined;
    await page.click(refresh);
    await waitStatus('正在刷新 1 / 1 节');
    await edit(483);
    assert.equal(typeof heldResponse, 'function');
    heldResponse();
    await waitStatus('正文有改动');
    assert.match(await sendChat(), new RegExp(sample));
    assert.doesNotMatch(chatRequests.at(-1), /模型提炼N=482/);
    responseMode = 'complete';
    await refreshAndWait('已更新 1 节');
    assert.match(await sendChat(), /模型提炼N=483/);
    assert.deepEqual(pageErrors, []);
    console.log('PASS 3: 流中断、未配置、主动停止与并发改写均回退本地摘要，聊天可继续（0 pageErrors）');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => server.close());
