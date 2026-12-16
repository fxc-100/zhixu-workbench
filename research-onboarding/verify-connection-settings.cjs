const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname;
  if (route === '/api/integrations/zotero' || route === '/api/integrations/translate/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, records: [], total: 0, configured: true }));
  }
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + decodeURIComponent(route));
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const bytes = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    return res.end(bytes);
  } catch { res.writeHead(404).end(); }
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(() => localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
      completed: true, profile: { role: '本科生' }, preferences: { fontSize: '17' }, current: 'p', projects: [
        { id: 'p', title: '开题报告草稿', html: '<p>研究主题和文献</p>', records: [] },
        { id: 'q', title: '文献综述', html: '<p>综述草稿</p>', records: [] },
      ], library: [{ id: 'article', title: '研究方法资料' }], snapshots: { q: [{ ts: 10, html: '<p>综述初稿</p>', chars: 4 }] }, trash: [],
    })));
    await page.reload();
    assert.equal(await page.$eval('#editor', el => getComputedStyle(el).fontSize), '19px');
    assert.equal(await page.$eval('#nav-documents', el => getComputedStyle(el).fontSize), '18px');

    await page.$eval('#editor', el => { el.innerHTML='<p>自我调控学习</p>';el.dispatchEvent(new InputEvent('input',{bubbles:true})); });
    await page.select('#projects', 'q');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')).snapshots.p?.[0]?.html.includes('自我调控学习'));
    await page.select('#projects', 'p');

    await page.click('#nav-settings');
    await page.waitForSelector('#settings-open-zotero');
    assert.doesNotMatch(await page.$eval('#dialog-content', el => el.textContent), /编辑 → 设置 → 高级/);
    assert.equal(await page.$eval('.settings-layout', el => getComputedStyle(el).gridTemplateColumns.split(' ').length), 2);
    if (process.env.WORKBENCH_SETTINGS_SCREENSHOT) await page.screenshot({ path: process.env.WORKBENCH_SETTINGS_SCREENSHOT });
    await page.click('[data-settings="settings-integrations"]');
    await page.waitForFunction(() => document.querySelector('#settings-translation-status').dataset.state === 'configured');
    assert.equal(await page.$eval('#settings-backup', el => el.hidden), true);
    assert.equal(await page.$eval('#integration-deepl-key', el => el.type), 'password');
    await page.click('[data-settings="settings-backup"]');
    await page.click('#settings-open-backup');
    await page.waitForSelector('#backup-create', { visible: true });
    await page.click('#backup-include-chat');
    await page.click('#backup-create');
    await page.waitForSelector('#backup-export', { visible: true });
    await page.keyboard.press('Escape');

    await page.click('#nav-settings');
    await page.click('[data-settings="settings-logs"]');
    await page.select('#settings-log-filter', 'backup');
    assert.match(await page.$eval('#settings-log-list', el => el.innerText), /创建备份/);
    await page.click('[data-settings="settings-general"]');
    await page.select('[data-preference="fontSize"]', '23');
    assert.equal(await page.$eval('#editor', el => getComputedStyle(el).fontSize), '23px');
    await page.click('[data-settings="settings-dictionary"]');
    await page.type('#settings-term-form [name="term"]', '自我调节学习');
    await page.type('#settings-term-form [name="aliases"]', '自我调控学习');
    await page.click('#settings-term-form button');
    await page.click('#settings-check-terms');
    assert.match(await page.$eval('#settings-term-status', el => el.innerText), /自我调控学习 → 自我调节学习/);
    await page.click('[data-settings="settings-general"]');
    await page.click('[data-preference="researchNotes"]');
    await page.keyboard.press('Escape');
    await page.click('#settings-note-tool');
    await page.type('#research-note', '检查研究问题');
    await page.click('#research-note-form button[type="submit"], #research-note-form button.primary');
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects[0].researchNote), '检查研究问题');

    await page.click('#nav-library');
    await page.click('#library-literature-guide');
    assert.match(await page.$eval('#dialog-content', el => el.innerText), /个人文献库读取权限/);
    await page.click('#guide-open-zotero');
    await page.waitForSelector('#integration-zotero-key', { visible: true });
    assert.equal(await page.$eval('#zotero-source', el => el.value), 'cloud');
    await page.keyboard.press('Escape');
    await page.click('#library-literature-guide');
    await page.click('#guide-add-material');
    await page.waitForSelector('#personal-record-form', { visible: true });
    await page.keyboard.press('Escape');

    await page.setViewport({ width: 390, height: 844 });
    await page.click('#mobile-nav');
    await page.click('#sources-back');
    await page.click('#nav-settings');
    assert.equal(await page.$eval('.settings-layout', el => getComputedStyle(el).gridTemplateColumns.split(' ').length), 1);
    await page.click('[data-settings="settings-integrations"]');
    assert(await page.$eval('#dialog', el => el.scrollWidth <= el.clientWidth));
    await page.reload();
    assert.equal(await page.$eval('#editor', el => getComputedStyle(el).fontSize), '23px');
    assert.deepEqual(errors, []);
    console.log('PASS 数据设置、切换项目后的自动版本、备份日志、正文外观、术语检查、研究笔记、图书馆指引及窄屏布局');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
