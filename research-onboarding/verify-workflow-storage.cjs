const { launch } = require('puppeteer-core');
const assert = require('node:assert/strict');
const base = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

async function main() {
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/workflow-canvas.html', { waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      const active = { id: 'hot-a', title: '当前稿', html: '<h2>当前章节</h2><p>当前正文</p>', records: [] };
      const cold = { id: 'cold-b', title: '冷库稿', html: '<h2>方法</h2><p>冷库存档</p><h2>结果</h2><p>原结果</p>', records: [] };
      const library = Array.from({ length: 140 }, (_, index) => ({ id: 'paper-' + index, title: '馆藏文献 ' + index, abstract: '冷库摘要'.repeat(500), sourceType: 'catalog' }));
      await window.ZhixuStore.WorkspaceStore.replaceAll({ projects: [active, cold], library });
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        _storageVersion: 2, completed: true, current: active.id, library: [], _idbLibrary: true,
        projects: [active, { id: cold.id, title: cold.title, _idbBody: true, _idbRecords: true }], snapshots: {},
      }));
    });
    const standalone = await page.evaluate(async () => {
      const space = await window.workbenchWorkflowWorkspace.read('cold-b');
      return { html: space.projects.find(project => project.id === 'cold-b').html, count: space.library.length };
    });
    assert.match(standalone.html, /冷库存档/);
    assert.equal(standalone.count, 140);
    await page.goto(base, { waitUntil: 'networkidle0' });
    await page.click('.topbar-workflow');
    const handle = await page.waitForSelector('#chat-workflow-frame', { visible: true });
    const frame = await handle.contentFrame();
    await frame.waitForFunction(() => Boolean(window.workbenchWorkflowWorkspace));
    await frame.evaluate(() => { window.__phase1FrameIdentity = true; });
    assert.equal(await frame.$('#embedded-exit'), null);
    assert.equal(await frame.$('#path-view'), null);
    await frame.waitForSelector('.wordmark', { visible: true });
    await frame.click('.wordmark');
    await page.waitForFunction(() => document.querySelector('#chat-workflow-frame').hidden);
    await page.click('#nav-workflow');
    await page.waitForSelector('#chat-workflow-frame', { visible: true });
    assert.equal(await frame.evaluate(() => window.__phase1FrameIdentity), true);
    const saved = await frame.evaluate(async () => {
      const api = window.workbenchWorkflowWorkspace;
      const space = await api.read('cold-b');
      const project = space.projects.find(item => item.id === 'cold-b');
      const before = project.html;
      const result = { markdown: '工作流写入 [资料1]。', records: [{ id: 'paper-139', title: '馆藏文献 139' }] };
      const options = { id: project.id, section: '0', expectedHtml: before, marker: 'workflow-section-test' };
      const changed = await api.write(result, options);
      const retried = await api.write(result, options);
      return { before, html: changed.html, retried: retried.html, abstract: changed.records[0].abstract };
    });
    assert.match(saved.html, /冷库存档[\s\S]*工作流写入[\s\S]*<h2>结果/);
    assert.equal(saved.html, saved.retried);
    assert.ok(saved.abstract.length > 1000);
    await page.waitForFunction(async () => {
      const snapshot = window.workbenchChatState().snapshots['cold-b']?.[0];
      const cold = snapshot && await window.ZhixuStore.SnapshotStore.get(snapshot.coldId);
      return Boolean(cold?.html);
    });
    const persisted = await page.evaluate(async () => {
      const workspace = window.workbenchChatState();
      const project = await window.ZhixuStore.WorkspaceStore.get('projects', 'cold-b');
      const snapshot = workspace.snapshots['cold-b'][0];
      return {
        current: workspace.current, memory: workspace.projects.find(item => item.id === 'cold-b').html,
        editor: document.getElementById('editor').innerHTML, cold: project.html,
        snapshot: (await window.ZhixuStore.SnapshotStore.get(snapshot.coldId)).html,
        snapshotCount: workspace.snapshots['cold-b'].length, libraryCount: workspace.library.length,
      };
    });
    assert.equal(persisted.current, 'cold-b');
    assert.equal(persisted.memory, saved.html);
    assert.match(persisted.editor, /工作流写入/);
    assert.equal(persisted.cold, saved.html);
    assert.equal(persisted.snapshot, saved.before);
    assert.equal(persisted.snapshotCount, 1);
    assert.equal(persisted.libraryCount, 140);
    assert.ok(await page.evaluate(()=>window.workbenchUndoAI()));
    assert.equal(await page.evaluate(async()=>(await window.ZhixuStore.WorkspaceStore.get('projects','cold-b')).html),saved.before);
    assert.deepEqual(errors, []);
    console.log('PASS 冷库水合、双入口、按章节写回和快照一致性，0 page errors');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
