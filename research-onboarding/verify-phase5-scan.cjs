const assert = require('node:assert/strict');
const { launch } = require('puppeteer-core');
const origin = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

async function pdfFixture(browser, scannedPages) {
  const page = await browser.newPage();
  try {
    const raster = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 540;
      canvas.height = 310;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#111';
      context.font = '24px serif';
      context.fillText('Image-only evidence table', 22, 50);
      context.fillText('Topic A | 32 | 45', 22, 100);
      context.fillText('Topic B | 18 | 27', 22, 150);
      return canvas.toDataURL('image/png');
    });
    const pages = Array.from({ length: 5 }, (_, index) => '<article>' + (scannedPages.includes(index + 1)
      ? '<img src="' + raster + '" alt="">'
      : '<h1>Chapter ' + (index + 1) + '</h1><p>Available native text supports direct selection on this page.</p>') + '</article>').join('');
    await page.setContent('<style>@page { size:A4; margin:15mm } article { break-after:page } article:last-child { break-after:auto } img { width:80%; height:auto }</style>' + pages);
    await page.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth > 0));
    return Buffer.from(await page.pdf({ preferCSSPageSize: true })).toString('base64');
  } finally { await page.close(); }
}

async function openPdf(page, encoded, name) {
  await page.evaluate((data, fileName) => {
    const input = document.getElementById('reading-input');
    const file = new File([Uint8Array.from(atob(data), character => character.charCodeAt(0))], fileName, { type: 'application/pdf' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  }, encoded, name);
  await page.waitForFunction(fileName => document.getElementById('reading-file-name').textContent === fileName && window.ReadingWorkbench.getVirtualStats().indexComplete, {}, name);
}

async function main() {
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
  try {
    const mixed = await pdfFixture(browser, [2, 3, 4]);
    const single = await pdfFixture(browser, [1]);
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 960 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluateOnNewDocument(() => {
      if (window !== top) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true, current: 'doc', projects: [{ id: 'doc', title: '扫描件阅读测试', html: '<h2>研究方法</h2><p>正文。</p>', records: [] }], library: [],
      }));
      window.__visionRequests = [];
      const fetchActual = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (url === '/api/ai/status') return Promise.resolve(Response.json({ configured: true }));
        if (url === '/api/ai/chat') {
          const body = JSON.parse(options.body);
          window.__visionRequests.push(body);
          const output = { overview: '区域识读完成', claims: [{ category: 'data', summary: '扫描表格内的示例数据', quote: 'Topic A | 32 | 45', page: 2 }] };
          return Promise.resolve(new Response(JSON.stringify({ text: JSON.stringify(output) }) + '\n{"done":true,"finish":"stop"}\n'));
        }
        return fetchActual(url, options);
      };
    });
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.evaluate(() => document.getElementById('nav-reading').click());
    await page.waitForFunction(() => !document.getElementById('reading-mode').hidden);
    await openPdf(page, single, '只有封面是扫描图.pdf');
    assert.equal(await page.$eval('#rw-scan-hint', element => element.hidden), true);
    await openPdf(page, mixed, '包含连续扫描页的混合文档.pdf');
    await page.waitForSelector('#rw-scan-hint:not([hidden])', { visible: true });
    assert.match(await page.$eval('#rw-scan-status', element => element.textContent), /第 2–4 页.*AI 提炼/);
    await page.click('#rw-scan-select');
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats().activePage === 2 && document.querySelector('[data-rw-tool="rect"]').getAttribute('aria-pressed') === 'true');
    await page.waitForSelector('.rw-page-slot[data-page="2"] .rw-anno-layer', { visible: true });
    const region = await page.evaluate(() => {
      const page = document.querySelector('.rw-page-slot[data-page="2"] .rw-anno-layer').getBoundingClientRect();
      const viewport = document.querySelector('#rw-viewport').getBoundingClientRect();
      return { x: page.left + 55, y: Math.max(page.top + 55, viewport.top + 25) };
    });
    await page.mouse.move(region.x, region.y);
    await page.mouse.down();
    await page.mouse.move(region.x + 160, region.y + 110, { steps: 8 });
    await page.mouse.up();
    await page.waitForSelector('.rw-page-slot[data-page="2"] g[data-anno-id] rect');
    await page.waitForSelector('#rw-anno-popover [data-pop-ai]', { visible: true });
    await page.click('#rw-anno-popover [data-pop-ai]');
    await page.waitForFunction(() => document.querySelector('#rw-ai-results')?.textContent.includes('扫描表格内的示例数据'));
    const calls = await page.evaluate(() => window.__visionRequests);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].images[0].mime, 'image/png');
    assert.ok(calls[0].images[0].data.length > 100);
    assert.match(calls[0].messages[0].content, /第 2 页/);
    await openPdf(page, single, '切回可搜索正文.pdf');
    assert.equal(await page.$eval('#rw-scan-hint', element => element.hidden), true);
    assert.deepEqual(errors, []);
    console.log('PASS 连续扫描段、单张封面过滤、识别状态重置、真实矩形截图传入模拟视觉模型与结果回显，0 pageErrors');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
