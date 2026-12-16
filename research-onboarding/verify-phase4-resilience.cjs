const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('puppeteer-core');
const { createMemoryStore } = require('./ai-memory.cjs');

const appRoot = path.resolve(__dirname, '../论文写作工作台-HTML版');
const scratchDir = path.resolve(__dirname, 'verify-downloads');
fs.mkdirSync(scratchDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-p4-resilience-'));
  const memFile = path.join(tmpDir, 'ai-memory.json');
  const backupFile = path.join(tmpDir, 'roundtrip-backup.json');
  const memoryStore = createMemoryStore(memFile);
  memoryStore.saveProfile({ discipline: '计算机教育', degreeGoal: '硕士学位论文' });
  memoryStore.saveItem({ scope: 'global', category: 'taboo', title: '禁用套话', content: '避免空泛套话。' });
  memoryStore.saveItem({ scope: 'project', projectId: 'proj-a', projectTitle: '甲文稿', category: 'style', title: '甲文稿实验口径', content: '样本限定大学生群体。' });
  memoryStore.saveItem({ scope: 'project', projectId: 'proj-b', projectTitle: '乙文稿', category: 'style', title: '乙文稿问卷样本', content: '聚焦一线教师访谈。' });

  const state = {
    reviewFailCount: 0,
    activeProviderId: 'default',
    providers: [
      { id: 'ext-gpt', label: 'ChatGPT', model: 'gpt-4o', api: 'openai', keyMask: 'sk-***42', hasKey: true, isLocal: false },
    ],
    chatMode: '429',
    chatPayloads: [],
    wfMode: '429-raw',
    wfHeld: 0,
    wfCanceled: 0,
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = decodeURIComponent(url.pathname);
    const sendJson = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    try {
      if (route === '/api/review/run' && req.method === 'POST') {
        await readBody(req);
        state.reviewFailCount++;
        const status = state.reviewFailCount === 1 ? 502 : 503;
        return sendJson(status, {
          error: `双模型审阅第 ${state.reviewFailCount} 次失败`,
          errors: ['Qwen4-Max 响应超时', 'DeepSeek V4 Pro 触发 429 限流'],
        });
      }
      if (route === '/api/ai/status' && req.method === 'GET') {
        return sendJson(200, {
          configured: true,
          defaultConfigured: true,
          activeProviderId: state.activeProviderId,
          localAiSettings: true,
          chatLimits: { inputChars: 24000, historyReplyChars: 12000, conversationChars: 100000, messages: 24 },
        });
      }
      if (route === '/api/ai/providers') {
        if (req.method === 'GET') {
          return sendJson(200, { ok: true, defaultConfigured: true, activeId: state.activeProviderId, items: state.providers });
        }
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)) || '{}');
          if (body.action === 'select') {
            state.activeProviderId = body.id || 'default';
            return sendJson(200, { ok: true, defaultConfigured: true, activeId: state.activeProviderId, items: state.providers });
          }
          return sendJson(400, { error: 'unsupported action' });
        }
      }
      if (route === '/api/ai/memory') {
        if (req.method === 'GET') {
          const pid = url.searchParams.get('projectId') || '';
          return sendJson(200, { ok: true, ...memoryStore.publicState({ projectId: pid }) });
        }
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req)) || '{}');
          const pid = typeof body.projectId === 'string' ? body.projectId : '';
          if (body.action === 'replaceAll') {
            return sendJson(200, { ok: true, ...memoryStore.replaceAll(body.memory || body, pid) });
          }
          if (body.action === 'saveProfile') return sendJson(200, { ok: true, ...memoryStore.saveProfile(body.profile || body, pid) });
          if (body.action === 'saveItem') return sendJson(200, { ok: true, ...memoryStore.saveItem(body.item || body, pid) });
          return sendJson(400, { error: 'unsupported action' });
        }
      }
      if (route === '/api/ai/chat' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        state.chatPayloads.push(body);
        if (state.chatMode === '429') {
          return sendJson(429, { error: '上游模型限流（429），请稍后重试。' });
        }
        if (state.chatMode === '504') {
          return sendJson(504, { error: '模型网关超时（504），请切换模型后重试。' });
        }
        if (state.chatMode === 'truncate') {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
          res.write(JSON.stringify({ text: '已完成一半的分析结论。' }) + '\n');
          return res.end(); // Intentionally omit {"done":true}
        }
        if (state.chatMode === 'hold') {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
          res.write(JSON.stringify({ text: '开始输出后等待停止' }) + '\n');
          req.once('close', () => { if (!res.writableEnded) res.end(); });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ text: '切回默认后完整回复完成。' }) + '\n' + JSON.stringify({ done: true, finish: 'stop' }) + '\n');
      }
      if (route === '/api/wf/status' && req.method === 'GET') {
        return sendJson(200, { ok: true, configured: true, mode: 'live' });
      }
      if (route === '/api/wf/search' && req.method === 'POST') {
        await readBody(req);
        if (state.wfMode === '429-raw') {
          res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Too Many Requests');
        }
        if (state.wfMode === '429-json') {
          return sendJson(429, { ok: false, error: { code: 'RATE_LIMITED', message: '检索请求过于频繁（429），请稍后再试。' } });
        }
        if (state.wfMode === '504-raw') {
          res.writeHead(504, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Gateway Timeout');
        }
        if (state.wfMode === 'hold') {
          state.wfHeld++;
          res.once('close', () => { if (!res.writableEnded) state.wfCanceled++; });
          return;
        }
        return sendJson(200, {
          ok: true,
          mode: 'live',
          total: 1,
          hasMore: false,
          records: [{
            id: 'wf_Periodical_test1',
            provider: 'wanfang',
            sourceId: 'wf-rec-1',
            docId: 'Periodical_wf-rec-1',
            title: '跨模态检索实证研究',
            author: '李华',
            year: '2025',
            source: '计算机研究与发展',
            type: 'J',
            abstract: '系统评估跨模态对齐在长文档定位中的作用。',
          }],
        });
      }
      if (route === '/api/library/state' && req.method === 'GET') {
        return sendJson(200, { ok: true, records: [], categories: [] });
      }
      if (route.startsWith('/api/library/') || route.startsWith('/api/integrations/') || route.startsWith('/api/sources/')) {
        return sendJson(200, { ok: true, records: [], items: [], configured: false });
      }
      const file = path.resolve(appRoot, route === '/' ? 'index.html' : '.' + route);
      if (!file.startsWith(appRoot + path.sep)) {
        res.writeHead(403);
        return res.end();
      }
      const bytes = await fsp.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      return res.end(bytes);
    } catch (err) {
      res.writeHead(err?.code === 'ENOENT' ? 404 : 500);
      return res.end();
    }
  });

  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await launch({
      executablePath: require('./test-browser.cjs'),
      headless: 'new',
      args: ['--no-sandbox'],
      pipe: true,
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    await page.setViewport({ width: 1440, height: 900 });
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const citeBoxes = JSON.stringify([[0.1, 0.2, 0.3, 0.04]]);
    const initialWorkspace = {
      completed: true,
      profile: { role: '研究生', stage: '初稿写作' },
      current: 'proj-a',
      projects: [
        {
          id: 'proj-a',
          title: '甲文稿',
          style: 'GB/T 7714',
          layout: 'generic',
          html: `<h2>研究基础</h2><p>本文验证核心假设<span data-cite="r1" data-verify="checked" data-evidence-quote="结构化方法提升准确率" data-evidence-location="第 3 页" data-evidence-attachment="att-pdf-1" data-evidence-boxes='${citeBoxes}' data-cite-number="1" contenteditable="false" tabindex="0" role="button">[1]</span>。</p>`,
          records: [{
            id: 'r1',
            title: '结构化方法研究',
            author: '张明',
            year: '2024',
            source: '教育研究',
            type: 'J',
            attachments: [{ id: 'att-pdf-1', name: 'sample.pdf', type: 'application/pdf' }],
          }],
        },
        {
          id: 'proj-b',
          title: '乙文稿',
          style: 'GB/T 7714',
          layout: 'generic',
          html: '<h2>问卷设计</h2><p>聚焦一线教师访谈编码。</p>',
          records: [],
        },
      ],
      library: [
        {
          id: 'r1',
          title: '结构化方法研究',
          author: '张明',
          year: '2024',
          source: '教育研究',
          type: 'J',
          attachments: [{ id: 'att-pdf-1', name: 'sample.pdf', type: 'application/pdf' }],
        },
      ],
      categories: [{ id: 'uncategorized', name: '未分类' }],
      readingAnnotations: {
        'doc-key-1': [{
          id: 'anno-1',
          page: 2,
          tool: 'highlight',
          color: 'claim',
          quote: '结构化方法提升准确率',
          note: '已核对页码与原句',
          boxes: [[0.1, 0.2, 0.3, 0.04]],
        }],
      },
      readingSummaries: {
        'doc-key-1': { text: '全文核心结论总结', updatedAt: 1700000000000 },
      },
      snapshots: {
        'proj-a': [
          { ts: 5000, title: '最新快照', html: '<h2>最新快照</h2><p>热层快照文本。</p>', chars: 12 },
          { ts: 4000, title: '快照4', html: '<p>冷层快照-4</p>', chars: 10 },
          { ts: 3000, title: '快照3', html: '<p>冷层快照-3</p>', chars: 10 },
          { ts: 2000, title: '快照2', html: '<p>冷层快照-2</p>', chars: 10 },
          { ts: 1000, title: '冷快照首版', html: '<p>COLD-SNAPSHOT-1-MARKER</p>', chars: 20 },
        ],
      },
      trash: [],
    };

    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.evaluate(async seed => {
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify(seed));
      localStorage.removeItem('zhixu-ai-chat-history-v1');
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('zhixu-local-files', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
          if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups');
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('files', 'readwrite');
          tx.objectStore('files').put({
            id: 'att-pdf-1',
            name: 'sample.pdf',
            type: 'application/pdf',
            blob: new Blob(['PDF-RESILIENCE-BYTES'], { type: 'application/pdf' }),
          }, 'att-pdf-1');
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    }, initialWorkspace);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('#editor [data-cite="r1"]');
    // Wait for initial migration to IndexedDB (including cold snapshot tiering)
    await page.waitForFunction(async () => {
      await window.ZhixuStorageEngine.flushIdbWrites();
      return !window.ZhixuStorageEngine.needsMigration();
    });

    // =========================================================================
    // PASS 1: Dual-model review failure -> manual import preserving citations
    // =========================================================================
    await page.click('#nav-review');
    await page.waitForSelector('#paper-review-use-current', { visible: true });
    await page.click('#paper-review-use-current');
    await page.waitForFunction(() => document.querySelector('#paper-review-status')?.textContent.includes('已载入当前文稿'));
    await page.type('#review-notes', '导师意见：先人工核对第三页引文。');
    await page.click('#checklist-ai-run');
    await page.waitForSelector('#paper-review-manual', { visible: true });
    const failStatus1 = await page.$eval('#paper-review-status', el => el.textContent);
    assert.match(failStatus1, /第 1 次失败/);
    assert.match(failStatus1, /人工审阅：导入编辑器/);

    // Retry once, update notes, verify fresh closure on second failure
    await page.type('#review-notes', '（二次补充备注）');
    await page.click('#checklist-ai-run');
    await page.waitForFunction(() => document.querySelector('#paper-review-status')?.textContent.includes('第 2 次失败'));
    await page.click('#paper-review-manual');
    await page.waitForSelector('#paper-review-panel:not([hidden])');

    const citePreserved = await page.$eval('#editor [data-cite="r1"]', el => ({
      verify: el.dataset.verify,
      stale: el.dataset.evidenceStale,
      quote: el.dataset.evidenceQuote,
      location: el.dataset.evidenceLocation,
      attachment: el.dataset.evidenceAttachment,
      boxes: el.dataset.evidenceBoxes,
      text: el.textContent,
    }));
    assert.equal(citePreserved.verify, 'exists');
    assert.equal(citePreserved.stale, '1');
    assert.equal(citePreserved.quote, '结构化方法提升准确率');
    assert.equal(citePreserved.location, '第 3 页');
    assert.equal(citePreserved.attachment, 'att-pdf-1');
    assert.equal(citePreserved.boxes, citeBoxes);
    assert.match(await page.$eval('#references', el => el.textContent), /结构化方法研究/);
    const manualBanner = await page.$eval('#paper-review-panel', el => el.textContent);
    assert.match(manualBanner, /人工审阅回退模式/);
    assert.match(manualBanner, /二次补充备注/);
    console.log('PASS 1: 双模型审阅失败重试及人工导入保留完整引文与备注');

    // Switch back to proj-a before PASS 2
    await page.select('#projects', 'proj-a');
    await page.waitForFunction(() => document.querySelector('#project-title')?.textContent === '甲文稿');

    // =========================================================================
    // PASS 2: Chat & Search resilience + model/network/memory transparency
    // =========================================================================
    await page.click('#nav-chat');
    await page.waitForFunction(() => document.querySelector('#ai-scope')?.dataset.memoryProject === 'proj-a' && document.querySelector('#ai-scope')?.textContent.includes('甲文稿实验口径'));

    const scopeA = await page.$eval('#ai-scope', el => ({ text: el.textContent, ...el.dataset }));
    assert.equal(scopeA.modelId, 'default');
    assert.equal(scopeA.networkMode, 'default-only');
    assert.equal(scopeA.memoryGlobalCount, '2');
    assert.equal(scopeA.memoryProjectCount, '1');
    assert.match(scopeA.text, /模型：工作台默认助手/);
    assert.match(scopeA.text, /外网：发往默认模型（未开启网页检索）/);
    assert.match(scopeA.text, /全局\(研究档案、禁用套话\)/);
    assert.match(scopeA.text, /本文稿\(甲文稿实验口径\)/);
    assert.equal(await page.$eval('#ai-memory-pill', el => el.textContent), '记忆 · 3');

    // Switch project -> project memory isolates cleanly
    await page.select('#projects', 'proj-b');
    await page.waitForFunction(() => document.querySelector('#ai-scope')?.dataset.memoryProject === 'proj-b' && document.querySelector('#ai-scope')?.textContent.includes('乙文稿问卷样本'));
    const scopeBText = await page.$eval('#ai-scope', el => el.textContent);
    assert.doesNotMatch(scopeBText, /甲文稿实验口径/);
    assert.match(scopeBText, /本文稿\(乙文稿问卷样本\)/);

    // Toggle web search chip -> external network cue updates
    await page.click('#ai-web');
    await page.waitForFunction(() => document.querySelector('#ai-scope')?.dataset.networkMode === 'default-web');
    assert.match(await page.$eval('#ai-scope', el => el.textContent), /外网：发往默认模型 \+ 联网检索/);
    await page.click('#ai-web');

    // 429 rate-limit + question recovery
    await page.type('#assistant-draft', '触发限流测试');
    await page.click('.send-button');
    await page.waitForSelector('.ai-interruption', { visible: true });
    assert.match(await page.$eval('.ai-interruption', el => el.textContent), /429|限流/);
    await page.click('.ai-recover-question');
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '触发限流测试');
    await page.$eval('#assistant-draft', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });

    // Switch to external model -> check transparency & no overflow on desktop + mobile
    await page.select('#ai-model-select', 'ext-gpt');
    await page.waitForFunction(() => document.querySelector('#ai-scope')?.dataset.modelId === 'ext-gpt');
    const extScope = await page.$eval('#ai-scope', el => ({ text: el.textContent, ...el.dataset }));
    assert.equal(extScope.networkMode, 'external');
    assert.match(extScope.text, /ChatGPT · gpt-4o/);
    assert.match(extScope.text, /外网：发往外部模型（未开启网页检索）/);

    const deskOverflow = await page.$eval('#workspace-assistant', el => el.scrollWidth - el.clientWidth);
    assert.ok(deskOverflow <= 2, `桌面端聊天侧栏存在横向溢出: ${deskOverflow}`);
    await page.setViewport({ width: 390, height: 844 });
    await page.click('#mobile-assistant');
    await page.waitForFunction(() => document.querySelector('#workspace-assistant') && !document.querySelector('#workspace-assistant').inert);
    const mobileOverflow = await page.$eval('#workspace-assistant', el => el.scrollWidth - el.clientWidth);
    assert.ok(mobileOverflow <= 2, `窄屏聊天侧栏存在横向溢出: ${mobileOverflow}`);
    await page.setViewport({ width: 1440, height: 900 });
    await page.evaluate(() => {
      if (document.querySelector('#workspace')?.classList.contains('assistant-collapsed')) {
        document.querySelector('#nav-chat')?.click();
      }
    });
    await page.waitForFunction(() => !document.querySelector('#workspace-assistant').inert);

    // Stream truncation preserves partial reply + shows interruption notice
    state.chatMode = 'truncate';
    await page.type('#assistant-draft', '流截断测试');
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelectorAll('.ai-interruption').length === 2);
    const truncText = await page.$eval('#ai-messages', el => el.textContent);
    assert.match(truncText, /已完成一半的分析结论/);
    assert.match(truncText, /流式回复意外截断/);

    // 504 timeout
    state.chatMode = '504';
    await page.type('#assistant-draft', '超时测试');
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelectorAll('.ai-interruption').length === 3);
    assert.match(await page.$$eval('.ai-interruption', els => els.at(-1).textContent), /504|超时/);

    // User abort (#ai-stop)
    state.chatMode = 'hold';
    await page.type('#assistant-draft', '中止测试');
    await page.click('.send-button');
    await page.waitForSelector('#ai-stop:not([hidden])', { visible: true });
    await page.click('#ai-stop');
    await page.waitForFunction(() => document.querySelectorAll('.ai-interruption').length === 4);
    assert.match(await page.$$eval('.ai-interruption', els => els.at(-1).textContent), /已停止生成/);

    // Switch back to default model & complete normally
    state.chatMode = 'ok';
    await page.select('#ai-model-select', 'default');
    await page.waitForFunction(() => document.querySelector('#ai-scope')?.dataset.modelId === 'default');
    await page.type('#assistant-draft', '切回默认后完成');
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelector('#ai-messages')?.textContent.includes('切回默认后完整回复完成') && document.querySelector('#ai-stop')?.hidden);
    assert.equal(state.chatPayloads.at(-1).providerId, undefined);
    assert.equal(state.chatPayloads.at(-1).projectId, 'proj-b');

    // /api/wf/search 429 in chat Wanfang mode (non-JSON body)
    await page.click('[data-chip="library"]');
    await page.type('#assistant-draft', '依据万方检索自主学习');
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelectorAll('.ai-interruption').length === 5);
    assert.match(await page.$$eval('.ai-interruption', els => els.at(-1).textContent), /429|限流/);
    const beforeSearch = state.chatPayloads.length;
    state.wfMode = '504-raw';
    await page.$eval('#assistant-draft', el => { el.value = '依据万方检索自主学习进展'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelectorAll('.ai-interruption').length === 6);
    assert.match(await page.$$eval('.ai-interruption', els => els.at(-1).textContent), /万方检索超时/);

    state.wfMode = 'hold';
    await page.waitForFunction(() => document.querySelector('#ai-stop').hidden);
    await page.$eval('#assistant-draft', el => { el.value = '请用万方检索课堂认知负荷'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('.send-button');
    for (let tries = 0; !state.wfHeld && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(state.wfHeld, 1, '停止前请求已到达模拟万方上游');
    await page.click('#ai-stop');
    await page.waitForFunction(() => document.querySelectorAll('.ai-interruption').length === 7);
    for (let tries = 0; !state.wfCanceled && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(state.wfCanceled, 1, '停止必须关闭检索连接');
    assert.equal(state.chatPayloads.length, beforeSearch, '检索超时和停止均不应继续请求模型');
    await page.click('[data-chip="library"]');

    // /api/wf/search 429 JSON + retry recovery in Find panel
    state.wfMode = '429-json';
    await page.click('#nav-search');
    await page.waitForSelector('#find-query', { visible: true });
    await page.type('#find-query', '跨模态检索');
    await page.waitForSelector('#find-results [data-fallback="retry"]', { visible: true });
    assert.match(await page.$eval('#find-results .search-empty-state', el => el.textContent), /过于频繁/);
    state.wfMode = '504-raw';
    await page.click('#find-results [data-fallback="retry"]');
    await page.waitForFunction(() => document.querySelector('#find-results .search-empty-state')?.textContent.includes('检索超时'));
    state.wfMode = 'ok';
    await page.click('#find-results [data-fallback="retry"]');
    await page.waitForFunction(() => document.querySelector('#find-results')?.textContent.includes('跨模态检索实证研究'));
    console.log('PASS 2: 聊天/万方检索限流、截断、超时、中止、切回模型与全局/项目记忆透明隔离');

    // =========================================================================
    // PASS 3: Full-workspace backup export/import roundtrip (cold snaps + memory + annotations)
    // =========================================================================
    await page.click('#find-back');
    await page.waitForSelector('#nav-library', { visible: true });
    await page.click('#nav-library');
    await page.waitForSelector('#library-backup', { visible: true });
    await page.click('#library-backup');
    await page.waitForSelector('#backup-create', { visible: true });
    await page.click('#backup-create');
    await page.waitForSelector('#backup-export', { visible: true });
    const backupDetailText = await page.$eval('#backup-detail', el => el.textContent);
    assert.match(backupDetailText, /含 AI 记忆库（3 条）/);

    const exported = await page.evaluate(async () => {
      const list = await window.ZhixuStore.BackupStore.list();
      return (list || []).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    });

    assert.equal(exported.format, 'zhixu-workspace-backup');
    assert.equal(exported.extra?.aiMemory?.profile?.discipline, '计算机教育');
    assert.equal(exported.extra?.aiMemory?.items?.length, 3);
    assert.equal(exported.state.snapshots['proj-a'].length, 5);
    assert.ok(exported.state.snapshots['proj-a'].every(s => typeof s.html === 'string' && s.html.length > 0), '冷层快照导出前应完成水合');
    assert.ok(exported.state.snapshots['proj-a'].some(s => s.html.includes('COLD-SNAPSHOT-1-MARKER')));
    assert.equal(exported.state.readingAnnotations['doc-key-1'][0].note, '已核对页码与原句');
    assert.equal(exported.state.readingSummaries['doc-key-1'].text, '全文核心结论总结');

    // Verify SHA-256 checksum matches module output
    const expectedHash = crypto.createHash('sha256')
      .update(JSON.stringify({ state: exported.state, files: exported.files, extra: exported.extra ?? null }))
      .digest('hex');
    assert.equal(exported.checksum, expectedHash);
    fs.writeFileSync(backupFile, JSON.stringify(exported), 'utf8');

    // Wipe workspace IndexedDBs + localStorage + backend AI memory
    await page.evaluate(async () => {
      localStorage.clear();
      await fetch('/api/ai/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'replaceAll', memory: { enabled: false, profile: {}, items: [] } }),
      });
      for (const dbName of ['zhixu-workspace-db', 'zhixu-local-snapshots', 'zhixu-local-files']) {
        await new Promise((resolve, reject) => {
          const req = indexedDB.deleteDatabase(dbName);
          req.onsuccess = resolve;
          req.onerror = () => reject(req.error);
          req.onblocked = resolve;
        });
      }
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true,
        profile: {},
        current: 'wiped',
        projects: [{ id: 'wiped', title: '已清空空白稿', html: '<p>空白</p>', records: [] }],
        library: [],
        categories: [{ id: 'uncategorized', name: '未分类' }],
        trash: [],
      }));
    });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.querySelector('#project-title')?.textContent === '已清空空白稿');

    // Upload exported JSON backup & restore
    await page.waitForSelector('#nav-library', { visible: true });
    await page.click('#nav-library');
    await page.waitForSelector('#library-backup', { visible: true });
    await page.click('#library-backup');
    await page.waitForSelector('#backup-input', { visible: true });
    await (await page.$('#backup-input')).uploadFile(backupFile);
    await page.waitForSelector('#backup-file-restore', { visible: true });
    assert.match(await page.$eval('#backup-file-detail', el => el.textContent), /含 AI 记忆库（3 条）/);

    page.once('dialog', d => d.accept());
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#backup-file-restore')]);
    await page.waitForFunction(() => document.querySelector('#editor') && !window.ZhixuStorageEngine.needsInitialHydration());
    await page.select('#projects', 'proj-a');
    await page.waitForSelector('#editor [data-cite="r1"]');

    const restored = await page.evaluate(async () => {
      await window.ZhixuStorageEngine.hydrateAll(window.workbenchChatState());
      const st = window.workbenchChatState();
      const projA = st.projects.find(p => p.id === 'proj-a');
      const attId = projA?.records?.[0]?.attachments?.[0]?.id;
      const coldSnaps = await window.ZhixuStore.SnapshotStore.getByProject('proj-a');
      const fileEntry = attId ? await window.ZhixuStore.FileStore.get(attId) : null;
      const pdfBytes = fileEntry?.blob ? await fileEntry.blob.text() : '';
      const memResp = await (await fetch('/api/ai/memory?projectId=proj-a')).json();
      return {
        snapshots: st.snapshots?.['proj-a'] || [],
        coldSnapsCount: Array.isArray(coldSnaps) ? coldSnaps.length : 0,
        annotations: st.readingAnnotations?.['doc-key-1'] || [],
        summary: st.readingSummaries?.['doc-key-1']?.text || '',
        pdfBytes,
        memory: memResp,
      };
    });

    assert.equal(restored.snapshots.length, 5);
    assert.equal(restored.coldSnapsCount, 5);
    assert.ok(restored.snapshots.some(s => s.html?.includes('COLD-SNAPSHOT-1-MARKER')), '冷快照历史内容必须完整还原');
    assert.equal(restored.annotations[0]?.note, '已核对页码与原句');
    assert.equal(restored.summary, '全文核心结论总结');
    assert.equal(restored.pdfBytes, 'PDF-RESILIENCE-BYTES');
    assert.equal(restored.memory.enabled, true);
    assert.equal(restored.memory.profile.discipline, '计算机教育');
    assert.equal(restored.memory.items.length, 3);
    assert.deepEqual(pageErrors, [], `不允许出现 pageerror: ${pageErrors.join('; ')}`);
    console.log('PASS 3: 全库（冷快照 + 精读批注 + AI 记忆元信息 + PDF 附件）导出与清空还原闭环');
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
