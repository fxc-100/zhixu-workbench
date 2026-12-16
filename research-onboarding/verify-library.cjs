/* 文献库：个人文献 + 万方/示例入库 + 分类保存 + 跨项目持久化，真实 Chrome 验证 */
const puppeteer = require('puppeteer-core');

const BASE = 'http://127.0.0.1:8765/';
const CHROME = require('./test-browser.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const log = (name, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
  ok ? pass++ : fail++;
};

async function setup(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('pageerror', e => console.log('  PAGEERR:', e.message));
  page.on('dialog', d => d.accept().catch(() => {}));
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.evaluate(() => {
    const r = document.querySelectorAll('#onboarding input[name=choice]');
    r[1].checked = true;
    document.getElementById('next').click();
  });
  await page.evaluate(() => {
    const r = document.querySelectorAll('#onboarding input[name=choice]');
    r[2].checked = true;
    document.getElementById('next').click();
    document.getElementById('enter').click();
  });
  await page.type('#topic', '文献库验证');
  await page.click('#proceed'); await wait(80);
  await page.click('#proceed'); await wait(80);
  await page.click('#setup-screen input[name=mode]');
  await page.click('#proceed'); await wait(200);
  await page.evaluate(() => document.getElementById('show-library').click()); await wait(100);
  return page;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try {
    const page = await setup(browser);

    console.log('\n=== 1. 文献库初始状态 ===');
    await page.click('#library-all-tab'); await wait(120);
    let snap = await page.evaluate(() => ({
      count: document.getElementById('library-all-count').textContent.trim(),
      empty: document.getElementById('record-list').textContent.includes('文献库还没有匹配'),
    }));
    log('文献库初始为空', snap.count === '0' && snap.empty, JSON.stringify(snap));

    console.log('\n=== 2. 手动添加个人文献 + 分类 ===');
    await page.click('#add-personal');
    await page.waitForSelector('#personal-record-form', { visible: true });
    await page.type('#personal-record-form input[name=title]', '个人提供文献测试');
    await page.type('#personal-record-form input[name=author]', '张三');
    await page.type('#personal-record-form input[name=year]', '2025');
    await page.type('#personal-record-form input[name=source]', '个人期刊');
    await page.evaluate(() => {
      const cb = [...document.querySelectorAll('#personal-record-form input[name=category]')].find(x => x.value === 'method');
      if (cb) cb.checked = true;
      document.getElementById('personal-record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await wait(180);
    snap = await page.evaluate(() => ({
      count: document.querySelectorAll('#record-list .record').length,
      text: document.getElementById('record-list').textContent,
      total: document.getElementById('library-all-count').textContent.trim(),
    }));
    log('个人文献入库', snap.count === 1 && snap.total === '1' && snap.text.includes('来源：个人') && snap.text.includes('研究方法'), '卡片 ' + snap.count + ' 条');

    console.log('\n=== 3. 新建分类并用于筛选 ===');
    await page.click('#library-settings');
    await page.waitForSelector('#new-category', { visible: true });
    await page.type('#new-category', '案例文献');
    await page.click('#add-category'); await wait(120);
    const newCatId = await page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')).categories.find(c => c.name === '案例文献').id);
    log('分类新建', Boolean(newCatId), 'id=' + newCatId);
    await page.evaluate(() => document.querySelector('#dialog [data-close]').click()); await wait(120);
    await page.click('#library-all-tab'); await wait(120);
    await page.select('#library-category-filter', newCatId); await wait(120);
    const beforeAssign = await page.$$eval('#record-list .record', els => els.length);
    log('未归类文献不出现在新分类', beforeAssign === 0, '命中 ' + beforeAssign + ' 条');
    await page.select('#library-category-filter', ''); await wait(120);

    console.log('\n=== 4. 编辑题录分类 ===');
    await page.click('#record-list [data-lib-edit]');
    await page.waitForSelector('#edit-library-form', { visible: true });
    await page.evaluate(id => {
      const form = document.getElementById('edit-library-form');
      form.querySelector('input[name=title]').value = '个人提供文献测试（已编辑）';
      const cb = [...form.querySelectorAll('input[name=category]')].find(x => x.value === id);
      if (cb) cb.checked = true;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }, newCatId);
    await wait(180);
    snap = await page.evaluate(() => document.getElementById('record-list').textContent);
    log('编辑后分类生效', snap.includes('个人提供文献测试（已编辑）') && snap.includes('案例文献'));

    console.log('\n=== 5. 从文件导入个人文献 ===');
    await page.click('#add-personal'); await wait(80);
    await page.click('#personal-import'); await wait(120);
    await page.evaluate(() => {
      document.getElementById('import-text').value = '@article{li2025, title={个人导入题名测试}, author={李四}, year={2025}, journal={个人来源}, doi={10.1234/personal.2025}}';
    });
    await page.click('#import-preview-btn'); await wait(150);
    const preview = await page.$$eval('#import-result [data-import-idx]', els => els.length);
    log('BibTeX 解析预览', preview === 1, '解析 ' + preview + ' 条');
    await page.select('#import-category', newCatId);
    await page.click('#import-confirm'); await wait(180);
    snap = await page.evaluate(() => ({
      count: document.querySelectorAll('#record-list .record').length,
      text: document.getElementById('record-list').textContent,
    }));
    log('导入个人文献入库', snap.count === 2 && snap.text.includes('个人导入题名测试'), '卡片 ' + snap.count + ' 条');

    console.log('\n=== 6. 从检索结果加入文献库 ===');
    await page.click('#nav-search'); await wait(100);
    await page.type('#find-query', '人工智能'); await wait(180);
    await page.click('#find-results [data-sample-library]'); await wait(180);
    await page.click('#library-all-tab'); await wait(120);
    snap = await page.evaluate(() => ({
      count: document.querySelectorAll('#record-list .record').length,
      text: document.getElementById('record-list').textContent,
    }));
    log('检索结果加入文献库', snap.count === 3 && snap.text.includes('来源：示例'), '卡片 ' + snap.count + ' 条');

    console.log('\n=== 7. 来源与分类筛选 ===');
    await page.select('#library-source-filter', 'personal'); await wait(120);
    const personalCount = await page.$$eval('#record-list .record', els => els.length);
    log('按来源筛选个人文献', personalCount === 2, '命中 ' + personalCount + ' 条');
    await page.select('#library-source-filter', ''); await wait(120);
    await page.select('#library-category-filter', newCatId); await wait(120);
    const catCount = await page.$$eval('#record-list .record', els => els.length);
    log('按分类筛选', catCount === 2, '命中 ' + catCount + ' 条');
    await page.select('#library-category-filter', ''); await wait(120);

    console.log('\n=== 8. 从文献库插入引用 ===');
    const projBefore = await page.$eval('#library-count', e => +e.textContent);
    await page.click('#record-list [data-lib-insert]'); await wait(180);
    const projAfter = await page.$eval('#library-count', e => +e.textContent);
    const refText = await page.$eval('#references', e => e.textContent);
    log('文献库题录加入项目并插入引用', projAfter === projBefore + 1 && refText.includes('['), projBefore + ' → ' + projAfter);

    console.log('\n=== 9. 刷新后持久化 ===');
    await page.reload({ waitUntil: 'networkidle0' }); await wait(200);
    await page.evaluate(() => document.getElementById('show-library').click()); await wait(100);
    await page.click('#library-all-tab'); await wait(140);
    const persisted = await page.evaluate(() => ({
      count: document.querySelectorAll('#record-list .record').length,
      total: document.getElementById('library-all-count').textContent.trim(),
    }));
    log('文献库跨刷新持久化', persisted.count === 3 && persisted.total === '3', JSON.stringify(persisted));

    console.log('\n===== 合计：' + pass + ' PASS / ' + fail + ' FAIL =====');
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    console.error('FATAL:', e.stack || e.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
