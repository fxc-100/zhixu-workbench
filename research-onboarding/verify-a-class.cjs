/* A 类补齐功能：真实 Chrome 逐项验证 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const http = require('http');
const path = require('path');

let BASE = process.env.WORKBENCH_TEST_URL || '';
const appRoot = path.resolve(__dirname, '../论文写作工作台-HTML版');
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
function startStaticServer() {
  const srv = http.createServer((req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(appRoot, route === '/' ? 'index.html' : '.' + route);
    if (!file.startsWith(appRoot + path.sep) && file !== appRoot) return res.writeHead(404).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.setHeader('Content-Type', mimeTypes[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` })));
}
const CHROME = require('./test-browser.cjs');
const ROOT = __dirname;
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const log = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); ok ? pass++ : fail++; };

async function setup(browser, roleIdx = 1, stageIdx = 2, topic = 'A类功能验证') {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('pageerror', e => console.log('  PAGEERR:', e.message));
  page.on('dialog', d => d.accept().catch(() => {}));
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); }, roleIdx);
  await page.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); document.getElementById('existing').click(); }, stageIdx);
  await page.type('#topic', topic);
  await page.click('#proceed'); await wait(80);
  await page.click('#proceed'); await wait(200);
  await page.click('#nav-chat'); await wait(60);
  await page.evaluate(() => document.getElementById('show-library').click()); await wait(80);
  return page;
}

(async () => {
  const hosted = BASE ? { srv: null, url: BASE } : await startStaticServer();
  BASE = hosted.url;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try {
    // ---------- 场景 1：示例库本地检索与去重 ----------
    console.log('\n=== 1. 示例库检索与去重 ===');
    let page = await setup(browser);
    await page.click('#nav-search'); await wait(120);
    await page.type('#find-query', '人工智能'); await wait(150);
    const cnt = await page.$eval('#find-count', e => e.textContent);
    const cards = await page.$$eval('#find-results .catalog-item', e => e.length);
    log('检索命中示例题录', cards > 0, cnt + '，卡片 ' + cards);
    await page.click('#find-results [data-sample-save]'); await wait(150);
    let recCount = await page.$eval('#library-count', e => +e.textContent);
    log('存入项目', recCount === 1, '题录数 ' + recCount);
    await page.click('#find-results [data-sample-save]'); await wait(150);
    recCount = await page.$eval('#library-count', e => +e.textContent);
    log('重复存入被拒绝', recCount === 1, '题录数仍为 ' + recCount);
    // 类型 + 年份筛选
    await page.select('#find-type', 'D'); await wait(120);
    const dCards = await page.$$eval('#find-results .catalog-item', e => e.length);
    log('类型筛选生效', dCards > 0 && dCards < cards, '学位论文示例 ' + dCards + ' 条');
    await page.click('#catalog-tab'); await wait(120);
    const catCards = await page.$$eval('#record-list .catalog-item', e => e.length);
    log('右侧文献检索接通', catCards > 0, '命中 ' + catCards + ' 条');
    await page.type('#catalog-query', '学位论文'); await wait(120);
    const catFiltered = await page.$$eval('#record-list .catalog-item', e => e.length);
    log('右侧检索筛选', catFiltered > 0 && catFiltered < catCards, catFiltered + ' 条');
    await page.close();

    // ---------- 场景 2：题录编辑与全文状态 ----------
    console.log('\n=== 2. 题录编辑与全文状态 ===');
    page = await setup(browser);
    await page.click('#add-record'); await page.waitForSelector('#record-form', { visible: true });
    await page.type('#record-form [name=title]', '原始题名');
    await page.evaluate(() => document.getElementById('record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await wait(120);
    await page.click('[data-edit]'); await page.waitForSelector('#edit-record-form');
    await page.$eval('#edit-record-form [name=title]', e => e.value = '');
    await page.type('#edit-record-form [name=title]', '修改后的题名');
    await page.select('#edit-record-form [name=availability]', 'fulltext');
    await page.evaluate(() => document.getElementById('edit-record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await wait(120);
    const edited = await page.$eval('#record-list', e => e.textContent);
    log('题名编辑生效', edited.includes('修改后的题名'));
    log('全文状态写入', edited.includes('全文状态待确认'));
    await page.click('[data-detail]'); await wait(80);
    await page.click('#cycle-avail'); await wait(100);
    const afterCycle = await page.$eval('#record-list', e => e.textContent);
    log('状态循环切换', afterCycle.includes('仅题录'), 'fulltext → citation');
    await page.close();

    // ---------- 场景 3：题录文件导入（BibTeX / CSV） ----------
    console.log('\n=== 3. 题录文件导入 ===');
    page = await setup(browser);
    await page.click('#add-record'); await page.waitForSelector('#record-form', { visible: true });
    await page.click('#open-import'); await page.waitForSelector('#import-file');
    const bib = '@article{zhang2025, title={生成式人工智能辅助写作研究}, author={张三 and 李四}, year={2025}, journal={现代教育技术}, doi={10.1234/test.2025}}';
    await page.$eval('#import-text', (e, v) => { e.value = v; }, bib);
    await page.click('#import-preview-btn'); await wait(120);
    const previewCount = await page.$$eval('#import-result label', e => e.length);
    log('BibTeX 解析预览', previewCount === 1, '解析出 ' + previewCount + ' 条');
    await page.click('#import-confirm'); await wait(120);
    log('BibTeX 导入落库', (await page.$eval('#library-count', e => +e.textContent)) === 1);
    // CSV 导入
    await page.click('#add-record'); await page.waitForSelector('#record-form', { visible: true });
    await page.click('#open-import'); await page.waitForSelector('#import-text');
    await page.$eval('#import-text', e => { e.value = 'title,author,year,source\nCSV题名测试,王五,2024,高等教育研究'; });
    await page.click('#import-preview-btn'); await wait(120);
    await page.click('#import-confirm'); await wait(120);
    log('CSV 导入落库', (await page.$eval('#library-count', e => +e.textContent)) === 2);
    await page.click('#add-record'); await page.waitForSelector('#record-form', { visible: true });
    await page.click('#open-import'); await page.waitForSelector('#import-text');
    await page.$eval('#import-text', e => { e.value = 'TY  - JOUR\nTI  - RIS题名测试\nAU  - 赵六\nPY  - 2025\nJO  - 情报杂志\nER  - '; });
    await page.click('#import-preview-btn'); await wait(120);
    await page.click('#import-confirm'); await wait(120);
    log('RIS 导入落库', (await page.$eval('#library-count', e => +e.textContent)) === 3);
    await page.close();

    // ---------- 场景 4：查重合并 ----------
    console.log('\n=== 4. 重复题录检查与合并 ===');
    page = await setup(browser);
    await page.evaluate(() => {
      const key = 'zhixu-workspace-v1', s = JSON.parse(localStorage.getItem(key));
      const p = s.projects.find(x => x.id === s.current);
      p.records.push({ id: 'dup1', title: '重复题名测试', type: 'J', author: '甲', year: '2024', source: '来源甲', availability: 'citation' });
      p.records.push({ id: 'dup2', title: '重复题名测试', type: 'J', author: '乙', year: '2025', source: '来源乙', availability: 'citation' });
      localStorage.setItem(key, JSON.stringify(s));
    });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.click('#nav-chat'); await wait(60);
    await page.evaluate(() => document.getElementById('show-library').click()); await wait(80);
    await page.click('#add-record'); await page.waitForSelector('#record-form', { visible: true });
    await page.click('#check-dups'); await wait(120);
    const dupDialog = await page.$eval('#dialog-content', e => e.textContent);
    log('识别重复组', dupDialog.includes('发现 1 组重复'));
    await page.click('#merge-dups'); await wait(120);
    log('合并后题录数', (await page.$eval('#library-count', e => +e.textContent)) === 1);
    await page.close();

    // ---------- 场景 5：Word .docx 正文导入 ----------
    console.log('\n=== 5. Word 正文导入 ===');
    page = await setup(browser);
    const docxPath = path.join(ROOT, 'verify-downloads', '长文档学校规范合规测试.docx');
    const [chooser] = await Promise.all([
      page.waitForFileChooser(),
      page.evaluate(() => document.getElementById('menu-import-docx').click()),
    ]);
    await chooser.accept([docxPath]);
    await wait(400);
    const imported = await page.$eval('#editor', e => e.innerText);
    log('Word 正文导入', imported.includes('生成式人工智能') && imported.length > 1000, '导入 ' + imported.length + ' 字');
    const hasHeading = await page.$$eval('#editor h2', e => e.length);
    log('标题层级保留', hasHeading > 0, hasHeading + ' 个一级标题');
    await page.close();

    // ---------- 场景 5b：新建向导中的 Word 导入 ----------
    console.log('\n=== 5b. 新建向导中的 Word 导入 ===');
    page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle0' });
    await page.evaluate(() => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[1].checked = true; document.getElementById('next').click(); });
    await page.evaluate(() => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[2].checked = true; document.getElementById('next').click(); document.getElementById('existing').click(); });
    const [chooser2] = await Promise.all([
      page.waitForFileChooser(),
      page.evaluate(() => document.getElementById('import-docx').click()),
    ]);
    await chooser2.accept([docxPath]);
    await wait(400);
    log('向导内导入按钮可用', (await page.$eval('#setup-screen', e => e.textContent)).includes('已导入，可继续填写主题'));
    await page.type('#topic', '向导导入测试');
    await page.click('#proceed'); await wait(80);
    await page.click('#proceed'); await wait(200);
    log('导入正文进入新项目', (await page.$eval('#editor', e => e.innerText)).includes('生成式人工智能'));
    await page.close();

    // ---------- 场景 6：版本快照与恢复 ----------
    console.log('\n=== 6. 版本快照与恢复 ===');
    page = await setup(browser);
    await page.$eval('#editor', e => { e.innerHTML = '<p>版本一内容</p>'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await wait(80);
    await page.evaluate(() => document.getElementById('menu-snapshot').click()); await wait(100);
    await page.$eval('#editor', e => { e.innerHTML = '<p>版本二内容</p>'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await wait(80);
    await page.evaluate(() => document.getElementById('menu-history').click()); await wait(120);
    const historyItems = await page.$$eval('.history-item', e => e.length);
    log('版本历史生成', historyItems >= 1, historyItems + ' 个快照');
    await page.click('[data-history-restore]'); await wait(150);
    const restored = await page.$eval('#editor', e => e.innerText);
    log('版本恢复生效', restored.includes('版本一内容'), restored.slice(0, 20));
    await page.close();

    // ---------- 场景 7：项目删除与回收站 ----------
    console.log('\n=== 7. 项目删除与回收站 ===');
    page = await setup(browser);
    await page.click('#new-project'); await wait(120);
    await page.$eval('#editor', e => { e.innerHTML = '<p>第二个项目正文</p>'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await wait(350);
    const before = await page.$$eval('#projects option', e => e.length);
    await page.evaluate(() => document.getElementById('menu-delete-project').click()); await wait(150);
    const afterDelete = await page.$$eval('#projects option', e => e.length);
    log('项目移入回收站', afterDelete === before - 1, before + ' → ' + afterDelete);
    const trashBadge = await page.$eval('#trash-count', e => e.textContent);
    log('回收站计数更新', trashBadge.includes('1'), trashBadge);
    await page.click('#open-trash'); await wait(100);
    await page.click('[data-trash-restore]'); await wait(150);
    log('项目恢复', (await page.$$eval('#projects option', e => e.length)) === before);
    await page.close();

    // ---------- 场景 8：本科生/研究生差异化模板 ----------
    console.log('\n=== 8. 身份差异化模板 ===');
    for (const [idx, role, expect] of [[0, '本科生', '本科毕业论文'], [1, '硕士研究生', '学位论文']]) {
      const p = await browser.newPage();
      await p.goto(BASE, { waitUntil: 'networkidle0' });
      await p.evaluate(() => localStorage.clear());
      await p.reload({ waitUntil: 'networkidle0' });
      await p.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); }, idx);
      await p.evaluate(() => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[2].checked = true; document.getElementById('next').click(); document.getElementById('existing').click(); });
      await p.type('#topic', role + '模板测试');
      await p.click('#proceed'); await wait(80);
      const text = await p.$eval('#setup-screen', e => e.textContent);
      log(role + '模板', text.includes(expect), '含「' + expect + '」');
      await p.close();
    }

    console.log('\n===== 合计：' + pass + ' PASS / ' + fail + ' FAIL =====');
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    console.error('FATAL:', e.stack || e.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
    hosted.srv?.close();
  }
})();
