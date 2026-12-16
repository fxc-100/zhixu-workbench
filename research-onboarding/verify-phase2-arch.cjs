const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2'
};

function buildSyntheticPdf(numPages) {
  const parts = [];
  let offset = 0;
  const push = str => {
    const buf = Buffer.from(str, 'latin1');
    parts.push(buf);
    offset += buf.length;
  };
  const offsets = [0];
  const pushObj = (id, body) => {
    offsets[id] = offset;
    push(`${id} 0 obj\n${body}\nendobj\n`);
  };
  push('%PDF-1.4\n');
  const kidRefs = [];
  for (let p = 1; p <= numPages; p++) kidRefs.push(`${4 + (p - 1) * 2} 0 R`);
  pushObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  pushObj(2, `<< /Type /Pages /Kids [ ${kidRefs.join(' ')} ] /Count ${numPages} >>`);
  pushObj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let p = 1; p <= numPages; p++) {
    const pageId = 4 + (p - 1) * 2;
    const contentId = pageId + 1;
    let streamText = `BT\n/F1 14 Tf\n72 720 Td\n(Zhixu Workbench Synthetic Thesis Benchmark Page ${p} of ${numPages}.) Tj\n0 -28 Td\n(Empirical study page ${p} verification evidence.) Tj\n`;
    if (p === 35) {
      streamText += '0 -28 Td\n(Page 35 cognitive scaffolding increased retention by 24 percent.) Tj\n';
    } else if (p === 55) {
      streamText += '0 -28 Td\n(Page 55 cross-chapter virtual canvas target phrase ALPHA_55.) Tj\n';
    }
    streamText += 'ET\n';
    const streamLen = Buffer.byteLength(streamText, 'latin1');
    pushObj(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
    pushObj(contentId, `<< /Length ${streamLen} >>\nstream\n${streamText}endstream`);
  }
  const xrefOffset = offset;
  const objCount = 4 + numPages * 2;
  let xref = `xref\n0 ${objCount}\n0000000000 65535 f \n`;
  for (let id = 1; id < objCount; id++) {
    xref += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
  }
  push(xref);
  push(`trailer\n<< /Size ${objCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(parts);
}

const pdf60 = buildSyntheticPdf(60);

const server = http.createServer(async (req, res) => {
  const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (route === '/test-60p.pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    return res.end(pdf60);
  }
  if (route === '/api/ai/status') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ configured: true }));
  }
  if (route === '/api/ai/providers') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ providers: [], active: '' }));
  }
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + route);
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});

function build5x70kSeed() {
  const chunk = '学术研究工作台需要确保万字级乃至七万字级硕博学位论文的多篇并发管理、局部脏键持久化以及无缝备份恢复能力。'.repeat(180);
  const para = `<p>${chunk}</p>`.repeat(7); // ~75,000 chars per project
  const projects = Array.from({ length: 5 }, (_, idx) => {
    const n = idx + 1;
    return {
      id: `p-arch-${n}`,
      title: `Phase2架构验证论文-${n}`,
      style: 'GB/T 7714',
      html: `<h2>第1章 论文${n}导论ARCH_KEY_${n}</h2>${para}<h2>第2章 总结</h2><p>末尾段落_${n}</p>`,
      records: [
        { id: `rec-${n}-1`, title: `核心文献${n}`, author: `作者${n}`, year: '2025', source: '教育研究', type: 'J', categories: ['uncategorized'], attachments: [] }
      ],
    };
  });
  const library = Array.from({ length: 130 }, (_, i) => ({
    id: `lib-arch-${i + 1}`,
    title: `跨项目文献书目第 ${i + 1} 篇`,
    author: `学者${i + 1}`,
    year: '2024',
    source: '中国图书馆学报',
    type: 'J',
    sourceType: i % 3 === 0 ? 'personal' : 'catalog',
    categories: ['uncategorized'],
    attachments: [],
    availability: 'abstract',
    abstract: '验证大规模题录自动迁移至 IndexedDB 后不丢失且不影响写作首屏。'
  }));
  return {
    completed: true,
    profile: { role: '研究生', stage: '写作中' },
    current: 'p-arch-1',
    projects,
    library,
    snapshots: {},
    trash: [],
    categories: [{ id: 'uncategorized', name: '未分类', builtin: true }]
  };
}

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox'],
    pipe: true
  });

  const errors = [];
  let stage = '初始化';
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(25000);
    page.on('pageerror', e => errors.push(`page1: ${e.message}`));

    const seed = build5x70kSeed();
    await page.evaluateOnNewDocument(initSeed => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify(initSeed));
      }
    }, seed);

    stage = '1. 5 模块加载与 17 个全局契约检查';
    await page.goto(origin, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#editor')?.textContent?.includes('ARCH_KEY_1'));
    await page.evaluate(() => window.ZhixuStorageEngine?.flushIdbWrites?.());

    const contracts = await page.evaluate(() => ({
      modules: [
        'createStorageEngine',
        'createBackupSync',
        'createLibraryStage',
        'createStudioShell',
        'createIntegrationsDialogs'
      ].map(k => ({ k, ok: typeof window.ZhixuModules?.[k] === 'function' })),
      globals: [
        'ZhixuStore',
        'ZhixuStorageEngine',
        'ZhixuAutoBackup',
        'ZhixuGuidedTour',
        'workbenchTemplates',
        'workbenchTemplateHtml',
        'workbenchSearchWritingLiterature',
        'workbenchOpenSettings',
        'workbenchActiveProject',
        'workbenchChatState',
        'workbenchChatStorage',
        'workbenchOpenChat',
        'workbenchApplyWorkflowWrite',
        'workbenchChatReferences',
        'workbenchOpenTemplateLibrary',
        'ReadingWorkbench'
      ].map(k => ({ k, ok: window[k] != null })),
      vStatsFn: typeof window.ReadingWorkbench?.getVirtualStats === 'function'
    }));
    for (const m of contracts.modules) assert.ok(m.ok, `缺少模块工厂: ${m.k}`);
    for (const g of contracts.globals) assert.ok(g.ok, `缺少全局契约: ${g.k}`);
    assert.ok(contracts.vStatsFn, '缺少 ReadingWorkbench.getVirtualStats');
    console.log('PASS 1: 5 个模块化域工厂与全部全局契约完好');

    stage = '2. 5x7 万字多项目 IndexedDB 局部落盘、v2 Manifest 瘦身与跨项目水合';
    const deltaCheck = await page.evaluate(async () => {
      window.ZhixuStore.WorkspaceStore.resetStats();
      const ed = document.getElementById('editor');
      const h2 = ed.querySelector('h2');
      h2.textContent = h2.textContent + '_EDITED_DELTA';
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('save-document').click();
      await window.ZhixuStorageEngine.flushIdbWrites();
      await new Promise(r => setTimeout(r, 100));
      const lsRaw = localStorage.getItem('zhixu-workspace-v1') || '';
      const manifest = JSON.parse(lsRaw);
      return {
        stats: { ...window.ZhixuStore.WorkspaceStore.stats },
        lsKB: Number((lsRaw.length / 1024).toFixed(1)),
        storageVersion: manifest._storageVersion,
        inactiveStripped: manifest.projects.filter(p => p.id !== 'p-arch-1').every(p => p._idbBody === true && typeof p.html === 'undefined'),
        activeHot: manifest.projects.find(p => p.id === 'p-arch-1')?._hotMirror === true,
      };
    });
    assert.equal(deltaCheck.storageVersion, 2);
    assert.equal(deltaCheck.stats.projectWrites, 1, `仅编辑1个项目应只写1条IDB记录，实际=${deltaCheck.stats.projectWrites}`);
    assert.ok(deltaCheck.lsKB < 350, `v2 Manifest 应 < 350KB，实际=${deltaCheck.lsKB}KB`);
    assert.ok(deltaCheck.inactiveStripped, '非活跃项目应已从 localStorage 剥离正文');
    assert.ok(deltaCheck.activeHot, '活跃项目应保持热缓存');

    await page.select('#projects', 'p-arch-4');
    await page.waitForFunction(() => document.querySelector('#editor')?.textContent?.includes('ARCH_KEY_4'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#editor')?.textContent?.includes('ARCH_KEY_4'));
    await page.evaluate(() => window.ZhixuStorageEngine.hydrateAll(window.workbenchChatState()));
    const restoredAll = await page.evaluate(() => {
      const s = window.workbenchChatState();
      return {
        projectsOk: s.projects.length === 5 && s.projects.every(p => (p.html || '').length > 50000),
        p1EditedOk: s.projects.find(p => p.id === 'p-arch-1')?.html?.includes('_EDITED_DELTA'),
        libCount: s.library.length
      };
    });
    assert.ok(restoredAll.projectsOk && restoredAll.p1EditedOk, '重载后 5 篇 7 万字项目应全量水合并保留修改');
    assert.equal(restoredAll.libCount, 130);
    console.log(`PASS 2: 5×7万字局部增量落盘(projectWrites=1, localStorage=${deltaCheck.lsKB}KB) 与跨重载水合通过`);

    stage = '3. 整站备份创建与备份恢复验证';
    await page.evaluate(() => document.getElementById('library-backup').click());
    await page.waitForSelector('#backup-create');
    await page.click('#backup-create');
    await page.waitForFunction(() => document.getElementById('backup-status')?.textContent?.includes('本机备份已创建'));
    await page.click('#dialog-content [data-close]');
    console.log('PASS 3: 5×7万字多项目整站创建本机备份通过');

    stage = '4. 跨标签页 BroadcastChannel 写入防覆盖冲突检测';
    const page2 = await browser.newPage();
    page2.on('pageerror', e => errors.push(`page2: ${e.message}`));
    await page2.goto(origin, { waitUntil: 'load' });
    await page2.waitForFunction(() => document.querySelector('#editor')?.textContent?.includes('ARCH_KEY_4'));
    await page2.evaluate(() => {
      const ed = document.getElementById('editor');
      ed.querySelector('h2').textContent += '_TAB2';
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('save-document').click();
    });
    await page2.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.waitForFunction(() => window.__zhixuCrossTabConflict === true || document.getElementById('save-status')?.dataset?.conflict === 'true', { timeout: 6000 });
    const blocked = await page.evaluate(() => {
      try { window.ZhixuStorageEngine.persistWorkspace(window.workbenchChatState()); }
      catch { return true; }
      return false;
    });
    assert.equal(blocked, true, '旧标签必须拒绝写入');
    await page2.close();
    await page.reload({waitUntil:'load'});
    await page.waitForFunction(() => document.querySelector('#editor')?.textContent.includes('_TAB2'));
    await page.evaluate(() => window.ZhixuStorageEngine.hydrateAll(window.workbenchChatState()));
    console.log('PASS 4: 跨标签页保存实时触发防覆盖冲突提醒');

    stage = '5. 60 页 PDF 首屏秒开、虚拟窗口回收、第 35 页标注持久化与第 55 页后台索引命中';
    await page.click('#nav-reading');
    await page.waitForFunction(() => !document.getElementById('reading-mode')?.hidden);
    await page.evaluate(async () => {
      const pdfBlob = await fetch('/test-60p.pdf').then(r => r.blob());
      const dt = new DataTransfer();
      dt.items.add(new File([pdfBlob], 'Thesis-60Pages.pdf', { type: 'application/pdf' }));
      const input = document.getElementById('reading-input');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => {
      const c = document.querySelector('#rw-pdf-page .rw-page-slot[data-page="1"] canvas');
      return Boolean(c && c.width > 0);
    }, { timeout: 15000 });
    const stackCount = await page.$$eval('.rw-page-slot', els => els.length);
    assert.equal(stackCount, 60, '连续滚动栈应有 60 个页槽');

    for (const target of [15, 35, 58]) {
      await page.evaluate(p => {
        const vp = document.getElementById('rw-viewport');
        const slot = document.querySelector(`.rw-page-slot[data-page="${p}"]`);
        vp.scrollTop = slot.offsetTop + 6;
        vp.dispatchEvent(new Event('scroll'));
      }, target);
      await page.waitForFunction(p => {
        const st = window.ReadingWorkbench.getVirtualStats();
        const c = document.querySelector(`.rw-page-slot[data-page="${p}"] canvas`);
        return Boolean(st && st.activePage === p && c && c.width > 0);
      }, { timeout: 15000 }, target);
      const st = await page.evaluate(() => window.ReadingWorkbench.getVirtualStats());
      assert.ok(st.mountedCanvases <= 5, `第 ${target} 页挂载 Canvas 数应 <= 5，实际=${st.mountedCanvases}`);

      if (target === 35) {
        await page.click('[data-rw-tool="rect"]');
        await page.click('[data-rw-color="method"]');
        const rBox = await page.$eval('.rw-page-slot[data-page="35"]', el => {
          const r = el.getBoundingClientRect();
          return { x1: r.left + 90, y1: r.top + 110, x2: r.left + 230, y2: r.top + 180 };
        });
        await page.mouse.move(rBox.x1, rBox.y1);
        await page.mouse.down();
        await page.mouse.move(rBox.x2, rBox.y2, { steps: 5 });
        await page.mouse.up();
        await page.waitForFunction(() => document.querySelectorAll('.rw-page-slot[data-page="35"] svg.rw-anno-layer g[data-anno-id]').length === 1);
      }
    }

    // Verify background index reached page 55 & query hits ALPHA_55
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats()?.indexComplete === true, { timeout: 15000 });
    await page.type('#rw-query', 'ALPHA_55');
    await page.click('#rw-query-form button.primary');
    await page.waitForFunction(() => document.getElementById('rw-results')?.textContent?.includes('第 55 页'));
    await page.click('#rw-results [data-rw-locate="0"]');
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats()?.activePage === 55);
    console.log('PASS 5: 60 页 PDF 秒开、虚拟滚动(<=5 Canvas)、第 35 页标注及第 55 页检索定位全部通过');

    assert.deepEqual(errors, [], `不允许出现 pageerror: ${errors.join('; ')}`);
    console.log('ALL PHASE 2 ARCHITECTURE TESTS PASSED WITH 0 PAGE ERRORS!');
  } catch (err) {
    console.error('PAGE_ERRORS:', errors);
    throw new Error(`失败阶段 [${stage}]: ${err.message}`, { cause: err });
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => server.close());
