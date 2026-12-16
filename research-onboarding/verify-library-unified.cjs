/* 图书馆统一入口 / 我的文献（含原始文件） / 右侧交互键：真实 Chrome 验证 */
const puppeteer = require('puppeteer-core');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = 'http://127.0.0.1:8765/', CHROME = require('./test-browser.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const log = (n, ok, d) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); ok ? pass++ : fail++; };

(async () => {
  const tmp = path.join(os.tmpdir(), 'zhixu-古籍测试资料.txt');
  fs.writeFileSync(tmp, '凉州贤孝唱词整理稿 · 本地附件测试内容', 'utf8');
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage(); await p.setViewport({ width: 1440, height: 900 });
  const errors = [], misses = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('response', r => { if (r.status() >= 400) misses.push(r.status() + ' ' + r.url()); });
  p.on('console', m => {
    if (m.type() !== 'error') return;
    const url = (m.location() && m.location().url) || '';
    if (/api\/wf\/|favicon/.test(url) || /api\/wf\/|favicon/.test(m.text())) return; // 静态服务无后端代理，属预期
    errors.push(m.text() + ' @ ' + url);
  });
  await p.goto(BASE, { waitUntil: 'networkidle0' });
  await p.evaluate(() => new Promise(resolve => {
    localStorage.clear();
    const req = indexedDB.deleteDatabase('zhixu-local-files');
    req.onsuccess = req.onerror = req.onblocked = () => resolve(true);
  }));
  await p.reload({ waitUntil: 'networkidle0' });
  const pick = i => p.evaluate(i => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[i].checked = true; document.getElementById('next').click(); }, i);
  await pick(1); await pick(2); await p.evaluate(() => document.getElementById('enter').click());
  await p.type('#topic', '图书馆统一验证'); await p.click('#skip-writing');
  await p.waitForSelector('#workspace:not([hidden])');

  // 1. 界面去品牌
  const brand = await p.evaluate(() => {
    const text = document.body.innerText;
    const all = [...document.querySelectorAll('*')].filter(el => !['SCRIPT', 'STYLE'].includes(el.tagName)).map(el => el.textContent || '').join(' ');
    return { text: text.includes('万方'), all: all.includes('万方') };
  });
  log('界面不再出现来源品牌', !brand.text && !brand.all, JSON.stringify(brand));

  // 2. 右侧头部「图书馆」键
  await p.click('#panel-library'); await wait(180);
  let s = await p.evaluate(() => ({
    panel: !document.getElementById('sources-panel').hidden,
    view: document.getElementById('library-all-tab').getAttribute('aria-pressed'),
    chip: document.querySelector('[data-chip=library]').getAttribute('aria-pressed'),
    entry: !!document.getElementById('open-my-library'),
    all: !!document.getElementById('open-global-library'),
  }));
  log('右侧图书馆键接通真实图书馆', s.panel && s.view === 'true' && s.chip === 'true' && s.entry && s.all, JSON.stringify(s));

  // 3. 右侧头部「文档」键
  await p.click('#panel-documents'); await wait(180);
  s = await p.evaluate(() => ({
    panel: !document.getElementById('documents-panel').hidden,
    src: document.getElementById('sources-panel').hidden,
    chip: document.querySelector('[data-chip=document]').getAttribute('aria-pressed'),
    docs: !!document.getElementById('personal-doc-list'),
  }));
  log('右侧文档键接通真实文档', s.panel && s.src && s.chip === 'true' && s.docs, JSON.stringify(s));

  // 4. 资料 chips 连通（用 evaluate 触发，避免右侧视图切换后元素隐藏）
  await p.evaluate(() => document.querySelector('[data-chip=library]').click()); await wait(150);
  log('资料 chip「图书馆」连通', await p.evaluate(() => !document.getElementById('sources-panel').hidden));
  await p.evaluate(() => document.querySelector('[data-chip=document]').click()); await wait(150);
  log('资料 chip「当前文档」连通', await p.evaluate(() => !document.getElementById('documents-panel').hidden && document.getElementById('sources-panel').hidden));
  await p.evaluate(() => document.querySelector('#nav-search').click()); await wait(150);
  s = await p.evaluate(() => ({ find: !document.getElementById('find-panel').hidden, title: document.getElementById('find-title').textContent, note: document.getElementById('find-source-note').textContent }));
  log('文献检索入口可用', s.find && s.title==='文献检索' && !s.note.includes('万方'), JSON.stringify(s));

  // 5. 收录带附件的个人文献（古籍）
  await p.evaluate(() => document.querySelector('#documents-add-material').click());
  await p.waitForSelector('#personal-record-form', { visible: true });
  await p.type('#personal-record-form input[name=title]', '凉州贤孝唱词整理稿');
  await p.select('#personal-record-form select[name=material]', 'ancient');
  await p.type('#personal-record-form textarea[name=note]', '自藏抄本释文，待核对版本。');
  const input = await p.$('#personal-files');
  await input.uploadFile(tmp);
  await p.evaluate(() => document.getElementById('personal-record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await wait(700);
  const stored = await p.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('zhixu-workspace-v1') || '{}');
    const r = (st.library || [])[0];
    return r ? { title: r.title, sourceType: r.sourceType, material: r.material, note: r.note, attachments: (r.attachments || []).length, availability: r.availability, origin: r.origin } : null;
  });
  log('我的文献连原始文件收录且不自动标为全文', !!stored && stored.title === '凉州贤孝唱词整理稿' && stored.sourceType === 'personal' && stored.material === 'ancient' && (stored.note || '').includes('自藏抄本') && stored.attachments === 1 && stored.availability === 'citation', JSON.stringify(stored));
  const blobOk = await p.evaluate(() => new Promise(resolve => {
    const req = indexedDB.open('zhixu-local-files', 1);
    req.onsuccess = () => {
      const db = req.result, t = db.transaction('files', 'readonly'), all = t.objectStore('files').getAll();
      all.onsuccess = () => resolve(all.result.length === 1 && !!all.result[0].blob && all.result[0].name.includes('古籍'));
      all.onerror = () => resolve(false);
    };
    req.onerror = () => resolve(false);
  }));
  log('原始文件真实写入本地文件库', blobOk);

  // 6. 我的文献视图 + 文档面板联动
  await p.click('#my-library-tab'); await wait(150);
  s = await p.evaluate(() => ({ count: document.getElementById('my-library-count').textContent.trim(), cards: document.querySelectorAll('#record-list .record').length, text: document.getElementById('record-list').textContent }));
  log('「我的文献」视图显示自建资料', s.count === '1' && s.cards === 1 && s.text.includes('古籍') && s.text.includes('原始文件'), JSON.stringify(s));
  await p.evaluate(() => document.getElementById('nav-documents').click()); await wait(150);
  s = await p.evaluate(() => ({ rows: document.querySelectorAll('#personal-doc-list [data-personal-doc]').length, text: document.getElementById('personal-doc-list').textContent }));
  log('文档面板「我的资料」同步列出', s.rows === 1 && s.text.includes('凉州贤孝唱词整理稿'), JSON.stringify(s));

  // 7. 详情可打开 / 下载原始文件
  await p.evaluate(() => document.querySelector('#personal-doc-list [data-personal-doc]').click());
  await p.waitForSelector('#dialog[open]'); await wait(120);
  s = await p.evaluate(() => ({ open: document.querySelectorAll('#dialog-content [data-attach-open]').length, download: document.querySelectorAll('#dialog-content [data-attach-download]').length, note: document.getElementById('dialog-content').textContent.includes('自藏抄本') }));
  log('资料详情可打开/下载原始文件', s.open === 1 && s.download === 1 && s.note, JSON.stringify(s));
  await p.evaluate(() => document.getElementById('dialog').close());

  // 8. 检索归并 + 刷新持久化
  await p.evaluate(() => document.getElementById('nav-search').click()); await wait(120);
  s = await p.evaluate(() => ({ batch: document.getElementById('find-add-all').textContent, jump: !!document.getElementById('find-to-library'), scope: document.querySelector('.library-scope-note').textContent }));
  log('检索作为图书馆途径而非独立数据库', s.batch.includes('图书馆') && s.jump && s.scope.includes('图书馆'), JSON.stringify(s));
  await p.reload({ waitUntil: 'networkidle0' }); await wait(250);
  s = await p.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('zhixu-workspace-v1') || '{}');
    return { count: (st.library || []).length, attachments: (((st.library || [])[0] || {}).attachments || []).length, tab: !!document.getElementById('my-library-tab') };
  });
  log('刷新后自建资料与附件索引仍在', s.count === 1 && s.attachments === 1 && s.tab, JSON.stringify(s));

  log('控制台无错误', errors.length === 0, errors.join(' | '));
  console.log('HTTP 4xx/5xx: ' + (misses.length ? misses.join(' | ') : '无'));
  console.log('\n结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  await b.close();
  try { fs.unlinkSync(tmp); } catch (_) {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
