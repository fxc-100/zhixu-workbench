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
  const searchBodies = [];
  let detailCalls = 0;
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => {
    if (req.url().includes('/api/wf/search') && req.method() === 'POST') {
      try { searchBodies.push(JSON.parse(req.postData() || '{}')); } catch (_) {}
    }
    if (req.url().includes('/api/wf/detail') && req.method() === 'POST') detailCalls++;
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

  const first = await page.evaluate(() => ({
    count: document.getElementById('find-count').textContent,
    items: document.querySelectorAll('#find-results .catalog-item').length,
    paginationHidden: document.getElementById('find-pagination').hidden,
    progress: document.getElementById('find-progress').textContent,
    moreHidden: document.getElementById('find-more').hidden,
  }));

  await page.click('#find-more');
  await sleep(900);
  const afterMore = await page.evaluate(() => ({
    items: document.querySelectorAll('#find-results .catalog-item').length,
    progress: document.getElementById('find-progress').textContent,
  }));
  const paginationRequest = searchBodies[searchBodies.length - 1];

  await page.select('#find-type', 'D');
  await page.evaluate(() => document.getElementById('find-type').dispatchEvent(new Event('input', { bubbles: true })));
  await sleep(1000);
  const filteredRequest = searchBodies[searchBodies.length - 1];
  const filtered = await page.evaluate(() => ({
    count: document.getElementById('find-count').textContent,
    items: document.querySelectorAll('#find-results .catalog-item').length,
    badges: [...document.querySelectorAll('#find-results .catalog-item .badge')].map(e => e.textContent.trim()),
  }));

  await page.select('#find-year', '2018');
  await page.evaluate(() => document.getElementById('find-year').dispatchEvent(new Event('input', { bubbles: true })));
  await sleep(1000);
  const yearRequest = searchBodies[searchBodies.length - 1];

  await page.click('#find-results [data-sample-detail]');
  await page.waitForSelector('#dialog[open]');
  await sleep(600);
  const detail = await page.evaluate(() => {
    const text = document.getElementById('dialog-content').textContent;
    return {
      hasMeta: text.includes('著录信息'),
      hasAbstract: text.includes('摘要（在线检索）'),
      hasKeywords: text.includes('关键词'),
      length: text.length,
    };
  });

  const libraryBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1') || '{}').library?.length || 0);
  await page.evaluate(() => document.getElementById('dialog').close());
  await page.click('#find-add-all');
  await sleep(300);
  const libraryAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1') || '{}').library?.length || 0);

  console.log(JSON.stringify({
    first, afterMore, paginationRequest,
    filteredRequest, filtered, yearRequest,
    detail, detailCalls, libraryBefore, libraryAfter, errors,
  }, null, 2));

  await browser.close();
  const pass = first.items === 10 && !first.paginationHidden && !first.moreHidden
    && afterMore.items === 20 && paginationRequest && paginationRequest.start === 10
    && filteredRequest && filteredRequest.type === 'D'
    && yearRequest && yearRequest.yearFrom === '2018' && yearRequest.yearTo === '2018'
    && detail.hasMeta && detail.hasAbstract && detailCalls >= 1
    && libraryAfter > libraryBefore && errors.length === 0;
  process.exitCode = pass ? 0 : 1;
})().catch(e => { console.error(e); process.exit(1); });
