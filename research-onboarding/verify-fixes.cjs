/* 验证三项修复：1) favicon 无 404  2) 行内格式导出保留  3) GB/T 7714 / APA 7th 引用格式由设置驱动
 * 用本机 Chrome，隔离数据，不改 dist 源码。 */
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');

const CHROME = require('./test-browser.cjs');
const DOWNLOAD = path.resolve(__dirname, 'verify-downloads');
if (!fs.existsSync(DOWNLOAD)) fs.mkdirSync(DOWNLOAD);

let passCount = 0, failCount = 0;
const log = (n, ok, msg) => { ok ? passCount++ : failCount++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}: ${msg}`); };

function parseDocx(file) {
  const b = fs.readFileSync(file);
  let off = 0, xml = '';
  while (off + 30 <= b.length && b.readUInt32LE(off) === 0x04034b50) {
    const m = b.readUInt16LE(off + 8), cs = b.readUInt32LE(off + 18);
    const nl = b.readUInt16LE(off + 26), el = b.readUInt16LE(off + 28);
    const name = b.subarray(off + 30, off + 30 + nl).toString();
    const data = b.subarray(off + 30 + nl + el, off + 30 + nl + el + cs);
    if (name === 'word/document.xml') xml = m === 8 ? zlib.inflateRawSync(data).toString() : data.toString();
    off = off + 30 + nl + el + cs;
  }
  const paras = (xml.match(/<w:p>[\s\S]*?<\/w:p>/g) || []).map(pp => {
    const sm = pp.match(/w:pStyle w:val="([^"]+)"/);
    const runs = [...pp.matchAll(/<w:r>([\s\S]*?)<\/w:r>/g)].map(m => {
      const rpr = m[1].match(/<w:rPr>([\s\S]*?)<\/w:rPr>/);
      const texts = [...m[1].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map(x => x[1]).join('');
      return { text: texts, fmt: rpr ? rpr[1] : '' };
    });
    return { style: sm ? sm[1] : 'Normal', runs };
  });
  return { xml, paras };
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const bad = [];
  // /api/wf/* 是万方代理（B 线）接口；纯静态 8765 服务下未配置属预期，不计入 A 类错误
  page.on('response', r => { if (r.status() >= 400 && !r.url().includes('/api/wf/')) bad.push(`${r.status()} ${r.url()}`); });
  page.on('pageerror', e => bad.push('PAGEERROR: ' + e.message));
  const client = await page.target().createCDPSession();
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOAD });
  await page.goto('http://127.0.0.1:8765/', { waitUntil: 'networkidle0' });

  // 修复 1：favicon
  const faviconStatus = await page.evaluate(() => fetch('icons/favicon.svg').then(r => r.status));
  log('favicon 文件可访问', faviconStatus === 200, `HTTP ${faviconStatus}`);
  const faviconDeclared = await page.$eval('link[rel=icon]', e => e.getAttribute('href'));
  log('favicon 已声明', faviconDeclared === 'icons/favicon.svg', faviconDeclared);

  // 建项目（不选引用偏好，用默认 GB/T 7714）
  await page.evaluate(() => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[1].checked = true; document.getElementById('next').click(); });
  await page.evaluate(() => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[1].checked = true; document.getElementById('next').click(); document.getElementById('enter').click(); });
  await page.type('#topic', '引用格式与行内格式验证');
  await page.click('#proceed'); await new Promise(r => setTimeout(r, 80));
  await page.click('#proceed'); await new Promise(r => setTimeout(r, 80));
  await page.click('#setup-screen input[name=mode]'); await page.click('#proceed');
  await new Promise(r => setTimeout(r, 150));

  // 录一条期刊题录：选类型 J
  await page.evaluate(() => document.getElementById('show-library').click());
  await new Promise(r => setTimeout(r, 100));
  await page.evaluate(() => document.getElementById('add-record').click());
  await page.waitForSelector('#record-form', { visible: true });
  await page.type('#record-form [name=title]', '人工智能辅助写作研究');
  await page.select('#record-form [name=type]', 'J');
  await page.type('#record-form [name=author]', '王五');
  await page.type('#record-form [name=year]', '2025');
  await page.type('#record-form [name=source]', '现代教育技术');
  await page.type('#record-form [name=doi]', '10.5555/test.2025.01');
  await page.evaluate(() => document.getElementById('record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await new Promise(r => setTimeout(r, 150));

  // 写正文：含加粗、斜体、下划线、删除线
  await page.evaluate(() => {
    const ed = document.getElementById('editor');
    const first = ed.querySelector('p');
    first.innerHTML = '这是<strong>加粗文本</strong>，这是<em>斜体文本</em>，这是<u>下划线文本</u>，这是<s>删除线文本</s>。';
    first.dispatchEvent(new Event('input', { bubbles: true }));
    ed.focus();
    const r = document.createRange();
    r.selectNodeContents(first); r.collapse(false);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.evaluate(() => document.querySelector('#record-list [data-insert]').click());
  await new Promise(r => setTimeout(r, 150));

  // 修复 3：GB/T 7714 格式（文末，需在插入引用后检查）
  const gbtRef = await page.$eval('#references li', e => e.textContent);
  console.log('  GB/T 引用条目:', gbtRef);
  log('GB/T 7714 类型标识', /\[J\]/.test(gbtRef), gbtRef.includes('[J]') ? '含 [J]' : '缺失');
  log('GB/T 7714 年份位置', /, 2025\./.test(gbtRef), '来源, 年. 格式');
  log('GB/T 7714 DOI 格式', /DOI:10\.5555/.test(gbtRef), 'DOI:xxx. 格式');

  // 导出第一次（GB/T）
  for (const f of fs.readdirSync(DOWNLOAD)) if (/引用格式与行内格式验证.*\.docx/.test(f)) fs.unlinkSync(path.join(DOWNLOAD, f));
  await page.evaluate(() => document.getElementById('export').click());
  await new Promise(r => setTimeout(r, 1200));
  let file = fs.readdirSync(DOWNLOAD).find(f => /引用格式与行内格式验证.*\.docx/.test(f));
  log('导出文件生成', !!file, file || '未生成');
  if (file) {
    const d = parseDocx(path.join(DOWNLOAD, file));
    const body = d.paras.find(p => p.style === 'Normal' && p.runs.some(r => r.text.includes('加粗文本')));
    const fmtOf = kw => body && body.runs.find(r => r.text.includes(kw));
    log('导出保留加粗', !!(fmtOf('加粗文本') && fmtOf('加粗文本').fmt.includes('<w:b/>')), fmtOf('加粗文本') ? fmtOf('加粗文本').fmt : '无');
    log('导出保留斜体', !!(fmtOf('斜体文本') && fmtOf('斜体文本').fmt.includes('<w:i/>')), fmtOf('斜体文本') ? fmtOf('斜体文本').fmt : '无');
    log('导出保留下划线', !!(fmtOf('下划线文本') && fmtOf('下划线文本').fmt.includes('<w:u ')), fmtOf('下划线文本') ? fmtOf('下划线文本').fmt : '无');
    log('导出保留删除线', !!(fmtOf('删除线文本') && fmtOf('删除线文本').fmt.includes('<w:strike/>')), fmtOf('删除线文本') ? fmtOf('删除线文本').fmt : '无');
    const refPara = d.paras.find(p => p.runs.some(r => r.text.includes('[J]')));
    log('导出含 GB/T 引用', !!refPara, refPara ? refPara.runs.map(r => r.text).join('') : '无');
  }

  // 修复 3：切到 APA 7th
  await page.evaluate(() => document.getElementById('rename-project').click());
  await page.waitForSelector('#cite-style-edit', { visible: true });
  await page.select('#cite-style-edit', 'APA 7th');
  await page.evaluate(() => document.getElementById('confirm-name').click());
  await new Promise(r => setTimeout(r, 150));
  const apaRef = await page.$eval('#references li', e => e.textContent);
  console.log('  APA 引用条目:', apaRef);
  log('APA 7th 年份括号', /\(\d{4}\)/.test(apaRef), '含 (2025)');
  log('APA 7th DOI 链接', /https:\/\/doi\.org\//.test(apaRef), '含 https://doi.org/');

  // 切回 GB/T 验证可逆
  await page.evaluate(() => document.getElementById('rename-project').click());
  await page.waitForSelector('#cite-style-edit', { visible: true });
  await page.select('#cite-style-edit', 'GB/T 7714');
  await page.evaluate(() => document.getElementById('confirm-name').click());
  await new Promise(r => setTimeout(r, 150));
  const backRef = await page.$eval('#references li', e => e.textContent);
  log('格式切换可逆', /\[J\]/.test(backRef), backRef.slice(0, 60));

  log('无 4xx 或运行时错误', bad.length === 0, bad.length ? bad.slice(0, 3).join(' | ') : '无');

  await browser.close();
  console.log(`\n合计 PASS=${passCount} FAIL=${failCount}`);
  if (failCount) process.exitCode = 1;
})().catch(e => { console.error('失败:', e); process.exitCode = 1; });
