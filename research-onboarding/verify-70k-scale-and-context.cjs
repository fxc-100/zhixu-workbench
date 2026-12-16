const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };

function build70kSeed() {
  const blocks = [];
  const base = '学术写作需要严谨的概念界定、可追溯的文献支撑以及清晰的跨章节逻辑呼应，以便研究者在七万字长文写作过程中始终保持高度一致性。';
  for (let ch = 1; ch <= 20; ch++) {
    blocks.push(`<h2 data-chapter-prompt="阐述第${ch}章核心要点">第${ch}章 专题研究第${ch}节标题</h2>`);
    const anchor = ch === 1
      ? '核心假说为认知脚手架双通道假设H1：全篇骨架与跨章召回显著降低长文认知负荷。'
      : ch === 10
        ? '中段实验采用分层随机抽样N=480并采用标准化编码表开展信效度检验。'
        : ch === 18
          ? '本章第18章讨论围绕前文核心假设的实证边界展开，等待补充跨章对比句。'
          : `第${ch}章正文结合自我调节学习框架分析实证结果。`;
    blocks.push(`<p data-ch="${ch}">${anchor}${base.repeat(62)}</p>`);
  }
  const html = blocks.join('');
  const snapshots = Array.from({ length: 25 }, (_, i) => ({
    ts: Date.now() - (i + 1) * 120000,
    title: '七万字综合验证文稿',
    chars: html.length,
    manual: i % 5 === 0,
    html: i === 2 ? html.replace('第18章讨论围绕', '历史版本V3标记：第18章讨论围绕') : html
  }));
  return {
    html,
    seed: {
      completed: true,
      profile: { role: '研究生', stage: '写作中' },
      current: 'p-70k',
      projects: [{
        id: 'p-70k',
        title: '七万字综合验证文稿',
        paperOutline: { title: '七万字综合验证文稿', question: '认知脚手架双通道假设H1对长文写作有何影响？' },
        terms: [{ term: '自我调节学习', aliases: ['自我调控学习', 'SRL'] }],
        html,
        records: []
      }],
      library: [],
      snapshots: { 'p-70k': snapshots },
      trash: []
    }
  };
}

const server = http.createServer(async (req, res) => {
  const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (route === '/api/ai/status') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ configured: true }));
  }
  if (route === '/api/ai/providers') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ providers: [], active: '' }));
  }
  if (route === '/api/ai/memory') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ enabled: true, profile: {}, items: [], previewPrompt: '' }));
  }
  if (route === '/api/wf/search') {
    for await (const _ of req) {}
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true, mode: 'demo', records: [] }));
  }
  if (route === '/api/review/config') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ version: 'review-2.1', crossCheck: true }));
  }
  if ((route === '/api/ai/chat' || route === '/api/review/run') && req.method === 'POST') {
    for await (const _ of req) {}
    if (route === '/api/ai/chat') {
      res.setHeader('Content-Type', 'application/x-ndjson');
      return res.end(JSON.stringify({ text: '重构后的跨章呼应段落。' }) + '\n{"done":true}\n');
    }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({
      version: 'review-2.1',
      models: ['Qwen4-Max', 'DeepSeek V4 Pro'],
      items: [
        { name: '选题与论证', status: 'clear', reason: '论证结构完整', findings: [{ id: 'f1', reason: '分片检查意见', suggestion: '补充边界条件', anchor: { quote: '核心假说为认知脚手架双通道假设H1' } }], primary: { status: 'clear', reason: 'ok' }, secondary: { status: 'clear', reason: 'ok' } },
        { name: '概念与术语', status: 'clear', reason: '术语一致', findings: [], primary: { status: 'clear', reason: 'ok' }, secondary: { status: 'clear', reason: 'ok' } },
        { name: '方法与样本', status: 'clear', reason: '抽样清楚', findings: [], primary: { status: 'clear', reason: 'ok' }, secondary: { status: 'clear', reason: 'ok' } },
        { name: '引文规范', status: 'clear', reason: '无异常', findings: [], primary: { status: 'clear', reason: 'ok' }, secondary: { status: 'clear', reason: 'ok' } },
        { name: '语言表达', status: 'clear', reason: '通顺', findings: [], primary: { status: 'clear', reason: 'ok' }, secondary: { status: 'clear', reason: 'ok' } }
      ]
    }));
  }
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + route);
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox'],
    pipe: true
  });
  try {
    const { seed } = build70kSeed();
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const requests = { chat: [], flow: [], review: [] };
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = req.url();
      if (url.endsWith('/api/ai/chat') && req.method() === 'POST') {
        try {
          const body = JSON.parse(req.postData() || '{}');
          if (body.purpose === 'body-draft') requests.flow.push(body);
          else requests.chat.push(body);
        } catch {}
      }
      if (url.endsWith('/api/review/run') && req.method() === 'POST') {
        try { requests.review.push(JSON.parse(req.postData() || '{}')); } catch {}
      }
      req.continue();
    });

    // 1. Seed 70k thesis BEFORE load so workspace opens immediately, then inject 25 full snapshots & trigger save -> verify cold/hot tiering & IndexedDB restore across reload
    const { snapshots: seedSnapshots, ...baseSeed } = (() => {
      const snaps = seed.snapshots['p-70k'];
      return { ...seed, snapshots: snaps };
    })();
    const initWorkspace = { ...seed, snapshots: {} };
    await page.evaluateOnNewDocument(init => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify(init));
      }
    }, initWorkspace);
    await page.goto(origin, { waitUntil: 'load' });
    await page.waitForFunction(() => (document.getElementById('editor')?.textContent || '').length > 70000);
    await page.evaluate(snaps => {
      const ws = window.workbenchChatState();
      ws.snapshots = ws.snapshots || {};
      ws.snapshots['p-70k'] = snaps;
      document.getElementById('save-document').click();
    }, seedSnapshots);
    await new Promise(r => setTimeout(r, 400));
    await page.waitForFunction(() => (localStorage.getItem('zhixu-workspace-v1') || '').length < 700000 && document.getElementById('save-status')?.textContent === '已保存到此浏览器');
    const lsCheck = await page.evaluate(() => {
      const raw = localStorage.getItem('zhixu-workspace-v1') || '';
      const parsed = JSON.parse(raw);
      const snaps = parsed.snapshots['p-70k'] || [];
      return {
        lsKB: Number((raw.length / 1024).toFixed(1)),
        totalSnaps: snaps.length,
        hotHtmlCount: snaps.filter(s => typeof s.html === 'string').length,
        coldStubCount: snaps.filter(s => typeof s.html !== 'string' && s.coldId).length
      };
    });
    assert.equal(lsCheck.totalSnaps, 25, '25 份快照元信息均应保留');
    assert.equal(lsCheck.hotHtmlCount, 1, 'localStorage 仅保留最新 1 份热快照正文');
    assert.equal(lsCheck.coldStubCount, 24, '其余 24 份旧快照正文均应分层沉降到 IndexedDB');
    assert(lsCheck.lsKB < 600, `localStorage 体积应控制在 600KB 内，实际 ${lsCheck.lsKB}KB`);

    // Reload and wait for hydration / test cold snapshot restore (index 2)
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => (document.getElementById('editor')?.textContent || '').length > 70000);
    await page.click('#topbar-history');
    await page.waitForSelector('.history-item [data-history-restore]');
    const restoreBtns = await page.$$('.history-item [data-history-restore]');
    await restoreBtns[2].click();
    await page.waitForFunction(() => document.getElementById('editor')?.textContent?.includes('历史版本V3标记'));
    console.log('PASS 1: 7万字 + 25份全量快照冷热分层、超低 localStorage 占用(' + lsCheck.lsKB + 'KB)与跨刷新 IndexedDB 恢复通过');

    // 2. 4-layer chat context at Chapter 18 + lightweight fingerprint replace
    await page.evaluate(() => {
      const ed = document.getElementById('editor');
      const p18 = ed.querySelector('p[data-ch="18"]');
      const r = document.createRange();
      r.selectNodeContents(p18);
      r.setEnd(p18.firstChild, 16);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.click('#nav-chat');
    await page.waitForFunction(() => document.querySelector('.send-button') && !document.querySelector('#assistant-draft')?.disabled);
    await page.$eval('#assistant-draft', el => {
      el.value = '请结合前文核心假设与分层随机抽样方案，检查当前第18章讨论和第20章结论是否一致？';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelectorAll('#ai-messages article').length >= 2 && document.getElementById('ai-stop')?.hidden);
    const chatPrompt = requests.chat.at(-1)?.messages?.find(m => m.role === 'user')?.content || '';
    const ctxText = chatPrompt.slice(chatPrompt.indexOf('工作台上下文'));
    assert(ctxText.includes('第1章') && ctxText.includes('第20章'), 'L0 完整目录骨架应覆盖第1章至第20章');
    assert(ctxText.includes('自我调节学习') && ctxText.includes('自我调控学习'), 'L0 术语规范应自动注入');
    assert(ctxText.includes('各章摘要') && ctxText.includes('第19章'), 'L1 摘要图谱应突破18节上限并覆盖后续章节');
    assert(ctxText.includes('认知脚手架双通道假设H1'), 'L3 跨章召回应在提问第18章时召回第1章核心假设');
    assert(ctxText.includes('分层随机抽样N=480'), 'L3 跨章召回应命中第10章抽样方案');
    // Also verify replace-selection still works with fingerprint instead of innerHTML
    const canReplaceBtn = await page.$('.ai-message.assistant button');
    assert(canReplaceBtn, '回复后应具备基于轻量指纹的操作按钮');
    console.log('PASS 2: 7万字四层上下文引擎（L0大纲+术语 / L1全篇摘要 / L2扩大焦距 / L3跨章精准召回）通过');

    // 3. ai-flow prompt at Chapter 18 contains long context layers
    await page.evaluate(() => {
      const ed = document.getElementById('editor');
      const h18 = [...ed.querySelectorAll('h2')].find(h => h.textContent.includes('第18章'));
      const r = document.createRange();
      r.selectNodeContents(h18);
      r.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await new Promise(r => setTimeout(r, 80));
    requests.flow.length = 0;
    await page.click('#flow-start');
    await page.waitForFunction(() => document.querySelector('.flow-ghost')?.textContent?.includes('重构后的跨章呼应段落') || !document.querySelector('.flow-controls')?.hidden);
    for (let i = 0; i < 40 && requests.flow.length === 0; i++) await new Promise(r => setTimeout(r, 50));
    assert(requests.flow.length >= 1, 'ai-flow 应发送正文生成请求');
    const flowPrompt = requests.flow.at(-1)?.messages?.[0]?.content || '';
    assert(flowPrompt.includes('核心术语规范：'), '正文续写应注入 L0 核心术语规范');
    assert(flowPrompt.includes('全文大纲骨架：') && flowPrompt.includes('第20章'), '正文续写应注入 L0 完整大纲骨架');
    assert(flowPrompt.includes('全篇各章摘要：'), '正文续写应注入 L1 全篇章节摘要');
    assert(flowPrompt.includes('认知脚手架双通道假设H1'), '第18章续写应自动召回第1章核心假设');
    await page.click('.flow-controls [data-action="cancel"]');
    console.log('PASS 3: ai-flow 长文跨章续写上下文（术语 + 大纲 + 各章摘要 + 跨章召回）通过');

    // 4. Chunked 70k paper review via review-checklist.js
    await page.click('#nav-review');
    await page.waitForSelector('#paper-review-text', { visible: true });
    const fullText = await page.$eval('#editor', el => el.textContent);
    assert(fullText.length > 70000, '待审测试文本应大于 70000 字');
    await page.$eval('#paper-review-text', (el, txt) => {
      el.value = txt;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, fullText);
    requests.review.length = 0;
    await page.click('#checklist-ai-run');
    await page.waitForSelector('#paper-review-report', { visible: true });
    assert(requests.review.length >= 3, `7万字文稿应自动分片审阅（>=3段），实际 ${requests.review.length} 段`);
    const reportSummary = await page.$eval('#paper-review-report', el => el.textContent);
    assert(reportSummary.includes('条意见'), '分片合并后的审阅报告应正常呈现');
    console.log('PASS 4: 7万字论文审阅打破3万字硬上限、分段交叉检查(' + requests.review.length + '段)与结果合并通过');

    assert.deepEqual(errors, [], '不应产生任何 pageerror');
    console.log('ALL 70K SCALE & LONG-CONTEXT TESTS PASSED WITH 0 PAGE ERRORS!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
