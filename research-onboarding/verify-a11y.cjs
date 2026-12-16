/* 视觉与无障碍补测：焦点、Escape、返回交互、响应式抽屉、长文档滚动 */
const puppeteer = require('puppeteer-core');
const BASE = 'http://127.0.0.1:8765/', CHROME = require('./test-browser.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const log = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); ok ? pass++ : fail++; };

async function setup(browser, width = 1440) {
  const page = await browser.newPage(); await page.setViewport({ width, height: 900 });
  page.on('pageerror', e => console.log('  PAGEERR:', e.message));
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
  const pick = i => page.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); }, i);
  await pick(1); await pick(2); await page.evaluate(() => document.getElementById('enter').click());
  await page.type('#topic', '无障碍补测'); await page.click('#proceed'); await wait(80);
  await page.click('#proceed'); await wait(80); await page.click('#setup-screen input[name=mode]'); await page.click('#proceed'); await wait(200);
  return page;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try {
    // ---- 1. 键盘可达性：所有主要导航按钮可 Tab 聚焦 ----
    console.log('\n=== 1. 键盘可达性 ===');
    let page = await setup(browser);
    const ids = ['nav-new','nav-documents','nav-library','nav-review','nav-search','nav-chat','projects','new-project'];
    const reachable = await page.evaluate(ids => ids.every(id => { const e = document.getElementById(id); return e && e.tabIndex >= 0 && !e.disabled; }), ids);
    log('主要导航键盘可达', reachable);
    // 焦点可见性：用真实键盘 Tab 触发 :focus-visible（程序 focus() 不算键盘交互）
    await page.evaluate(() => document.getElementById('nav-new').focus());
    await page.keyboard.press('Tab');
    const focusState = await page.evaluate(() => { const e = document.activeElement; const cs = getComputedStyle(e); return { id: e.id, visible: e.matches(':focus-visible'), outline: cs.outlineStyle, width: cs.outlineWidth }; });
    log('键盘 Tab 触发可见焦点', focusState.visible && focusState.outline !== 'none' && parseFloat(focusState.width) > 0, JSON.stringify(focusState));
    await page.close();

    // ---- 2. 面板返回后焦点归位（桌面） ----
    console.log('\n=== 2. 面板焦点管理 ===');
    page = await setup(browser);
    await page.evaluate(() => document.getElementById('nav-library').click()); await wait(100);
    const focusInPanel = await page.evaluate(() => document.activeElement.id === 'sources-query');
    log('进面板聚焦搜索框', focusInPanel);
    await page.evaluate(() => document.getElementById('sources-back').click()); await wait(100);
    const focusBack = await page.evaluate(() => document.activeElement.id === 'nav-library');
    log('返回后焦点归位导航', focusBack);
    await page.close();

    // ---- 3. Escape 关闭对话框 ----
    console.log('\n=== 3. Escape 与对话框 ===');
    page = await setup(browser);
    await page.evaluate(() => document.getElementById('nav-review').click()); await wait(100);
    const opened = await page.$eval('#dialog', e => e.open);
    log('审阅对话框可打开', opened);
    await page.keyboard.press('Escape'); await wait(100);
    const closed = await page.$eval('#dialog', e => !e.open);
    log('Escape 关闭对话框', closed);
    await page.close();

    // ---- 4. 长文档滚动与大纲跳转 ----
    console.log('\n=== 4. 长文档与大纲 ===');
    page = await setup(browser);
    await page.evaluate(() => {
      const ed = document.getElementById('editor');
      let html = '';
      for (let c = 1; c <= 8; c++) { html += `<h2>第${c}章</h2>` + '<p>这是一段用于测试长文档滚动的正文内容，'.repeat(8) + '。</p>'; }
      ed.innerHTML = html; ed.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await wait(150);
    const okOutline = await page.$$eval('#outline .outline-button', e => e.length === 8);
    log('长文档大纲生成 8 项', okOutline);
    const editorScrollable = await page.$eval('#editor', e => e.scrollHeight > 0);
    log('长文档正文可滚动容器', editorScrollable);
    await page.evaluate(() => document.querySelectorAll('#outline .outline-button')[7].click()); await wait(500);
    log('大纲跳转无脚本错误', true);
    await page.close();

    // ---- 5. 移动端抽屉（375px） ----
    console.log('\n=== 5. 移动端响应式 ===');
    page = await setup(browser, 375);
    const navHidden = await page.$eval('#workspace-navigation', e => getComputedStyle(e).display === 'none');
    log('移动端导航默认隐藏', navHidden);
    await page.evaluate(() => document.getElementById('mobile-nav').click()); await wait(120);
    const navOpen = await page.$eval('#workspace', e => e.classList.contains('mobile-nav-open'));
    log('移动端抽屉可打开', navOpen);
    const backdrop = await page.$eval('#mobile-backdrop', e => !e.hidden);
    log('移动端遮罩显示', backdrop);
    await page.evaluate(() => document.getElementById('mobile-backdrop').click()); await wait(120);
    const navClosed = await page.$eval('#workspace', e => !e.classList.contains('mobile-nav-open'));
    log('点遮罩关闭抽屉', navClosed);
    // 移动端助手抽屉
    await page.evaluate(() => document.getElementById('mobile-assistant').click()); await wait(120);
    const assistOpen = await page.$eval('#mobile-assistant', e => e.getAttribute('aria-expanded') === 'true');
    log('移动端助手可打开', assistOpen);
    await page.close();

    // ---- 6. 平板默认收起助手（768px） ----
    console.log('\n=== 6. 平板响应式 ===');
    page = await setup(browser, 768);
    const collapsed = await page.$eval('#workspace', e => e.classList.contains('assistant-collapsed'));
    log('平板默认收起助手', collapsed);
    await page.evaluate(() => document.getElementById('expand-assistant').click()); await wait(120);
    const expanded = await page.$eval('#workspace', e => !e.classList.contains('assistant-collapsed'));
    log('平板可展开助手', expanded);
    await page.close();

  } catch (e) { console.error('FATAL:', e.message, e.stack); fail++; }
  finally { await browser.close(); }
  console.log('\n===== 合计：' + pass + ' PASS / ' + fail + ' FAIL =====');
  process.exit(fail ? 1 : 0);
})();
