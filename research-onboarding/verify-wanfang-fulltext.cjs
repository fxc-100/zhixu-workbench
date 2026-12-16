const puppeteer = require('puppeteer-core');

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  const dialogs = [];
  let statusCalls = 0;
  let downloadCalls = 0;
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = req.url();
    if (url.includes('/api/wf/fulltext/status')) { statusCalls++; return req.continue(); }
    if (url.includes('/api/wf/fulltext?')) {
      downloadCalls++;
      return req.respond({
        status: 200,
        contentType: 'application/pdf',
        body: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
      });
    }
    return req.continue();
  });

  await page.goto('http://127.0.0.1:8766/', { waitUntil: 'networkidle2' });
  await page.click('#skip');
  await page.click('#skip');
  await page.waitForSelector('#enter');
  await page.click('#enter');
  await page.waitForSelector('#topic');
  await page.type('#topic', '口头诗学');
  await page.click('#skip-writing');
  await page.waitForSelector('#workspace:not([hidden])');

  await page.click('#nav-search');
  await page.waitForSelector('#find-panel:not([hidden])');
  await page.type('#find-query', '口头诗学');
  await sleep(1000);

  const button = await page.$('#find-results [data-sample-fulltext]');
  if (!button) throw new Error('没有找到全文按钮');
  await button.click();
  await sleep(1200);

  const toast = await page.$eval('#message', el => ({ hidden: el.hidden, text: el.textContent }));
  const result = { statusCalls, downloadCalls, dialogs, toast, errors };
  console.log(JSON.stringify(result, null, 2));
  await browser.close();

  const pass = statusCalls === 1 && downloadCalls === 1
    && dialogs.some(t => t.includes('下载全文') && t.includes('¥'))
    && toast.text.includes('已在新标签页打开 PDF')
    && errors.length === 0;
  process.exitCode = pass ? 0 : 1;
})().catch(e => { console.error(e); process.exit(1); });
