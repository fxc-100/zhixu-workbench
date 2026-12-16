const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const fsSync = require('node:fs');
const scratchDir = path.resolve(__dirname, 'verify-downloads');
fsSync.mkdirSync(scratchDir, { recursive: true });
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.pdf': 'application/pdf', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = http.createServer(async (request, response) => {
  const route = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const file = path.join(root, route === '/' ? 'index.html' : route);
  if (!file.startsWith(root + path.sep)) return response.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    response.end(content);
  } catch { response.writeHead(404).end(); }
});

const seed = {
  completed: true,
  profile: { role: '研究生', stage: '初稿写作' },
  current: 'p1',
  trash: [],
  projects: [
    { id: 'p1', title: '精读升级验证文稿', html: '<h2>研究背景</h2><p>原始段落内容。</p>', records: [] }
  ],
  library: [],
  readingEvidence: []
};

async function openSamplePdf(page) {
  await page.evaluate(() => document.getElementById('nav-reading')?.click());
  await page.waitForFunction(() => !document.getElementById('reading-mode')?.hidden);
  await page.evaluate(async () => {
    const input = document.getElementById('reading-input');
    const pdf = await fetch('/reading-sample.pdf').then(r => r.blob());
    const data = new DataTransfer();
    data.items.add(new File([pdf], '阅读测试样例.pdf', { type: 'application/pdf' }));
    input.files = data.files;
    input.dispatchEvent(new Event('change'));
  });
  await page.waitForSelector('#rw-pdf-page .textLayer span', { timeout: 15000 });
  await page.waitForSelector('svg.rw-anno-layer', { timeout: 15000 });
}

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox'],
    pipe: true
  });

  let stage = '初始化';
  let page = null;
  try {
    page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));

    await page.evaluateOnNewDocument((initSeed) => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify(initSeed));
      }
      window.__mockAiCalls = [];
      const origFetch = window.fetch;
      window.fetch = (url, options = {}) => {
        if (url === '/api/ai/status') {
          return Promise.resolve(Response.json({ configured: true }));
        }
        if (url === '/api/ai/chat') {
          const body = JSON.parse(options.body || '{}');
          window.__mockAiCalls.push(body);
          const promptText = body.messages?.[0]?.content || '';
          const isVision = Boolean(body.images?.length) || promptText.includes('截图');
          const isSegment = !isVision && promptText.includes('选段');
          const payload = isVision
            ? {
                overview: '截图区域核验结果',
                claims: [
                  {
                    category: 'data',
                    summary: '框选区域关键数据：样本量 N=240，显著性 p<0.01。',
                    quote: 'N=240, p<0.01',
                    page: 1
                  }
                ]
              }
            : isSegment
            ? {
                overview: '选段精细提炼结果',
                claims: [
                  {
                    category: 'question',
                    summary: '选段要点：需核实对照实验的随机分组方式。',
                    quote: 'Original',
                    page: 1
                  }
                ]
              }
            : {
                overview: '本文提出了结构化语义批注与 AI 协同精读流程。',
                claims: [
                  {
                    category: 'claim',
                    summary: '全文核心论点：结构化精读标注能显著提高论据检索效率。',
                    quote: 'Reading',
                    page: 1
                  },
                  {
                    category: 'method',
                    summary: '研究方法：采用对照实验与语义着色分类法。',
                    quote: 'Original',
                    page: 1
                  }
                ]
              };
          const text = JSON.stringify(payload, null, 2);
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(JSON.stringify({ text }) + '\n' + JSON.stringify({ done: true }) + '\n'));
              controller.close();
            }
          });
          return Promise.resolve(new Response(stream));
        }
        return origFetch(url, options);
      };
    }, seed);

    stage = '1. 打开 PDF 并检查缩放控制';
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await openSamplePdf(page);
    const initialZoom = await page.$eval('#rw-zoom-fit', el => el.textContent.trim());
    assert.equal(initialZoom, '100%', '初始缩放应为 100%');
    await page.click('#rw-zoom-in');
    await page.waitForFunction(() => document.getElementById('rw-zoom-fit')?.textContent?.trim() === '115%');
    await page.click('#rw-zoom-fit');
    await page.waitForFunction(() => document.getElementById('rw-zoom-fit')?.textContent?.trim() === '100%');
    console.log('PASS 1: 缩放控件 (100% -> 115% -> 100%)');

    stage = '2. 自由手绘笔、矩形框、椭圆框与橡皮擦';
    const box = await page.$eval('#rw-pdf-page', el => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    assert.ok(box.width > 200 && box.height > 200, 'PDF 页面容器尺寸正常');

    // Freehand in method color
    await page.click('[data-rw-tool="freehand"]');
    await page.click('[data-rw-color="method"]');
    await page.mouse.move(box.left + 80, box.top + 120);
    await page.mouse.down();
    await page.mouse.move(box.left + 140, box.top + 135, { steps: 6 });
    await page.mouse.move(box.left + 210, box.top + 115, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelectorAll('svg.rw-anno-layer g[data-anno-id] polyline').length === 1);

    // Rect in data color (find visible empty margin so extractTextInRegion is empty -> forces multimodal vision crop)
    const emptyBox = await page.evaluate(() => {
      const pRect = document.getElementById('rw-pdf-page').getBoundingClientRect();
      const vpRect = document.getElementById('rw-viewport').getBoundingClientRect();
      const spans = [...document.querySelectorAll('#rw-pdf-page .textLayer span')].map(s => s.getBoundingClientRect());
      const topLim = Math.max(pRect.top, vpRect.top) + 12;
      const botLim = Math.min(pRect.bottom, vpRect.bottom) - 65;
      for (let y = topLim; y <= botLim; y += 35) {
        for (let x = pRect.left + 12; x <= pRect.right - 130; x += 60) {
          const hit = spans.some(r => r.width > 0 && !(x + 110 < r.left || x > r.right || y + 55 < r.top || y > r.bottom));
          if (!hit) return { x1: x, y1: y, x2: x + 110, y2: y + 55 };
        }
      }
      return { x1: pRect.right - 110, y1: topLim, x2: pRect.right - 15, y2: topLim + 50 };
    });
    await page.click('[data-rw-tool="rect"]');
    await page.click('[data-rw-color="data"]');
    await page.mouse.move(emptyBox.x1, emptyBox.y1);
    await page.mouse.down();
    await page.mouse.move(emptyBox.x2, emptyBox.y2, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelectorAll('svg.rw-anno-layer g[data-anno-id] rect').length === 1);

    // Ellipse in question color
    await page.click('[data-rw-tool="ellipse"]');
    await page.click('[data-rw-color="question"]');
    await page.mouse.move(box.left + 280, box.top + 170);
    await page.mouse.down();
    await page.mouse.move(box.left + 390, box.top + 240, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelectorAll('svg.rw-anno-layer g[data-anno-id] ellipse').length === 1);

    // Eraser deletes ellipse
    await page.click('[data-rw-tool="eraser"]');
    const ellipseCenter = await page.$eval('svg.rw-anno-layer g[data-anno-id]:has(ellipse)', el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(ellipseCenter.x, ellipseCenter.y);
    await page.waitForFunction(() => document.querySelectorAll('svg.rw-anno-layer g[data-anno-id] ellipse').length === 0);
    console.log('PASS 2: 手绘/矩形/椭圆与橡皮擦');

    stage = '3. 划词高亮工具条、文本选择不阻塞与批注弹窗';
    await page.click('[data-rw-tool="select"]');
    const selRect = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('#rw-pdf-page .textLayer span')].filter(s => s.textContent.trim().length >= 3);
      if (!spans.length) throw new Error('需要存在 textLayer span');
      const span = spans[0];
      const range = document.createRange();
      range.selectNodeContents(span);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: span.textContent.trim() };
    });
    // Trigger mouseup inside #rw-pdf-page to show selection toolbar
    await page.evaluate(() => {
      const pageEl = document.getElementById('rw-pdf-page');
      pageEl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 180, clientY: 120 }));
    });
    await page.waitForFunction(() => !document.getElementById('rw-selection-toolbar')?.hidden);
    await page.click('#rw-selection-toolbar [data-sel-color="claim"]');
    await page.waitForFunction(() => document.querySelectorAll('svg.rw-anno-layer g[data-anno-id] rect[rx="2"]').length >= 1);
    await page.waitForFunction(() => document.getElementById('rw-selection-toolbar')?.hidden);

    // Verify textLayer is still selectable after highlight exists
    const stillSelectable = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('#rw-pdf-page .textLayer span')].filter(s => s.textContent.trim().length >= 3);
      const range = document.createRange();
      range.selectNodeContents(spans[spans.length - 1]);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return getSelection().toString().trim().length > 0;
    });
    assert.ok(stillSelectable, '标注后仍可正常划选 textLayer 文本');
    await page.evaluate(() => getSelection().removeAllRanges());

    // Click existing highlight to open #rw-anno-popover (collapsed click hit-testing)
    const hlCenter = await page.$eval('svg.rw-anno-layer g[data-anno-id]:has(rect[rx="2"])', el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(hlCenter.x, hlCenter.y);
    await page.waitForFunction(() => !document.getElementById('rw-anno-popover')?.hidden);
    await page.screenshot({ path: path.join(scratchDir, 'rw_step1_annotations.png') });
    await page.type('#rw-anno-popover .rw-anno-pop-note', '这是划词高亮的核心批注');
    await page.click('#rw-anno-popover [data-pop-save]');
    await page.waitForFunction(() => document.getElementById('rw-anno-popover')?.hidden);
    console.log('PASS 3: 划词工具条、批注弹窗编辑保存');

    stage = '4. 全文综述保存、筛选与跨刷新持久化';
    await page.click('[data-rw-tab="saved"]');
    await page.waitForFunction(() => !document.getElementById('rw-saved')?.hidden);
    await page.type('#rw-doc-summary', '这篇文献验证了结构化批注与 AI 论据提炼闭环。');
    await page.waitForFunction(() => document.getElementById('rw-summary-state')?.textContent?.includes('已自动保存'), { timeout: 5000 });

    // Check semantic filter
    await page.click('[data-rw-color-filter="claim"]');
    const claimFilteredCount = await page.$$eval('#rw-saved-list .rw-card', els => els.length);
    assert.equal(claimFilteredCount, 1, '按核心论点筛选应仅显示 1 条高亮标注');
    await page.click('[data-rw-color-filter=""]');
    const allSavedCount = await page.$$eval('#rw-saved-list .rw-card', els => els.length);
    assert.equal(allSavedCount, 3, '全部筛选应显示 3 条 (手绘+矩形+高亮)');
    await page.screenshot({ path: path.join(scratchDir, 'rw_step2_saved_panel.png') });

    // Check toggle show/hide annotations
    await page.click('#rw-toggle-annos');
    assert.equal(await page.$eval('svg.rw-anno-layer', el => el.hidden), true, '隐藏标注应生效');
    await page.click('#rw-toggle-annos');
    assert.equal(await page.$eval('svg.rw-anno-layer', el => el.hidden), false, '显示标注应恢复');

    // Reload and verify annotations & summary restored
    await page.reload({ waitUntil: 'networkidle0' });
    await openSamplePdf(page);
    await page.waitForFunction(() => document.querySelectorAll('svg.rw-anno-layer [data-anno-id]').length === 3);
    await page.click('[data-rw-tab="saved"]');
    const restoredSummary = await page.$eval('#rw-doc-summary', el => el.value);
    assert.equal(restoredSummary, '这篇文献验证了结构化批注与 AI 论据提炼闭环。', '全文综述刷新后保留');
    console.log('PASS 4: 全文综述、颜色筛选、显示切换与刷新持久化');

    stage = '5. 双模式 AI 论据提炼 (全文 + 局部图像/选区)';
    await page.click('[data-rw-tab="ai"]');
    await page.waitForFunction(() => !document.getElementById('rw-ai')?.hidden);
    await page.click('#rw-ai-run-doc');
    await page.waitForFunction(() => document.querySelectorAll('#rw-ai-results article.rw-card').length === 2);
    await page.screenshot({ path: path.join(scratchDir, 'rw_step3_ai_extract.png') });

    // Enter split screen reading mode BEFORE insert actions so panel stays visible side-by-side
    await page.click('#reading-split-toggle');
    await page.waitForFunction(() => document.querySelector('.manuscript')?.classList.contains('reading-split'));

    // Save first AI item via modal dialog & insert second AI item
    await page.click('#rw-ai-results [data-ai-save="0"]');
    await page.waitForSelector('#rw-note-form');
    await page.click('#rw-note-form button.primary');
    await page.waitForFunction(() => !document.querySelector('#dialog')?.open);
    await page.click('[data-rw-tab="ai"]');
    await page.click('#rw-ai-results [data-ai-insert="1"]');
    const editorAfterAiInsert = await page.$eval('#editor', el => el.innerText);
    assert.ok(editorAfterAiInsert.includes('Original'), 'AI 提炼卡片引用到正文应写入编辑器');

    // Region / multimodal AI extraction from rect annotation popover
    const rectCenter = await page.$eval('svg.rw-anno-layer g[data-anno-id]:has(rect[rx="3"])', el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(rectCenter.x, rectCenter.y);
    await page.waitForFunction(() => !document.getElementById('rw-anno-popover')?.hidden);
    await page.click('#rw-anno-popover [data-pop-ai]');
    await page.waitForFunction(() => document.querySelector('#rw-ai-results')?.textContent?.includes('N=240'));
    // Also test page-level extraction button
    await page.click('#rw-ai-run-page');
    await page.waitForFunction(() => document.querySelector('#rw-ai-results')?.textContent?.includes('选段要点'));
    const aiCalls = await page.evaluate(() => window.__mockAiCalls);
    assert.ok(aiCalls.some(c => Array.isArray(c.images) && c.images.length === 1 && c.images[0].mime === 'image/png' && c.images[0].data.length > 20), '矩形框 AI 提炼应携带区域 PNG 图像给后端');
    console.log('PASS 5: 全文、当前页选段与框选多模态 AI 提炼、转存与插入正文');

    stage = '6. 导出 Markdown 与 Word (.docx) 以及同屏分栏联动';
    await page.evaluate(() => {
      window.__downloads = [];
      const origCreateObjUrl = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        window.__downloads.push({ size: blob.size, type: blob.type });
        return origCreateObjUrl(blob);
      };
    });
    await page.click('[data-rw-tab="saved"]');
    await page.click('#rw-export-md');
    await page.click('#rw-export-docx');
    await page.waitForFunction(() => window.__downloads.length >= 2);
    const downloads = await page.evaluate(() => window.__downloads);
    assert.equal(downloads.length, 2, '应触发 Markdown 与 Word 两项导出');
    assert.ok(downloads[0].size > 50 && downloads[1].size > 100, '导出文件体积非空');

    // Insert from saved panel inside split mode (async FileStore lookup -> associates citation + evidence in #editor & #references)
    await page.click('#rw-saved-list [data-rw-insert]');
    await page.waitForFunction(() => Boolean(document.querySelector('#editor [data-cite]')));
    const refsInSplit = await page.$eval('#references', el => el.innerText);
    assert.ok(refsInSplit.includes('阅读测试样例'), `分栏写模式下引用关联参考文献应显示，实际: ${refsInSplit}`);
    await page.screenshot({ path: path.join(scratchDir, 'rw_step4_split_view.png') });
    console.log('PASS 6: Markdown/Word 导出与同屏分栏写联动');

    assert.deepEqual(pageErrors, [], `不允许出现 pageerror: ${pageErrors.join('; ')}`);
    console.log('ALL READING UPGRADE TESTS PASSED WITH 0 PAGE ERRORS!');
  } catch (error) {
    const diag = await page.evaluate(() => ({
      aiStatus: document.getElementById('rw-ai-status')?.textContent,
      aiCalls: window.__mockAiCalls?.map(c => ({ hasImg: Boolean(c.images?.length), msgHead: c.messages?.[0]?.content?.slice(0, 60) })),
      rectAnnos: [...document.querySelectorAll('svg.rw-anno-layer g[data-anno-id]')].length
    })).catch(() => null);
    console.error('DIAG:', JSON.stringify(diag));
    throw new Error(`失败阶段 [${stage}]: ${error.message}`, { cause: error });
  } finally {
    await browser.close();
  }
}

main()
  .catch(err => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => server.close());
