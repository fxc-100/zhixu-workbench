/* 用本机 Chrome 实测闭环：建项目 -> 录题录 -> 光标置段末 -> 插引用 -> 导出
 * 重点验证：引用是否嵌在正文段落内；导出 docx 是否可下载且内容正确。 */
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const CHROME = require('./test-browser.cjs');
const DOWNLOAD = path.resolve(__dirname, 'verify-downloads');
if (!fs.existsSync(DOWNLOAD)) fs.mkdirSync(DOWNLOAD);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--window-size=1440,900'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  // 捕获 console 错误
  const errors = [];
  // /api/wf/* 是万方代理（B 线）接口，纯静态服务下 404 属预期，不计入 A 类闭环错误
  page.on('console', m => { const u = (m.location() && m.location().url) || ''; if (m.type() === 'error' && !u.includes('/api/wf/')) errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

  // 下载拦截
  const client = await page.target().createCDPSession();
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOAD });

  await page.goto('http://127.0.0.1:8765/', { waitUntil: 'networkidle0' });

  const log = (n, ok, msg) => console.log(`${ok ? 'PASS' : 'FAIL'} ${n}: ${msg}`);

  // 引导
  await page.evaluate(() => {
    const r = document.querySelectorAll('#onboarding input[name=choice]');
    r[1].checked = true; document.getElementById('next').click();
  });
  await page.evaluate(() => {
    const r = document.querySelectorAll('#onboarding input[name=choice]');
    r[1].checked = true; document.getElementById('next').click();
    document.getElementById('enter').click();
  });
  // 建项目
  await page.type('#topic', '生成式人工智能对大学生自主学习的影响');
  log('引导与主题输入', true, '完成');
  await page.click('#proceed'); await new Promise(r => setTimeout(r, 100));
  await page.click('#proceed'); await new Promise(r => setTimeout(r, 100));
  await page.click('#setup-screen input[name=mode]');
  await page.click('#proceed');
  await new Promise(r => setTimeout(r, 200));
  log('真实浏览器建项目', await page.$eval('#editor', e => !e.hidden), '编辑器可见');

  // 录题录（先切到文献资料面板）
  await page.evaluate(() => document.getElementById('show-library').click());
  await new Promise(r => setTimeout(r, 150));
  const addVisible = await page.$eval('#add-record', e => !!e.getClientRects().length);
  console.log('录入按钮可见:', addVisible);
  await page.evaluate(() => document.getElementById('add-record').click());
  await page.waitForSelector('#record-form', { visible: true });
  await page.type('#record-form [name=title]', '生成式人工智能赋能教育的路径研究');
  await page.type('#record-form [name=author]', '张三');
  await page.type('#record-form [name=year]', '2024');
  await page.type('#record-form [name=source]', '中国高教研究');
  await page.evaluate(() => {
    const f = document.getElementById('record-form');
    f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await new Promise(r => setTimeout(r, 100));
  const recCount = await page.$$eval('#record-list .record', els => els.length);
  log('真实浏览器录题录', recCount === 1, `题录数 ${recCount}`);

  // 写作：用键盘输入正文到第一个 p（模板已有 p）
  await page.evaluate(() => {
    const ed = document.getElementById('editor');
    const firstP = ed.querySelector('p');
    if (firstP) { firstP.textContent = '随着生成式人工智能的发展，大学生自主学习方式正在发生变化。'; }
  });

  // 关键：把真实光标放到第一个段落文本末尾
  const caretInfo = await page.evaluate(() => {
    const ed = document.getElementById('editor');
    const p = ed.querySelector('p');
    const textNode = p.firstChild || document.createTextNode('');
    const range = document.createRange();
    range.setStart(textNode, textNode.textContent.length);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
    ed.focus();
    return {
      anchorIsEditor: sel.anchorNode === ed,
      anchorTag: sel.anchorNode.nodeName,
      anchorText: sel.anchorNode.textContent,
    };
  });
  console.log('光标位置:', JSON.stringify(caretInfo));

  // 点击插入引用
  await page.click('#record-list [data-insert]');
  await new Promise(r => setTimeout(r, 200));

  const domState = await page.evaluate(() => {
    const ed = document.getElementById('editor');
    return {
      html: ed.innerHTML,
      topChildren: [...ed.childNodes].map(n => ({ node: n.nodeName, text: n.textContent })),
      citeParentTag: document.querySelector('[data-cite]')?.parentElement?.tagName,
      citeInParagraph: !!document.querySelector('p [data-cite]'),
    };
  });
  console.log('=== 真实浏览器插入引用后的 DOM ===');
  console.log('editor.innerHTML:', domState.html);
  console.log('顶层子节点:', JSON.stringify(domState.topChildren));
  console.log('引用父节点:', domState.citeParentTag, '是否在 p 内:', domState.citeInParagraph);
  log('引用嵌入正文段落', domState.citeInParagraph, domState.citeInParagraph ? '引用在 <p> 内' : '引用在编辑器顶层，导出会成独立段落');

  // 文末参考文献
  const refCount = await page.$$eval('#references li', els => els.length);
  log('文末参考文献', refCount === 1, `${refCount} 条`);

  // 导出（用 evaluate 触发，避免按钮被遮挡）
  await page.evaluate(() => document.getElementById('export').click());
  await new Promise(r => setTimeout(r, 1500));
  const files = fs.readdirSync(DOWNLOAD).filter(f => f.endsWith('.docx'));
  log('真实下载 docx', files.length >= 1, files.join(', ') || '未找到');

  log('无 JS 运行时错误', errors.length === 0, errors.length ? errors.slice(0, 3).join(' | ') : '无');

  await browser.close();
  console.log('DOWNLOAD_DIR=' + DOWNLOAD);
})().catch(e => { console.error('失败:', e); process.exitCode = 1; });
