/* 下一批目标验证：卷期页码/GB-T 7714、引用核验状态、检索降级、文本与 PDF 题录导入 */
const puppeteer = require('puppeteer-core');
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const BASE = 'http://127.0.0.1:8765/', CHROME = require('./test-browser.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const log = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); ok ? pass++ : fail++; };

async function setup(browser) {
  const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
  page.on('pageerror', e => console.log('  PAGEERR:', e.message));
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
  const pick = i => page.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); }, i);
  await pick(1); await pick(2); await page.evaluate(() => document.getElementById('enter').click());
  await page.type('#topic', '下一批目标验证'); await page.click('#proceed'); await wait(80);
  await page.click('#proceed'); await wait(80); await page.click('#setup-screen input[name=mode]'); await page.click('#proceed'); await wait(200);
  await page.evaluate(() => document.getElementById('show-library').click()); await wait(80);
  return page;
}
async function addRecord(page, f) {
  await page.evaluate(() => document.getElementById('add-record').click()); await page.waitForSelector('#record-form', { visible: true });
  for (const [k, v] of Object.entries(f)) await page.type(`#record-form [name=${k}]`, v);
  await page.evaluate(() => document.getElementById('record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await wait(120);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try {
    // ---- 1. 卷期页码 + GB/T 7714 ----
    console.log('\n=== 1. 卷期页码与 GB/T 7714 著录 ===');
    let page = await setup(browser);
    await addRecord(page, { title: '人工智能教育应用研究', author: '王五', year: '2025', source: '现代教育技术', volume: '36', issue: '4', pages: '12-20', doi: '10.5555/test.2025.01' });
    // 写正文并插引用
    await page.evaluate(() => { const ed = document.getElementById('editor'), p = ed.querySelector('p'); p.innerHTML = '正文句子。'; p.dispatchEvent(new Event('input', { bubbles: true })); ed.focus(); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    await page.evaluate(() => document.querySelector('#record-list [data-insert]').click()); await wait(120);
    const ref1 = await page.$eval('#references li', e => e.textContent);
    log('GB/T 含卷期页码', /36\(4\): 12-20/.test(ref1), ref1.trim());
    log('GB/T 含 DOI', /DOI:10\.5555/.test(ref1));
    // 切 APA
    await page.evaluate(() => document.getElementById('rename-project').click()); await wait(100);
    await page.select('#cite-style-edit', 'APA 7th');
    await page.evaluate(() => document.getElementById('confirm-name').click ? document.getElementById('confirm-name').click() : document.querySelector('#dialog .button.primary').click()); await wait(150);
    const ref2 = await page.$eval('#references li', e => e.textContent);
    log('APA 含卷期页码', /36\(4\), 12-20/.test(ref2), ref2.trim());
    await page.close();

    // ---- 2. 引用核验状态 ----
    console.log('\n=== 2. 引用核验状态 ===');
    page = await setup(browser);
    await addRecord(page, { title: '核验状态测试文献', author: '李四', year: '2024', source: '测试期刊' });
    await page.evaluate(() => { const ed = document.getElementById('editor'), p = ed.querySelector('p'); p.innerHTML = '句子。'; ed.focus(); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    await page.evaluate(() => document.querySelector('#record-list [data-insert]').click()); await wait(100);
    await page.click('#pending-reference-list [data-reference-verify]');
    const haveDialog = await page.$eval('#dialog-content', e => e.textContent.includes('核验状态'));
    log('引用弹窗含核验状态', haveDialog);
    await page.type('#cite-claim','句子。');
    await page.type('#cite-quote','模拟测试原文。');
    await page.type('#cite-location','第 1 页');
    await page.evaluate(() => { const r = document.querySelector('input[name=verify-level][value=checked]'); r.checked = true; });
    await page.evaluate(() => document.getElementById('verify-save').click()); await wait(120);
    const vAttr = await page.$eval('#editor [data-cite]', e => e.dataset.verify);
    log('核验状态写入引用节点', vAttr === 'checked', 'data-verify=' + vAttr);
    const referenceAfterCheck = await page.$eval('#references li', e => e.textContent);
    const pendingHidden = await page.$eval('#references-to-verify', e => e.hidden);
    log('文末待核验清单移除已核对引用', pendingHidden && referenceAfterCheck.includes('核验状态测试文献'));
    // 重新打开弹窗看是否保留
    await page.evaluate(() => document.querySelector('#editor [data-cite]').click());
    await page.waitForSelector('.manuscript-citation-preview:popover-open .manuscript-citation-review');
    await page.click('.manuscript-citation-preview:popover-open .manuscript-citation-review');
    const kept = await page.$eval('input[name=verify-level][value=checked]', e => e.checked);
    log('核验状态持久化', kept);
    await page.evaluate(() => document.querySelector('#dialog [data-close]').click());
    await page.close();

    // ---- 3. 检索无结果降级 ----
    console.log('\n=== 3. 检索无结果与降级 ===');
    page = await setup(browser);
    await page.evaluate(() => document.getElementById('nav-search').click()); await wait(100);
    await page.type('#find-query', 'zzzz不存在的关键词zzzz'); await wait(150);
    const empty = await page.$eval('#find-results', e => e.querySelector('.search-empty-state') !== null);
    log('无结果显示降级块', empty);
    const fallbacks = await page.$$eval('#find-results [data-fallback]', e => e.map(x => x.dataset.fallback));
    log('提供可操作替代路径', fallbacks.includes('manual') && fallbacks.includes('import') && fallbacks.includes('library'), fallbacks.join(','));
    // 点手动录入，看是否打开录入对话框
    await page.evaluate(() => document.querySelector('#find-results [data-fallback=manual]').click()); await wait(100);
    const manualOpen = await page.$eval('#record-form', e => !!e);
    log('替代路径可打开录入', manualOpen);
    await page.close();

    // ---- 4. 粘贴文本 / PDF 题录导入 ----
    console.log('\n=== 4. 自由文本与 PDF 导入 ===');
    page = await setup(browser);
    // 粘贴文本
    await page.evaluate(() => document.getElementById('add-record').click()); await page.waitForSelector('#record-form', { visible: true });
    await page.evaluate(() => document.getElementById('open-import').click()); await wait(100);
    await page.type('#import-text', '生成式人工智能赋能教育研究\n作者：张三\n2024\nDOI: 10.1234/abc.2024.1\n来源：中国高教研究');
    await page.evaluate(() => document.getElementById('import-preview-btn').click()); await wait(150);
    let status = await page.$eval('#import-status', e => e.textContent);
    const previewCount = await page.$$eval('#import-result [data-import-idx]', e => e.length);
    log('自由文本解析出题录', previewCount >= 1 && /解析出/.test(status), status);
    const titleTxt = await page.$eval('#import-result label span', e => e.textContent);
    log('提取题名合理', /生成式人工智能/.test(titleTxt), titleTxt.slice(0, 40));
    // PDF：构造一个最小 PDF（含 DOI 文本），验证不崩溃且有明确处理
    await page.evaluate(() => { const d = document.getElementById('dialog'); if (d.open) d.close(); });
    // 直接用 importer 单元验证 PDF 文本提取
    const pdfResult = await page.evaluate(async () => {
      const imp = window.ZHIXU_IMPORT;
      // 构造最小合法 PDF：头部 + 一个含 DOI 的流
      const content = 'BT (DOI: 10.5678/pdf.2024.1) Tj ET';
      const body = `%PDF-1.4\n1 0 obj<</Length ${content.length}>>stream\n${content}\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF`;
      const buf = new TextEncoder().encode(body);
      try { const r = await imp.extractPdfText(buf.buffer); return { ok: true, text: r.text, doi: r.rawDoi }; }
      catch (e) { return { ok: false, err: e.message }; }
    });
    log('PDF 文本提取可用', pdfResult.ok, pdfResult.ok ? ('抓到DOI:' + pdfResult.doi) : pdfResult.err);
    log('PDF 抓到 DOI', pdfResult.ok && /10\.5678/.test(pdfResult.doi || ''));
    // 非 PDF 文件明确报错
    const badPdf = await page.evaluate(async () => {
      try { await window.ZHIXU_IMPORT.extractPdfText(new TextEncoder().encode('not a pdf').buffer); return 'no-error'; }
      catch (e) { return e.message; }
    });
    log('非 PDF 明确报错', /不是有效的 PDF/.test(badPdf), badPdf);
    await page.close();

  } catch (e) { console.error('FATAL:', e.message, e.stack); fail++; }
  finally { await browser.close(); }
  console.log('\n===== 合计：' + pass + ' PASS / ' + fail + ' FAIL =====');
  process.exit(fail ? 1 : 0);
})();
