const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const appRoot = path.resolve(__dirname, '../论文写作工作台-HTML版');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

(async () => {
  let aiMode = 'ok';
  let aiCallCount = 0;
  let resumeScan;

  const server = http.createServer(async (req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const sendJson = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (route === '/api/wf/status') return sendJson(200, { ok: true, configured: false, mode: 'demo' });
    if (route === '/api/ai/status') return sendJson(200, { configured: true, localAiSettings: true });
    if (route === '/api/ai/providers') return sendJson(200, { ok: true, activeId: 'default', defaultConfigured: true, items: [] });
    if (route === '/api/ai/memory') return sendJson(200, { ok: true, enabled: true, profile: {}, items: [], activeCount: 0 });
    if (route === '/api/ai/chat' && req.method === 'POST') {
      aiCallCount++;
      let raw = '';
      for await (const chunk of req) raw += chunk;
      if (aiMode === '503') return sendJson(503, { error: 'AI 服务暂不可用' });
      let payload = [];
      try {
        const body = JSON.parse(raw);
        const userMsg = body.messages?.[body.messages.length - 1]?.content || '[]';
        payload = JSON.parse(userMsg);
      } catch {}
      if (aiMode === 'delay-first' && payload[0]?.idx === 0) {
        await new Promise(resolve => { resumeScan = resolve; });
      }
      const out = payload.map(item => {
        if (item.fileName.startsWith('分册研究')) {
          return { idx: item.idx, title: '研究资料第' + (item.idx + 1) + '册', author: '测试作者', year: '2026' };
        }
        if (item.fileName.includes('余华研究')) {
          return {
            idx: item.idx,
            title: '论余华小说的家庭伦理书写',
            author: '李明',
            year: '2023',
            source: '中国现代文学研究丛刊',
            type: 'J',
            material: 'article',
            doi: item.fileName.includes('2025') ? '10.1234/yuhua.2025' : '10.1234/yuhua.2023',
            volume: '12',
            issue: '3',
            pages: '45-58',
            abstract: '',
          };
        }
        if (item.fileName.includes('scan_002')) {
          return { idx: item.idx, title: '', author: '王芳', year: '2024', source: '', type: 'Z', material: 'ancient', doi: '', abstract: '' };
        }
        if (item.fileName.includes('田野数据表')) {
          return { idx: item.idx, title: '田野调查原始数据表', author: '', year: '', source: '', type: 'Z', material: 'dataset', doi: '', abstract: '' };
        }
        return { idx: item.idx, title: 'AI 识别补充题名', author: '赵敏', year: '2025', source: '学术月刊', type: 'J', material: 'article', doi: '', abstract: '' };
      });
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ text: JSON.stringify(out) }) + '\n' + JSON.stringify({ done: true }) + '\n');
      return;
    }
    if (route === '/api/library/assets' && req.method === 'POST') {
      req.resume();
      return sendJson(503, { ok: false });
    }
    if (route.startsWith('/api/library/assets/')) return sendJson(404, { ok: false });
    if (route.startsWith('/api/library/') || route.startsWith('/api/integrations/') || route.startsWith('/api/sources/')) {
      return sendJson(200, { ok: true, records: [], categories: [], items: [] });
    }
    const file = path.resolve(appRoot, route === '/' ? 'index.html' : '.' + route);
    if (!file.startsWith(appRoot + path.sep)) {
      res.writeHead(403);
      return res.end();
    }
    try {
      const data = await fsp.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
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
    page.on('pageerror', err => {
      pageErrors.push(err.message);
      console.error(err.stack);
    });

    const seed = {
      completed: true,
      profile: { role: '硕士研究生', stage: '初稿写作' },
      preferences: { paper: 'white', fontSize: '19' },
      current: 'p-test',
      projects: [{
        id: 'p-test',
        title: '余华小说父子关系研究',
        style: 'GB/T 7714',
        layout: 'generic',
        html: '<h2 data-plan-section="sec-1" data-chapter-prompt="本节问题：父子关系研究已有哪些路径，缺环何在">问题提出与研究现状</h2><p>正文引用测试<span data-cite="proj-cited" data-verify="checked" contenteditable="false">[1]</span>。</p><h2>叙事时序与父权的消解</h2><p>第二章内容。</p>',
        writingPlan: {
          sections: [{
            id: 'sec-1',
            title: '问题提出与研究现状',
            sourceKeys: ['title:已引用核心文献'],
            evidenceIds: ['ev-1'],
          }],
        },
        records: [
          { id: 'proj-cited', title: '已引用核心文献', author: '陈思', year: '2024', source: '文学评论', type: 'J', categories: ['uncategorized'] },
          { id: 'proj-uncited', title: '未引用备选文献', author: '周琳', year: '2022', source: '文艺研究', type: 'J', categories: ['uncategorized'] },
        ],
      }],
      library: [
        { id: 'proj-cited', title: '已引用核心文献', author: '陈思', year: '2024', source: '文学评论', type: 'J', sourceType: 'catalog', categories: ['uncategorized'] },
        { id: 'proj-uncited', title: '未引用备选文献', author: '周琳', year: '2022', source: '文艺研究', type: 'J', sourceType: 'catalog', categories: ['uncategorized'] },
      ],
      readingEvidence: [{
        id: 'ev-1',
        title: '论余华部分作品中的“弑父”情节',
        topic: '弑父叙事',
        entry: { page: 3, quote: '原文证据' },
        attachments: [{ id: 'fake-att', name: 'sample.pdf' }],
      }],
      categories: [{ id: 'uncategorized', name: '未分类' }],
      snapshots: {},
      trash: [],
    };

    const seedScript = await page.evaluateOnNewDocument(s => {
      if (window.top !== window) return;
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify(s));
    }, seed);
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.removeScriptToEvaluateOnNewDocument(seedScript.identifier);
    await page.waitForSelector('#outline .outline-button');

    // PASS 1: 章节提示仅保留正文目录与写作提示输入框，不渲染图书馆资料与证据笔记
    await page.click('#outline [data-prompt-index="0"]');
    await page.waitForSelector('#chapter-prompt-0', { visible: true });
    const outlineCheck = await page.evaluate(() => ({
      promptVal: document.getElementById('chapter-prompt-0')?.value || '',
      sectionRecords: document.querySelectorAll('#outline [data-section-record]').length,
      planNotes: document.querySelectorAll('#outline [data-plan-note]').length,
      chapterEvidence: document.querySelectorAll('#outline .chapter-evidence').length,
      headings: [...document.querySelectorAll('#outline .outline-button')].map(b => b.textContent.trim()),
    }));
    assert.match(outlineCheck.promptVal, /父子关系研究已有哪些路径/);
    assert.equal(outlineCheck.sectionRecords, 0, '章节提示中不应渲染本节的图书馆资料');
    assert.equal(outlineCheck.planNotes, 0, '章节提示中不应渲染本节证据笔记');
    assert.equal(outlineCheck.chapterEvidence, 0, '章节提示中不应存在 .chapter-evidence 块');
    assert.deepEqual(outlineCheck.headings, ['问题提出与研究现状', '叙事时序与父权的消解']);
    const bibliography = await page.$eval('#references', el => el.textContent);
    assert.match(bibliography, /已引用核心文献/);
    assert.doesNotMatch(bibliography, /未引用备选文献/);
    assert.doesNotMatch(await page.$eval('#outline', el => el.textContent), /本节的图书馆资料|已引用核心文献|未引用备选文献|弑父叙事/);
    console.log('PASS 1: 章节提示只保留目录标题与章节写作提示输入框');

    // PASS 2: 打开图书馆大舞台 -> 多文件 AI 初步扫描预填 + 缺失校验 + 批量收录
    await page.click('#studio-layout-switch [data-studio-mode="library"]');
    await page.waitForSelector('#library-stage:not([hidden])');
    await page.click('#library-stage-upload');
    await page.waitForSelector('#personal-record-form', { visible: true });

    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['论文正文片段：探讨余华小说的家庭伦理秩序。'], '余华研究_2023.txt', { type: 'text/plain' }));
      dt.items.add(new File([''], 'scan_002.pdf', { type: 'application/pdf' }));
      dt.items.add(new File(['col1,col2\n1,2'], '田野数据表.csv', { type: 'text/csv' }));
      const input = document.getElementById('personal-files');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await page.waitForSelector('#personal-batch-panel:not([hidden])');
    await page.waitForFunction(() => document.getElementById('personal-scan-status')?.textContent.includes('AI 初步扫描完成'));
    assert.ok(aiCallCount >= 1, '应触发 AI 初步扫描接口');

    const batchState = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#personal-batch-list .personal-batch-row')];
      return rows.map(row => ({
        title: row.querySelector('[data-batch-field="title"]').value,
        author: row.querySelector('[data-batch-field="author"]').value,
        year: row.querySelector('[data-batch-field="year"]').value,
        titleMissing: row.querySelector('[data-batch-field="title"]').classList.contains('is-missing'),
        authorMissing: row.querySelector('[data-batch-field="author"]').classList.contains('is-suggested-missing'),
      }));
    });
    assert.equal(batchState.length, 3);
    assert.equal(batchState[0].title, '论余华小说的家庭伦理书写');
    assert.equal(batchState[0].author, '李明');
    assert.equal(batchState[0].year, '2023');
    assert.equal(batchState[1].titleMissing, true, '无意义文件名且无文本时应高亮待补题名');
    assert.equal(batchState[2].authorMissing, true, '缺失作者应标出提示');


    // 先不填第 2 条缺题名直接提交 -> 应留在弹窗并聚焦缺题名输入框（不被原生 required 卡死）
    await page.click('#personal-submit-btn');
    await page.waitForFunction(() => document.activeElement?.dataset?.batchIdx === '1' && document.activeElement?.dataset?.batchField === 'title');
    assert.equal(await page.$eval('#dialog', d => d.open), true);

    // 补全第 2 条题名后提交 -> 批量收录 3 条进入图书馆
    await page.type('#personal-batch-list [data-batch-idx="1"][data-batch-field="title"]', '手稿扫描件第一册');
    await page.click('#personal-submit-btn');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);
    await page.waitForFunction(() => document.querySelectorAll('#library-stage .library-stage-card').length === 3);
    console.log('PASS 2: 多文件 AI 初步扫描预填、缺项高亮校验与一键批量收录通过');

    // PASS 3: AI 不可用（503）时降级到本地规则预填，且单文件不覆盖用户手填题名
    aiMode = '503';
    await page.click('#library-stage-upload');
    await page.waitForSelector('#personal-record-form', { visible: true });
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['研究方法探讨'], '张伟 - 叙事学方法论_2022.txt', { type: 'text/plain' }));
      dt.items.add(new File(['地方志文献摘录'], '地方志摘录.txt', { type: 'text/plain' }));
      const input = document.getElementById('personal-files');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.getElementById('personal-scan-status')?.textContent.includes('本地规则预填'));
    const fallbackRow0 = await page.evaluate(() => ({
      title: document.querySelector('#personal-batch-list [data-batch-idx="0"][data-batch-field="title"]')?.value,
      author: document.querySelector('#personal-batch-list [data-batch-idx="0"][data-batch-field="author"]')?.value,
      year: document.querySelector('#personal-batch-list [data-batch-idx="0"][data-batch-field="year"]')?.value,
    }));
    assert.equal(fallbackRow0.author, '张伟');
    assert.equal(fallbackRow0.year, '2022');
    assert.match(fallbackRow0.title, /叙事学方法论/);
    await page.click('#personal-submit-btn');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);

    // 单文件先手填题名再选文件：AI 恢复正常也不能覆盖手填内容
    aiMode = 'ok';
    await page.click('#library-stage-upload');
    await page.waitForSelector('#personal-record-form', { visible: true });
    await page.type('#personal-record-form [name="title"]', '用户手填优先题名');
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['测试全文片段'], '余华研究_2025.txt', { type: 'text/plain' }));
      const input = document.getElementById('personal-files');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.getElementById('personal-scan-status')?.textContent.includes('AI 初步扫描完成'));
    assert.equal(await page.$eval('#personal-record-form [name="title"]', el => el.value), '用户手填优先题名');
    await page.click('#personal-submit-btn');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);
    console.log('PASS 3: AI 不可用优雅降级本地预填与用户手填字段保护通过');

    // PASS 4: 图书馆批量管理（勾选无整块重绘）、5 种格式批量导出、批量删除及持久化
    await page.click('[data-stage-tab="all"]');
    await page.waitForFunction(() => document.querySelectorAll('#library-stage .library-stage-card').length === 8);
    await page.click('#library-stage-batch-toggle');
    await page.waitForSelector('#library-stage-batch-bar:not([hidden])');

    // 勾选前 2 张卡片，验证 #library-stage-query 与卡片 DOM 引用未被整块销毁重建
    const zeroRedrawOk = await page.evaluate(() => {
      const queryRef = document.getElementById('library-stage-query');
      const cards = [...document.querySelectorAll('#library-stage .library-stage-card')];
      const firstCardRef = cards[0];
      cards[0].querySelector('[data-stage-select]').click();
      cards[1].querySelector('[data-stage-select]').click();
      return {
        sameQuery: document.getElementById('library-stage-query') === queryRef,
        sameCard: document.querySelectorAll('#library-stage .library-stage-card')[0] === firstCardRef,
        selectedCount: document.querySelectorAll('#library-stage .library-stage-card.is-selected').length,
        barText: document.getElementById('library-batch-count')?.textContent,
      };
    });
    assert.equal(zeroRedrawOk.sameQuery, true);
    assert.equal(zeroRedrawOk.sameCard, true, '勾选复选框时不应整块重绘书架 DOM');
    assert.equal(zeroRedrawOk.selectedCount, 2);
    assert.match(zeroRedrawOk.barText, /已选 2 \/ 8 条/);


    for (const fmt of ['bib', 'ris', 'csv', 'txt', 'json']) {
      await page.select('#library-batch-export-format', fmt);
      await page.evaluate(() => {
        window.capturedExport = null;
        const capture = e => {
          const link = e.target.closest('a[download]');
          if (!link) return;
          document.removeEventListener('click', capture, true);
          e.preventDefault();
          window.capturedExport = fetch(link.href).then(async res => ({ filename: link.download, content: await res.text() }));
        };
        document.addEventListener('click', capture, true);
      });
      await page.click('#library-batch-export');
      const exp = await page.evaluate(() => window.capturedExport);
      assert.ok(exp.filename.startsWith('知序图书馆-2条-') && exp.filename.endsWith('.' + fmt));
      if (fmt === 'bib') assert.match(exp.content, /^@\w+\{zhixu_/);
      if (fmt === 'ris') assert.match(exp.content, /TY\s{2}-[\s\S]*ER\s{2}-/);
      if (fmt === 'csv') {
        const reparsed = await page.evaluate(csv => window.ZHIXU_IMPORT.parseRecords(csv).length, exp.content);
        assert.equal(reparsed, 2, '导出的 CSV 应可被导入解析器无损回读');
      }
      if (fmt === 'txt') assert.match(exp.content, /^\[1\][\s\S]*\[2\]/);
      if (fmt === 'json') assert.equal(JSON.parse(exp.content).length, 2);
    }
    console.log('PASS 4: 零重绘多选与 5 种格式批量导出（含 CSV 回读）通过');

    // 批量删除勾选的 2 条并刷新验证持久化
    await page.click('#library-batch-delete');
    await page.waitForSelector('#batch-delete-confirm', { visible: true });
    const protectedCount = await page.evaluate(async () => {
      const db = window.ZhixuStore.WorkspaceStore;
      await window.ZhixuStorageEngine.flushIdbWrites();
      const run = db.runBatch;
      db.runBatch = async () => { throw Error('模拟移除时磁盘写入失败'); };
      try {
        const button=document.getElementById('batch-delete-confirm');
        await button.onclick();
        if(button.disabled)throw Error('失败后未恢复删除按钮');
        return window.workbenchChatState().library.length;
      } finally { db.runBatch = run; }
    });
    assert.equal(protectedCount, 8, '删除未提交时必须恢复原题录，允许重试');
    await page.click('#batch-delete-confirm');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);
    await page.waitForFunction(() => document.querySelectorAll('#library-stage .library-stage-card').length === 6);

    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#studio-layout-switch [data-studio-mode="library"]', { visible: true });
    await page.click('#studio-layout-switch [data-studio-mode="library"]');
    await page.waitForFunction(() => document.querySelectorAll('#library-stage .library-stage-card').length === 6);

    // 验证 project 页签批量移除保护已引用文献
    await page.click('[data-stage-tab="project"]');
    await page.waitForFunction(() => document.querySelectorAll('#library-stage .library-stage-card').length === 2);
    await page.click('#library-stage-batch-toggle');
    await page.click('#library-batch-select-all');
    await page.click('#library-batch-delete');
    await page.waitForSelector('#batch-delete-confirm', { visible: true });
    const confirmText = await page.$eval('#dialog-content', el => el.textContent);
    assert.match(confirmText, /1 条已在当前正文引用中出现/);
    await page.click('#batch-delete-confirm');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);
    await page.waitForFunction(() => document.querySelectorAll('#library-stage .library-stage-card').length === 1);
    console.log('PASS 5: 批量移除、刷新持久化及项目已引用文献保护通过');

    // 同一弹窗先选一份，再改选 18 份。故意暂停第一批响应，模拟中文录入期间返回。
    await page.click('#library-stage-upload');
    const pdfs = [];
    const printPage = await browser.newPage();
    for (let i = 1; i <= 18; i++) {
      await printPage.setContent('<p>Original generated PDF document number ' + i + ' for library batch regression</p>');
      pdfs.push(Buffer.from(await printPage.pdf()).toString('base64'));
    }
    await printPage.close();
    const chooseFiles = count => page.$eval('#personal-files', (input, sources) => {
      const transfer = new DataTransfer();
      sources.forEach((base64, index) => {
        const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
        transfer.items.add(new File([bytes], '分册研究' + (index + 1) + '.pdf', { type: 'application/pdf' }));
      });
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, pdfs.slice(0, count));
    await chooseFiles(1);
    await page.waitForFunction(() => document.querySelector('#personal-scan-status').textContent.includes('AI 初步扫描完成'));
    aiMode = 'delay-first';
    const beforeScan = aiCallCount;
    await chooseFiles(18);
    await page.waitForFunction(() => document.querySelectorAll('[data-batch-row]').length === 18);
    assert.equal(await page.$eval('#personal-intake-mode', node => node.value), 'batch', '改选多文件后应默认逐条收录');
    const firstTitle = '[data-batch-idx="0"][data-batch-field="title"]';
    await page.$eval(firstTitle, input => {
      input.focus();
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      input.value = '我手工核对的第一册';
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
      input.setSelectionRange(1, 3);
    });
    const firstHandle = await page.$(firstTitle);
    for (let i = 0; !resumeScan && i < 250; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(typeof resumeScan, 'function', '第一批扫描请求应在 5 秒内发出');
    resumeScan();
    await page.waitForFunction(() => document.querySelector('#personal-scan-status').textContent.includes('AI 初步扫描完成'));
    assert.equal(aiCallCount - beforeScan, 3);
    assert.deepEqual(await firstHandle.evaluate(input => {
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      return [input.isConnected, input === document.activeElement, input.value, input.selectionStart, input.selectionEnd];
    }), [true, true, '我手工核对的第一册', 1, 3]);
    await page.click('[data-batch-check="17"]');
    aiMode = 'ok';
    await page.click('#personal-rescan-btn');
    await page.waitForFunction(() => document.querySelector('#personal-scan-status').textContent.includes('AI 初步扫描完成'));
    assert.equal(await page.$eval(firstTitle, input => input.value), '我手工核对的第一册');
    assert.equal(await page.$eval('[data-batch-check="17"]', input => input.checked), false);
    await page.click('[data-batch-check="17"]');
    // 第二份附件写入失败，且服务端不可用。第一份应回滚，当前录入结果可原样重试。
    await page.evaluate(() => {
      const open = indexedDB.open.bind(indexedDB);
      let writes = 0;
      indexedDB.open = (...args) => {
        if (args[0] === 'zhixu-local-files' && ++writes === 2) {
          indexedDB.open = open;
          throw new DOMException('本地空间不足', 'QuotaExceededError');
        }
        return open(...args);
      };
    });
    await page.click('#personal-submit-btn');
    await page.waitForFunction(() => !document.querySelector('#dialog').open ||
      document.querySelector('#message').textContent.includes('原始文件保存失败'));
    assert.ok(await page.$eval('#dialog', dialog => dialog.open), '附件丢失时不得提示成功或关闭弹窗');
    assert.equal(await page.evaluate(() => window.workbenchChatState().library.some(record =>
      record.attachments?.[0]?.name.startsWith('分册研究'))), false);
    assert.equal(await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('zhixu-local-files');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const read = open.result.transaction('files').objectStore('files').getAll();
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result.some(file => file.kind==='sync' ? !!file.blob : file.name.startsWith('分册研究')));
        open.result.close();
      };
    })), false, '不应遗留部分批次的孤立附件');
    await page.click('#personal-submit-btn');
    await page.waitForFunction(() => !document.querySelector('#dialog').open);
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.workbenchChatState().library.filter(record =>
      record.attachments?.[0]?.name.startsWith('分册研究')).length === 18);
    const saved = await page.evaluate(async () => {
      const records = window.workbenchChatState().library.filter(record => record.attachments?.[0]?.name.startsWith('分册研究'));
      return Promise.all(records.map(async record => {
        const [attachment] = record.attachments;
        const file = await window.ZhixuStore.FileStore.get(attachment.id);
        const bytes = new Uint8Array(await file.blob.arrayBuffer());
        return [record.title, attachment.name, btoa(String.fromCharCode(...bytes))];
      }));
    });
    for (let i = 1; i <= 18; i++) {
      const row = saved.find(row => row[1] === '分册研究' + i + '.pdf');
      assert.equal(row?.[0], i === 1 ? '我手工核对的第一册' : '研究资料第' + i + '册');
      assert.ok(row[2] === pdfs[i - 1], '重载后第 ' + i + ' 份 PDF 原件应逐字节一致');
    }
    console.log('PASS 6: 改选 18 份、分批扫描焦点与手填保护、重扫保留勾选、附件写入失败回滚重试、刷新逐条校验题名和附件内容');

    assert.deepEqual(pageErrors, [], `不允许出现 pageerror: ${pageErrors.join('; ')}`);
    console.log('ALL LIBRARY BATCH + OUTLINE TESTS PASSED WITH 0 PAGE ERRORS!');
  } finally {
    resumeScan?.();
    if (browser) await browser.close();
    server.close();
  }
})();
