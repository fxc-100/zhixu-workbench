const assert = require('node:assert/strict');
const fs = require('node:fs');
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
  // 1. Check file size gates for app.js & styles.css + split artifacts
  const appSize = fs.statSync(path.join(appRoot, 'app.js')).size;
  const stylesSize = fs.statSync(path.join(appRoot, 'styles.css')).size;
  assert.ok(appSize < 160 * 1024, `app.js 必须 < 160 KB，当前: ${(appSize / 1024).toFixed(1)} KB`);
  assert.ok(stylesSize < 145 * 1024, `styles.css 必须 < 145 KB，当前: ${(stylesSize / 1024).toFixed(1)} KB`);
  for (const rel of [
    'modules/outline-references.js',
    'modules/export-snapshots.js',
    'modules/catalog-search.js',
    'styles/settings-center.css',
    'styles/studio-reading.css',
    'styles/library-stage.css',
  ]) {
    assert.ok(fs.existsSync(path.join(appRoot, rel)), `缺少拆分文件: ${rel}`);
  }
  console.log(`PASS 1: 体积门禁通过 (app.js=${(appSize / 1024).toFixed(1)} KB, styles.css=${(stylesSize / 1024).toFixed(1)} KB)`);

  const server = http.createServer(async (req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const sendJson = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (route === '/api/wf/status') return sendJson(200, { ok: true, configured: false, mode: 'demo' });
    if (route === '/api/ai/status') return sendJson(200, { configured: false, localAiSettings: true });
    if (route === '/api/ai/providers') return sendJson(200, { ok: true, activeId: 'default', defaultConfigured: false, items: [] });
    if (route === '/api/ai/memory') return sendJson(200, { ok: true, enabled: true, profile: {}, items: [], activeCount: 0 });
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
    page.on('pageerror', err => pageErrors.push(err.message));

    const seed = {
      completed: true,
      profile: { role: '硕士研究生', stage: '初稿写作' },
      preferences: { paper: 'white', fontSize: '19' },
      current: 'p-split',
      projects: [{
        id: 'p-split',
        title: '模块拆分验证文稿',
        style: 'GB/T 7714',
        layout: 'generic',
        html: '<h2>第一章 引言</h2><p>引言分析内容<span data-cite="rec1" data-verify="checked" data-evidence-quote="研究证据" data-evidence-location="第 2 页" contenteditable="false" tabindex="0" role="button">[1]</span>。</p><h2>第二章 方法</h2><p>实验方法说明。</p>',
        records: [{ id: 'rec1', title: '模块化架构实证研究', author: '陈明', year: '2025', source: '软件学报', type: 'J' }],
      }],
      library: [{ id: 'rec1', title: '模块化架构实证研究', author: '陈明', year: '2025', source: '软件学报', type: 'J', sourceType: 'catalog', categories: ['uncategorized'] }],
      categories: [{ id: 'uncategorized', name: '未分类' }],
      snapshots: {},
      trash: [],
    };

    await page.evaluateOnNewDocument(s => {
      if (window.top !== window) return;
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify(s));
    }, seed);
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.waitForSelector('#editor h2');

    // 2. Verify all 8 workbench module factories + legacy global contracts + 3 split CSS sheets
    const checks = await page.evaluate(() => {
      const factories = [
        'createStorageEngine',
        'createBackupSync',
        'createLibraryStage',
        'createStudioShell',
        'createIntegrationsDialogs',
        'createOutlineReferences',
        'createExportSnapshots',
        'createCatalogSearch',
      ].map(name => ({ name, ok: typeof window.ZhixuModules?.[name] === 'function' }));
      const globals = [
        'ZhixuStorageEngine',
        'ZhixuAutoBackup',
        'workbenchTemplates',
        'workbenchTemplateHtml',
        'workbenchOpenTemplateLibrary',
        'workbenchActiveProject',
        'workbenchChatState',
        'workbenchChatStorage',
        'workbenchWritingPlanEvidence',
        'workbenchSelectWritingEvidence',
        'workbenchWritingEvidence',
        'workbenchCanFillOutline',
        'workbenchSaveGeneratedDraft',
        'workbenchChatReferences',
        'workbenchIsLiteratureFollowup',
        'workbenchSplitWritingDraft',
      ].map(name => ({ name, ok: window[name] != null }));
      const sheets = [...document.styleSheets].map(s => {
        try { return { href: s.href || '', rules: s.cssRules?.length || 0 }; }
        catch { return { href: s.href || '', rules: -1 }; }
      });
      return { factories, globals, sheets };
    });

    for (const f of checks.factories) assert.ok(f.ok, `缺少模块工厂: ${f.name}`);
    for (const g of checks.globals) assert.ok(g.ok, `缺少全局契约: ${g.name}`);
    for (const cssFile of ['settings-center.css', 'studio-reading.css', 'library-stage.css']) {
      const sheet = checks.sheets.find(s => s.href.endsWith('/' + cssFile));
      assert.ok(sheet && sheet.rules > 5, `CSS 模块未成功加载或规则异常: ${cssFile}`);
    }
    console.log('PASS 2: 8 个模块化域工厂、16 项全局契约及 3 个样式表全部就位');

    // 3. Verify 3 paper themes (white -> warm -> dark -> white) via #topbar-theme
    const readThemeStyles = () => page.evaluate(() => {
      const manuscript = document.querySelector('#manuscript-content');
      const editor = document.querySelector('#editor');
      const mStyle = getComputedStyle(manuscript);
      const eStyle = getComputedStyle(editor);
      return {
        paper: editor.dataset.paper || '',
        activeAttr: document.querySelector('#topbar-theme')?.dataset.paperActive || '',
        manuscriptBg: mStyle.backgroundColor,
        editorColor: eStyle.color,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });

    const tWhite = await readThemeStyles();
    assert.equal(tWhite.paper, 'white');
    assert.equal(tWhite.activeAttr, 'white');

    await page.click('#topbar-theme');
    const tWarm = await readThemeStyles();
    assert.equal(tWarm.paper, 'warm');
    assert.equal(tWarm.activeAttr, 'warm');
    assert.notEqual(tWarm.manuscriptBg, tWhite.manuscriptBg, '暖纸背景应与白纸区分');

    await page.click('#topbar-theme');
    const tDark = await readThemeStyles();
    assert.equal(tDark.paper, 'dark');
    assert.equal(tDark.activeAttr, 'dark');
    assert.notEqual(tDark.manuscriptBg, tWarm.manuscriptBg, '暗黑背景应与暖纸区分');
    assert.notEqual(tDark.editorColor, tWhite.editorColor, '暗黑文字颜色应自动适配亮字');

    // Check split/settings/library stage under dark theme + narrow viewport
    await page.click('#nav-settings');
    await page.waitForSelector('[data-settings="settings-assistant"]', { visible: true });
    await page.click('[data-settings="settings-assistant"]');
    assert.ok(await page.$eval('#dialog', el => el.scrollWidth <= el.clientWidth), '设置中心模型页不应横向溢出');
    await page.keyboard.press('Escape');

    await page.click('#studio-layout-switch [data-studio-mode="library"]');
    await page.waitForSelector('#library-stage:not([hidden])', { visible: true });
    await page.click('#topbar-theme'); // dark -> white
    const tBackWhite = await readThemeStyles();
    assert.equal(tBackWhite.paper, 'white');
    await page.click('#studio-layout-switch [data-studio-mode="editor"]');
    console.log('PASS 3: 白纸 / 护眼暖纸 / 深色夜读三主题切换及拆分 CSS 模块渲染正常');

    // 4. Smoke-check extracted domains: outline jump, citation popover, snapshot history, catalog search
    await page.click('#outline [data-outline-index="1"]');
    assert.match(await page.$eval('#references', el => el.textContent), /模块化架构实证研究/);
    await page.$eval('#editor [data-cite="rec1"]', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.click('#editor [data-cite="rec1"]');
    await page.waitForSelector('.chat-reference-preview:popover-open', { visible: true });
    await page.keyboard.press('Escape');

    await page.click('.document-menu summary');
    await page.click('#menu-snapshot');
    await page.click('#topbar-history');
    await page.waitForSelector('.history-item', { visible: true });
    await page.keyboard.press('Escape');

    await page.click('#nav-search');
    await page.waitForSelector('#find-query', { visible: true });
    await page.type('#find-query', '人工智能');
    await page.waitForFunction(() => document.querySelectorAll('#find-results .catalog-item').length >= 1);
    assert.deepEqual(pageErrors, [], `不允许出现 pageerror: ${pageErrors.join('; ')}`);
    console.log('PASS 4: 大纲跳转、引文弹窗、版本历史、本地检索全部功能正常 (0 pageErrors)');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
