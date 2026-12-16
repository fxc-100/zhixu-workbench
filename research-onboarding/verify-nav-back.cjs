/* 左侧面板返回与快捷切换：真实 Chrome 验证 */
const puppeteer = require('puppeteer-core');
const BASE = 'http://127.0.0.1:8765/', CHROME = require('./test-browser.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const log = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); ok ? pass++ : fail++; };
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage(); await p.setViewport({ width: 1440, height: 900 });
  p.on('pageerror', e => console.log('PAGEERR:', e.message));
  await p.goto(BASE, { waitUntil: 'networkidle0' });
  await p.evaluate(() => localStorage.clear()); await p.reload({ waitUntil: 'networkidle0' });
  const pick = i => p.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); }, i);
  await pick(1); await pick(2); await p.evaluate(() => document.getElementById('enter').click());
  await p.type('#topic', '返回交互验证'); await p.click('#proceed'); await wait(80);
  await p.click('#proceed'); await wait(80); await p.click('#setup-screen input[name=mode]'); await p.click('#proceed'); await wait(250);

  // 1. 三个面板都有带文字的返回按钮
  for (const [nav, back, label] of [['nav-documents','documents-back','文档'],['nav-library','sources-back','图书馆'],['nav-search','find-back','查找论文']]) {
    await p.evaluate(id => document.getElementById(id).click(), nav); await wait(120);
    const t = await p.$eval('#' + back, e => e.textContent.trim());
    log(label + '面板返回按钮有文字', t === '返回', '文本="' + t + '"');
    const vis = await p.$eval('#' + back, e => { const r = e.getBoundingClientRect(); return r.width > 40 && r.height >= 28 && getComputedStyle(e).visibility === 'visible'; });
    log(label + '面板返回按钮可见', vis);
  }

  // 2. 快捷切换：查找论文 -> 图书馆 -> 文档
  await p.evaluate(() => document.getElementById('nav-search').click()); await wait(120);
  await p.evaluate(() => document.querySelector('#find-panel .panel-quicknav [data-goto="sources-panel"]').click()); await wait(120);
  let s = await p.evaluate(() => ({ lib: !document.getElementById('sources-panel').hidden, find: !document.getElementById('find-panel').hidden, cur: document.querySelector('#sources-panel [data-goto="sources-panel"]').getAttribute('aria-current') }));
  log('快捷切换到图书馆', s.lib && !s.find && s.cur === 'page', JSON.stringify(s));
  await p.evaluate(() => document.querySelector('#sources-panel .panel-quicknav [data-goto="documents-panel"]').click()); await wait(120);
  s = await p.evaluate(() => ({ doc: !document.getElementById('documents-panel').hidden, lib: !document.getElementById('sources-panel').hidden }));
  log('快捷切换到文档', s.doc && !s.lib, JSON.stringify(s));

  // 3. 快捷"工作台"返回主导航
  await p.evaluate(() => document.querySelector('#documents-panel .panel-quicknav [data-goto="main"]').click()); await wait(120);
  s = await p.evaluate(() => ({ detail: document.querySelector('.navigation').classList.contains('detail-open'), nav: getComputedStyle(document.querySelector('.main-links')).display, focus: document.activeElement.id }));
  log('快捷工作台返回主导航', !s.detail && s.nav === 'grid' && s.focus === 'nav-documents', JSON.stringify(s));

  // 4. 文字返回按钮：点击后回主导航并聚焦来源入口
  await p.evaluate(() => document.getElementById('nav-search').click()); await wait(120);
  await p.evaluate(() => document.getElementById('find-back').click()); await wait(120);
  s = await p.evaluate(() => ({ detail: document.querySelector('.navigation').classList.contains('detail-open'), focus: document.activeElement.id }));
  log('文字返回键回主导航并聚焦', !s.detail && s.focus === 'nav-search', JSON.stringify(s));

  // 5. 返回后左侧功能可继续用（再进图书馆）
  await p.evaluate(() => document.getElementById('nav-library').click()); await wait(120);
  s = await p.evaluate(() => !document.getElementById('sources-panel').hidden);
  log('返回后可继续用左侧功能', s);

  // 截图
  await p.evaluate(() => document.getElementById('nav-search').click()); await wait(150);
  await p.screenshot({ path: 'ref/诊断-修复后返回交互.png' });
  console.log('\n结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
