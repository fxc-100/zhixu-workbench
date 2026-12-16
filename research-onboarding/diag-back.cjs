const puppeteer = require('puppeteer-core');
const BASE = 'http://127.0.0.1:8765/';
const CHROME = require('./test-browser.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  p.on('pageerror', e => console.log('PAGEERR:', e.message));
  await p.goto(BASE, { waitUntil: 'networkidle0' });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'networkidle0' });
  const pick = i => p.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); }, i);
  await pick(1); await pick(2);
  await p.evaluate(() => document.getElementById('enter').click());
  await p.type('#topic', '返回按钮诊断'); await p.click('#proceed'); await wait(80);
  await p.click('#proceed'); await wait(80);
  await p.click('#setup-screen input[name=mode]'); await p.click('#proceed'); await wait(250);

  for (const [nav, back, panel] of [['nav-documents','documents-back','documents-panel'],['nav-library','sources-back','sources-panel'],['nav-search','find-back','find-panel']]) {
    await p.evaluate(id => document.getElementById(id).click(), nav); await wait(150);
    const info = await p.evaluate(([back, panel]) => {
      const bb = document.getElementById(back), pn = document.getElementById(panel);
      const r = bb.getBoundingClientRect(), cs = getComputedStyle(bb);
      const nav = document.querySelector('.main-links');
      return {
        backRect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        backDisplay: cs.display, backVisibility: cs.visibility, backOpacity: cs.opacity,
        backHTML: bb.innerHTML, backText: bb.textContent,
        panelHidden: pn.hidden, navDisplay: getComputedStyle(nav).display,
        detailOpen: document.querySelector('.navigation').classList.contains('detail-open'),
        iconMask: getComputedStyle(bb.querySelector('.ui-icon')).maskImage,
      };
    }, [back, panel]);
    console.log('\n===' + nav + '===');
    console.log(JSON.stringify(info, null, 1));
    if (nav === 'nav-search') await p.screenshot({ path: 'ref/诊断-查找论文面板.png' });
    // 点击返回
    await p.evaluate(id => document.getElementById(id).click(), back); await wait(150);
    const after = await p.evaluate(() => ({
      detailOpen: document.querySelector('.navigation').classList.contains('detail-open'),
      navDisplay: getComputedStyle(document.querySelector('.main-links')).display,
      anyPanelVisible: ['documents-panel','sources-panel','find-panel'].some(id => !document.getElementById(id).hidden),
    }));
    console.log('点击返回后:', JSON.stringify(after));
  }
  await b.close();
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
