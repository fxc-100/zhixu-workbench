/* 长文档 + 学校规范导出合规测试
 * 依据：湖南科技大学研究生学位论文撰写规范（ref/学校论文规范文本.txt）
 * 流程：真实 Chrome 建项目 -> 注入长文档(多章节/引用/行内格式) -> 导出 -> 解包 docx
 *       -> 逐项对照规范，输出合规/不合规清单
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');

const appRoot = path.resolve(__dirname, '../论文写作工作台-HTML版');
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
function startStaticServer() {
  const srv = http.createServer((req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(appRoot, route === '/' ? 'index.html' : '.' + route);
    if (!file.startsWith(appRoot + path.sep) && file !== appRoot) return res.writeHead(404).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.setHeader('Content-Type', mimeTypes[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` })));
}

const CHROME = require('./test-browser.cjs');
const DOWNLOAD = path.resolve(__dirname, 'verify-downloads');
if (!fs.existsSync(DOWNLOAD)) fs.mkdirSync(DOWNLOAD);

const results = [];
const check = (id, ok, actual, expected) => {
  results.push({ id, ok, actual, expected });
  console.log(`${ok ? '合规' : '不符'} | ${id}\n    实际: ${actual}\n    要求: ${expected}`);
};

function unzipDocx(file) {
  const b = fs.readFileSync(file);
  let off = 0;
  const files = {};
  while (off + 30 <= b.length && b.readUInt32LE(off) === 0x04034b50) {
    const m = b.readUInt16LE(off + 8), cs = b.readUInt32LE(off + 18);
    const nl = b.readUInt16LE(off + 26), el = b.readUInt16LE(off + 28);
    const name = b.subarray(off + 30, off + 30 + nl).toString();
    const data = b.subarray(off + 30 + nl + el, off + 30 + nl + el + cs);
    files[name] = m === 8 ? zlib.inflateRawSync(data).toString() : data.toString();
    off = off + 30 + nl + el + cs;
  }
  return files;
}

(async () => {
  const hosted = process.env.WORKBENCH_TEST_URL ? { srv: null, url: process.env.WORKBENCH_TEST_URL } : await startStaticServer();
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setViewport({ width: 1440, height: 900 });
  const client = await page.target().createCDPSession();
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOAD });
  await page.goto(hosted.url, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });

  // 建项目：空白文档
  await page.evaluate(() => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[1].checked = true; document.getElementById('next').click(); });
  await page.evaluate(() => { const r = document.querySelectorAll('#onboarding input[name=choice]'); r[1].checked = true; document.getElementById('next').click(); document.getElementById('existing').click(); });
  await page.type('#topic', '长文档学校规范合规测试');
  await page.click('#proceed'); await new Promise(r => setTimeout(r, 80));
  await page.click('#proceed');
  await new Promise(r => setTimeout(r, 150));

  // 录两条题录
  await page.click('#nav-chat');
  await page.evaluate(() => document.getElementById('show-library').click());
  await new Promise(r => setTimeout(r, 100));
  const addRecord = async (title, type, author, year, source) => {
    await page.evaluate(() => document.getElementById('add-record').click());
    await page.waitForSelector('#record-form', { visible: true });
    await page.type('#record-form [name=title]', title);
    await page.select('#record-form [name=type]', type);
    await page.type('#record-form [name=author]', author);
    await page.type('#record-form [name=year]', year);
    await page.type('#record-form [name=source]', source);
    await page.evaluate(() => document.getElementById('record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await new Promise(r => setTimeout(r, 100));
  };
  await addRecord('生成式人工智能赋能教育的路径研究', 'J', '王五', '2025', '现代教育技术');
  await addRecord('大学生自主学习能力研究', 'D', '李四', '2023', '湖南科技大学');

  // 切换到学校排版规范
  await page.evaluate(() => document.getElementById('rename-project').click());
  await page.waitForSelector('#layout-edit', { visible: true });
  await page.select('#layout-edit', 'hnu');
  await page.evaluate(() => document.getElementById('confirm-name').click());
  await new Promise(r => setTimeout(r, 150));

  // 注入长文档：5 章 + 每章多段 + 引用 + 行内格式
  const paragraph = '随着生成式人工智能技术的快速发展，其在教育领域的应用日益广泛。已有研究表明，智能工具能够在一定程度上支持学生的个性化学习与自主学习能力的提升。然而，现有研究对于<strong>作用机制</strong>与<em>边界条件</em>的讨论仍不充分，这为本研究提供了进一步探索的空间。';
  await page.evaluate((para) => {
    const ed = document.getElementById('editor');
    let html = '';
    const chapters = ['绪论', '文献综述', '研究设计', '结果与分析', '结论'];
    chapters.forEach((c, i) => {
      html += `<h2>${i + 1} ${c}</h2>`;
      for (let j = 0; j < 12; j++) html += `<p>${para}</p>`;
    });
    ed.innerHTML = html;
    // 排版用例使用已引用的正文样本。实际 PDF 取证与插入交互由 verify-manuscript-citation-flow 覆盖。
    const ids = [...document.querySelectorAll('#record-list [data-insert]')].map(btn => btn.dataset.insert);
    if (ids.length !== 2 || new Set(ids).size !== 2) throw new Error('学校排版样本需要两条不同的题录');
    ids.forEach((id, i) => {
      const marker = document.createElement('span');
      marker.dataset.cite = id;
      marker.dataset.verify = 'exists';
      marker.contentEditable = 'false';
      marker.textContent = '[' + (i + 1) + ']';
      ed.querySelectorAll('p')[i].append(marker);
    });
    ed.dispatchEvent(new Event('input', { bubbles: true }));
  }, paragraph);
  await page.waitForFunction(() => document.querySelectorAll('#references li').length === 2, { timeout: 5000 });

  const refs = await page.$$eval('#references li', els => els.map(e => e.textContent));
  const chars = await page.$eval('#character-count', e => e.textContent);
  console.log(`长文档: 5 章 × 12 段, ${chars}, 参考文献 ${refs.length} 条`);
  console.log('引用样例:', refs[0]);

  // 导出
  for (const f of fs.readdirSync(DOWNLOAD)) if (f.includes('长文档学校规范合规测试')) fs.unlinkSync(path.join(DOWNLOAD, f));
  await page.evaluate(() => document.getElementById('export').click());
  await page.waitForSelector('#export-gap-confirm', { visible: true, timeout: 5000 });
  await page.click('#export-gap-confirm');
  await new Promise(r => setTimeout(r, 1500));
  const file = fs.readdirSync(DOWNLOAD).find(f => f.includes('长文档学校规范合规测试') && f.endsWith('.docx'));
  if (!file) { console.error('导出失败'); await browser.close(); process.exit(1); }
  const docx = unzipDocx(path.join(DOWNLOAD, file));
  const docXml = docx['word/document.xml'];
  const stylesXml = docx['word/styles.xml'] || '';
  console.log(`导出文件: ${file}, ${fs.statSync(path.join(DOWNLOAD, file)).size} 字节`);

  // === 对照学校规范逐项检查 ===
  // 1. 页面 A4 + 页边距
  const pgSz = docXml.match(/<w:pgSz[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/);
  const a4Ok = pgSz && Math.abs(+pgSz[1] - 11906) < 50 && Math.abs(+pgSz[2] - 16838) < 50;
  check('页面 A4 (210×297mm)', !!a4Ok, pgSz ? `${pgSz[1]}×${pgSz[2]} twips` : '未找到 pgSz', '11906×16838 twips (A4)');
  const pgMar = docXml.match(/<w:pgMar[^>]*top="(\d+)"[^>]*right="(\d+)"[^>]*bottom="(\d+)"[^>]*left="(\d+)"/);
  const mm = t => Math.round(+t / 1440 * 25.4);
  check('页边距 上下30mm/左右25mm',
    pgMar && mm(pgMar[1]) === 30 && mm(pgMar[3]) === 30 && mm(pgMar[2]) === 25 && mm(pgMar[4]) === 25,
    pgMar ? `上${mm(pgMar[1])}mm 下${mm(pgMar[3])}mm 左${mm(pgMar[4])}mm 右${mm(pgMar[2])}mm` : '未找到 pgMar',
    '上下30mm、左右25mm');

  // 2. 正文字号 小四 = 12pt = w:sz 24
  const normalSz = stylesXml.match(/<w:rPrDefault>[\s\S]*?<w:sz w:val="(\d+)"/);
  check('正文字号 小四(12pt)', normalSz && +normalSz[1] === 24,
    normalSz ? `w:sz=${normalSz[1]} (${+normalSz[1] / 2}pt)` : '未找到',
    'w:sz=24 (12pt / 小四)');

  // 3. 正文字体 宋体
  const eastAsia = stylesXml.match(/w:eastAsia="([^"]+)"/);
  check('正文中文字体 宋体', !!eastAsia && eastAsia[1] === 'SimSun',
    eastAsia ? eastAsia[1] : '未找到', 'SimSun (宋体)');

  // 4. 行距 1.25 倍 = 300 twips (240×1.25)
  const line = stylesXml.match(/<w:spacing[^>]*w:line="(\d+)"/);
  check('正文行距 1.25 倍', line && +line[1] === 300,
    line ? `w:line=${line[1]} (${(+line[1] / 240).toFixed(2)}倍)` : '未找到',
    'w:line=300 (1.25倍)');

  // 5. 章标题 小二(18pt) 宋体加粗 = w:sz 36 + w:b
  const h1style = stylesXml.match(/w:styleId="Heading1"[\s\S]*?<\/w:style>/);
  const h1sz = h1style && h1style[0].match(/<w:sz w:val="(\d+)"/);
  check('章标题 小二(18pt)加粗', h1sz && +h1sz[1] === 36 && /<w:b\/>/.test(h1style[0]),
    h1sz ? `w:sz=${h1sz[1]} (${+h1sz[1] / 2}pt), 加粗=${/<w:b\/>/.test(h1style[0])}` : '未找到',
    'w:sz=36 (18pt / 小二) + 加粗');

  // 6. 节标题 小三(15pt) = w:sz 30
  const h2style = stylesXml.match(/w:styleId="Heading2"[\s\S]*?<\/w:style>/);
  const h2sz = h2style && h2style[0].match(/<w:sz w:val="(\d+)"/);
  check('节标题 小三(15pt)加粗', h2sz && +h2sz[1] === 30 && /<w:b\/>/.test(h2style[0]),
    h2sz ? `w:sz=${h2sz[1]} (${+h2sz[1] / 2}pt)` : '未找到',
    'w:sz=30 (15pt / 小三) + 加粗');

  // 7. 文内引用标注置于右上角（上标 vertAlign superscript）
  const citeSup = (docXml.match(/<w:vertAlign w:val="superscript"/g) || []).length === 2;
  check('引用标注右上角(上标)', citeSup,
    citeSup ? '含 w:vertAlign superscript' : '引用为普通文本，未上标',
    '小5号 Times New Roman 上标，置于最末句右上角');

  // 8. 参考文献条目末尾不加结束符
  const refParas = (docXml.match(/<w:p>[\s\S]*?<\/w:p>/g) || [])
    .filter(pp => pp.includes('<w:pStyle w:val="Reference"'))
    .map(pp => [...pp.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map(m => m[1]).join(''))
    .filter(t => /^\[\d\]/.test(t.trim()));
  const endsWithPeriod = refParas.some(t => /\.$|。$/.test(t.trim()));
  check('参考文献条目末尾不加结束符', !endsWithPeriod && refParas.length === 2,
    refParas.length ? refParas.map(t => t.trim().slice(-25)).join('、') : '未找到参考文献条目',
    '条目最后不加结束符');

  // 9. 参考文献字号 小五(9pt) = w:sz 18
  const refStyle = stylesXml.match(/w:styleId="Reference"[\s\S]*?<\/w:style>/)?.[0] || '';
  const hasSmallFive = /w:sz w:val="18"/.test(refStyle) && /w:eastAsia="SimSun"/.test(refStyle);
  check('参考文献 小五(9pt)宋体', hasSmallFive,
    hasSmallFive ? '存在 w:sz=18 样式' : '参考文献使用正文小四，无独立小五样式',
    'w:sz=18 (9pt / 小五) 宋体');

  // 10. 半角标点 + 空格
  const halfWidth = refParas.length === 2 && refParas.every(t => !/[，。；：（）]/.test(t));
  check('参考文献半角标点', halfWidth,
    refParas[0] || '无',
    '半角标点符号 + 空格');

  const passCount = results.filter(r => r.ok).length;
  console.log(`\n=== 规范合规汇总: ${passCount}/${results.length} 项合规 ===`);
  console.log('输出报告: ref/学校规范合规报告.md');

  const report = ['# 学校论文规范导出合规报告', '',
    `> 测试日期：${new Date().toISOString().slice(0, 10)}`,
    '> 依据：湖南科技大学研究生学位论文撰写规范（见 `学校论文规范文本.txt`）',
    `> 测试文档：长文档（5 章 × 12 段），导出文件 ${file}`, '',
    '| 检查项 | 结果 | 实际 | 要求 |', '| --- | --- | --- | --- |',
    ...results.map(r => `| ${r.id} | ${r.ok ? '合规' : '不符'} | ${r.actual} | ${r.expected} |`),
    '', `合规 ${passCount}/${results.length}。`,
    '', '## 说明', '',
    '本报告基于导出 docx 的 OOXML 结构检查，不等于在 Word 中实际打开后的排版验收。',
    '页眉页脚、封面、目录、图表公式等前置/后置部分不在当前原型导出范围内，未纳入检查。'];
  fs.writeFileSync(path.join(__dirname, 'ref', '学校规范合规报告.md'), report.join('\n'), 'utf8');
  if (pageErrors.length) throw new Error(pageErrors.join('\n'));
  if (passCount !== results.length) throw new Error('学校规范检查未全部通过');

  } finally {
    await browser.close();
    hosted.srv?.close();
  }
})().catch(e => { console.error('失败:', e); process.exitCode = 1; });
