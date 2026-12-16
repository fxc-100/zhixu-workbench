const puppeteer = require('puppeteer-core');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));

  await page.goto('http://127.0.0.1:8766/', { waitUntil: 'networkidle2' });
  const note = await page.$eval('#find-source-note', el => el.textContent);

  await page.click('#skip');
  await page.click('#skip');
  await page.waitForSelector('#enter');
  await page.click('#enter');
  await page.waitForSelector('#topic');
  await page.type('#topic', '生成式人工智能与学术写作');
  await page.click('#skip-writing');
  await page.waitForSelector('#workspace:not([hidden])');

  await page.click('#nav-search');
  await page.waitForSelector('#find-panel:not([hidden])');
  await page.type('#find-query', '生成式人工智能');
  await new Promise(r => setTimeout(r, 1300));
  const count = await page.$eval('#find-count', el => el.textContent);
  const items = await page.$$eval('#find-results .catalog-item', els => els.length);
  const fulltextButtons = await page.$$eval('#find-results [data-sample-fulltext]', els => els.length);
  await page.click('#find-results [data-sample-save]');
  await new Promise(r => setTimeout(r, 300));
  const libraryCount = await page.$eval('#library-count', el => el.textContent);
  const toast = await page.$eval('#message', el => ({ hidden: el.hidden, text: el.textContent }));
  const state = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('zhixu-workspace-v1') || '{}');
    return { projects: s.projects ? s.projects.length : 0, records: s.projects && s.projects[0] ? s.projects[0].records.length : 0 };
  });

  console.log(JSON.stringify({ note, count, items, fulltextButtons, libraryCount, toast, state, errors }, null, 2));
  await browser.close();
  if (errors.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(1); });
