const assert = require('node:assert/strict');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

async function verify() {
  const browser = await puppeteer.launch({
    executablePath: require('./test-browser.cjs'),
    headless: true,
    args: ['--no-sandbox'],
  });
  let step = '打开工作台';
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    const onlineSearches = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/literature/search') onlineSearches.push(request.url());
    });
    const base = 'http://127.0.0.1:8766/';
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await page.evaluate(() => {
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true, profile: {}, current: '', projects: [], trash: [],
        library: [{ id: 'owned-book', title: '临床研究方法', type: 'M', kind: 'book', year: '2020',
          author: '示例作者', source: '示例出版社', isbn: '9787510000000', edition: '1', note: '已有笔记' }],
      }));
    });
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 10000 });
    await page.type('#topic', '本地书目验证');
    await page.click('#skip-writing');
    await page.waitForSelector('#workspace:not([hidden])');

    const openCatalog = async () => {
      step = '打开本地书目';
      await page.evaluate(() => document.querySelector('#library-supplement').click());
      await page.select('#supplement-source', 'zlibrary');
    };
    const pasteBooks = async text => {
      step = '解析导入书目';
      await page.click('#supplement-import');
      await page.evaluate(value => { document.querySelector('#import-text').value = value; }, text);
      await page.click('#import-preview-btn');
    };
    const search = async term => {
      step = '检索本地书目';
      await page.$eval('#supplement-query', (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }, term);
      await page.click('#supplement-form [type=submit]');
    };
    const library = () => page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library);

    await openCatalog();
    const onlineLink = '#supplement-zlibrary-online';
    assert.equal(await page.$eval(onlineLink, link => link.href), 'https://z-lib.sk/');
    await search('Pride and Prejudice');
    assert.deepEqual(await page.$eval(onlineLink, link => [link.href, link.target]),
      ['https://z-lib.sk/s/Pride%20and%20Prejudice', '_blank']);
    await search('临床研究/护理? #');
    assert.equal(await page.$eval(onlineLink, link => link.href),
      'https://z-lib.sk/s/'+encodeURIComponent('临床研究/护理? #'));
    await pasteBooks('@article{ignore,title={不应作为书目导入},year={2024}}');
    assert.equal(await page.$eval('#import-confirm', button => button.disabled), true);
    await page.click('#dialog-content [data-close]');
    const csv = '书名,作者,出版社,年份,ISBN,版次\n'
      + '临床研究方法,示例作者,示例出版社,2020,9787510000000,1\n'
      + '临床研究方法,示例作者,示例出版社,2024,9787510000017,2';
    await pasteBooks(csv);
    assert.match(await page.$eval('#import-result', el => el.textContent), /复用馆藏/);
    await page.click('#import-confirm');
    await search('示例作者');
    assert.equal(await page.$$eval('#supplement-results .record', cards => cards.length), 2);
    let records = await library();
    assert.equal(records.length, 2);
    assert.equal(records.find(record => record.id === 'owned-book').note, '已有笔记');
    assert.ok(records.every(record => record.catalogHint === 'zlibrary'));
    await pasteBooks(csv);
    assert.equal(await page.$$eval('#import-result input:disabled', inputs => inputs.length), 2);
    await page.click('#dialog-content [data-close]');

    await search('ISBN-13: 978-7-5100-0001-7');
    assert.equal(await page.$$eval('#supplement-results .record', cards => cards.length), 1);
    step = '收录并阅读 PDF';
    await page.click('#supplement-results .record-actions button');
    const input = await page.waitForSelector('#original-file');
    await input.uploadFile(path.resolve(__dirname, '../论文写作工作台-HTML版/reading-sample.pdf'));
    await page.click('#original-store');
    await page.waitForSelector('#reading-mode:not([hidden])');
    assert.equal(await page.$eval('#reading-back', el => el.textContent), '返回书目检索');
    await page.click('#reading-back');
    await page.waitForSelector('#supplement-results .record-actions button').catch(async error => {
      const screen = await page.evaluate(() => ({
        reading: !document.querySelector('#reading-mode').hidden,
        dialog: document.querySelector('#dialog').open,
        query: document.querySelector('#supplement-query')?.value,
        status: document.querySelector('#supplement-status')?.textContent,
      }));
      throw new Error(JSON.stringify({ screen, errors }), { cause: error });
    });
    assert.equal(await page.$eval('#supplement-results .record-actions button', el => el.textContent), '读本地 PDF');
    records = await library();
    assert.equal(records.find(record => record.edition === '2').attachments.length, 1);
    assert.equal(records.find(record => record.edition === '1').attachments.length, 0);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 10000 });
    await openCatalog();
    await search('9787510000017');
    await page.click('#supplement-results .record-actions button');
    await page.waitForSelector('#reading-mode:not([hidden])');
    assert.equal(await page.$eval('#reading-title', el => el.textContent), '临床研究方法');
    assert.deepEqual(onlineSearches, []);
    assert.deepEqual(errors, []);
    console.log('PASS Z-Library 网页搜索链接、本地书目导入、复用馆藏、保留不同版次、按作者和 ISBN 检索、挂接 PDF 和刷新后重读。');
  } catch (error) {
    throw new Error(step, { cause: error });
  } finally {
    await browser.close();
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
