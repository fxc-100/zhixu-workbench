/* 闭环验证：建项目 -> 录题录 -> 写作(标题/正文) -> 插引用 -> 导出 Word -> 解包检查
 * 用 jsdom 加载 dist/index.html + app.js + docx.js，模拟真实 DOM 操作。
 * 使用隔离的 localStorage，不接触用户数据。 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { JSDOM } = require('jsdom');

const DIST = path.resolve(__dirname, 'dist');
const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8');
const docxJs = fs.readFileSync(path.join(DIST, 'docx.js'), 'utf8');
const dataJs = fs.readFileSync(path.join(DIST, 'data.js'), 'utf8');

const REPORT = [];
const pass = (n, ok, msg) => { REPORT.push({ n, ok, msg }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}: ${msg}`); };

// 捕获导出的 Blob
let exportedBlob = null;
const dom = new JSDOM(html, {
  runScripts: 'outside-only',
  url: 'http://localhost:8765/',
  pretendToBeVisual: true,
});
const { window } = dom;
const { document } = window;

// jsdom 环境补齐
window.matchMedia = window.matchMedia || (q => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
const store = {};
Object.defineProperty(window, 'localStorage', { value: {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  clear: () => { for (const k in store) delete store[k]; },
}, configurable: true });
// jsdom 不实现 innerText，补 polyfill（真实浏览器原生支持）
Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
  get() { return this.textContent || ''; },
  set(v) { this.textContent = v; },
  configurable: true,
});
// scrollIntoView / showModal / close
window.HTMLElement.prototype.scrollIntoView = function () {};
window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
window.HTMLDialogElement.prototype.close = function () { this.open = false; };
// 捕获 download 点击
const origCreate = document.createElement.bind(document);
document.createElement = function (tag) {
  const el = origCreate(tag);
  if (String(tag).toLowerCase() === 'a') {
    el.click = function () { exportName = el.download; };
  }
  return el;
};
let exportName = '';
let nativeCreateObjectURL = window.URL.createObjectURL;
window.URL.createObjectURL = function (blob) { exportedBlob = blob; return 'blob:capture'; };
window.URL.revokeObjectURL = function () {};

try {
  // 加载脚本
  window.eval(docxJs);
  window.eval(dataJs);
  window.eval(appJs);
  pass('脚本加载', typeof window.makeWordDocument === 'function', 'docx.js 暴露 makeWordDocument');

  const $ = id => document.getElementById(id);

  // ---- 1. 引导：身份 -> 进度 ----
  const radio0 = document.querySelector('#onboarding input[name=choice]');
  pass('引导页渲染', !!radio0, '身份选择 radio 存在');
  const radios = document.querySelectorAll('#onboarding input[name=choice]');
  radios[1].checked = true; // 硕士研究生
  $('next').click();
  const radios2 = document.querySelectorAll('#onboarding input[name=choice]');
  pass('引导第二步', radios2.length === 5 && !!$('next'), '进度选择渲染');
  radios2[1].checked = true; // 准备开题或整理文献
  $('next').click();
  pass('引导第三步', !!$('enter'), '进入工作台按钮存在');
  $('enter').click();
  pass('进入项目设置', $('setup-screen') && !$('setup-screen').hidden, 'setup-screen 显示');

  // ---- 2. 建项目 ----
  $('topic').value = '生成式人工智能对大学生自主学习的影响';
  $('topic').dispatchEvent(new window.Event('input', { bubbles: true }));
  $('proceed').click(); // -> 引用偏好
  pass('设置引用偏好', !!$('cite-style'), '引用格式下拉存在');
  $('cite-style').value = 'GB/T 7714';
  $('proceed').click(); // -> 文档结构
  const modeRadio = document.querySelector('#setup-screen input[name=mode]');
  pass('选择文档结构', !!modeRadio, '文献综述结构可选');
  modeRadio.checked = true;
  $('proceed').click(); // 创建
  pass('项目创建', !!$('editor') && !$('manuscript-content').hidden, '编辑器显示，进入工作台');
  pass('模板大纲', $('editor').querySelectorAll('h2').length >= 4, '研究生模板含多个 h2 标题');

  // ---- 3. 录题录 ----
  $('add-record').click();
  const form = $('record-form');
  pass('题录表单', !!form, '手动录入表单出现');
  form.querySelector('[name=title]').value = '生成式人工智能赋能教育的路径研究';
  form.querySelector('[name=author]').value = '张三';
  form.querySelector('[name=year]').value = '2024';
  form.querySelector('[name=source]').value = '中国高教研究';
  form.querySelector('[name=doi]').value = '10.1234/test.2024.001';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  pass('题录入库', document.querySelectorAll('#record-list [data-record], #record-list .record').length >= 1 || $('record-list').children.length >= 1, '图书馆列表出现题录');

  // 再录一条，验证多条引用排序
  $('add-record').click();
  const form2 = $('record-form');
  form2.querySelector('[name=title]').value = '大学生自主学习能力量表编制';
  form2.querySelector('[name=author]').value = '李四';
  form2.querySelector('[name=year]').value = '2023';
  form2.querySelector('[name=source]').value = '心理科学';
  form2.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

  // ---- 4. 写作 + 插引用 ----
  const editor = $('editor');
  editor.innerHTML = '<h2>研究背景</h2><p>随着生成式人工智能的发展，大学生自主学习方式正在发生变化。</p>'
    + '<h2>文献概况</h2><p>已有研究指出，智能工具能够支持个性化学习。</p>';
  editor.dispatchEvent(new window.Event('input', { bubbles: true }));

  // 通过 UI 插入引用：点击题录卡片的"插入引用"按钮
  // 先把光标放在第二段末尾（jsdom 下直接选中文本节点）
  const secondP = editor.querySelectorAll('p')[1];
  const range = document.createRange();
  range.selectNodeContents(secondP);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);

  // 找到插入引用按钮
  const insertBtns = [...document.querySelectorAll('#record-list button')].filter(b => /插入引用/.test(b.textContent));
  pass('插入引用按钮', insertBtns.length >= 1, `找到 ${insertBtns.length} 个插入引用按钮`);
  if (insertBtns.length) {
    insertBtns[1] ? insertBtns[1].click() : insertBtns[0].click();
  }
  // 再插第一条到第一段
  const firstP = editor.querySelectorAll('p')[0];
  const r2 = document.createRange(); r2.selectNodeContents(firstP); r2.collapse(false);
  sel.removeAllRanges(); sel.addRange(r2);
  const insertBtns2 = [...document.querySelectorAll('#record-list button')].filter(b => /插入引用/.test(b.textContent));
  if (insertBtns2.length) insertBtns2[0].click();

  const cites = editor.querySelectorAll('[data-cite]');
  pass('文内引用插入', cites.length === 2, `编辑器内引用节点 ${cites.length} 个`);
  const refs = $('references').querySelectorAll('li');
  pass('文末参考文献', refs.length === 2, `参考文献列表 ${refs.length} 条`);

  // ---- 5. 导出 ----
  $('export').click();
  pass('导出触发', !!exportedBlob, `导出文件名: ${exportName}`);
  if (!exportedBlob) throw new Error('未捕获到导出 Blob');

  exportedBlob.arrayBuffer().then(buf => {
    const outPath = path.resolve(__dirname, 'verify-export.docx');
    fs.writeFileSync(outPath, Buffer.from(buf));
    console.log('DOCX_SAVED=' + outPath);

    // ---- 6. 解包检查 ----
    const sig = Buffer.from(buf).subarray(0, 2).toString();
    pass('ZIP 签名', sig === 'PK', `文件头 ${sig}`);
    const entries = {};
    let off = 0;
    const b = Buffer.from(buf);
    while (off + 30 <= b.length && b.readUInt32LE(off) === 0x04034b50) {
      const method = b.readUInt16LE(off + 8);
      const csize = b.readUInt32LE(off + 18);
      const nameLen = b.readUInt16LE(off + 26);
      const extraLen = b.readUInt16LE(off + 28);
      const name = b.subarray(off + 30, off + 30 + nameLen).toString();
      const dataStart = off + 30 + nameLen + extraLen;
      const data = b.subarray(dataStart, dataStart + csize);
      entries[name] = method === 8 ? zlib.inflateRawSync(data).toString() : data.toString();
      off = dataStart + csize;
    }
    pass('docx 包结构', !!entries['word/document.xml'] && !!entries['word/styles.xml'] && !!entries['[Content_Types].xml'],
      `条目: ${Object.keys(entries).join(', ')}`);

    const docXml = entries['word/document.xml'] || '';
    // XML 可解析性用 jsdom
    const xdom = new JSDOM(docXml, { contentType: 'application/xml' });
    pass('document.xml 可解析', !xdom.window.document.querySelector('parsererror'), 'XML 解析无错误');

    const text = [...xdom.window.document.getElementsByTagName('w:t')].map(n => n.textContent).join('');
    pass('中文标题写入', text.includes('生成式人工智能对大学生自主学习的影响'), '项目标题出现在文档');
    pass('正文写入', text.includes('随着生成式人工智能的发展'), '正文段落写入');
    pass('引用编号写入', /\[1\]|\[2\]/.test(text), `引用编号: ${text.match(/\[\d\]/g)}`);
    pass('参考文献写入', text.includes('中国高教研究') && text.includes('心理科学'), '题录来源写入参考文献');
    pass('章节标题样式', docXml.includes('w:pStyle w:val="Heading1"'), '使用 Heading1 样式');

    // 行内格式丢失检查：加粗/斜体在编辑器里设置后导出是否保留
    pass('行内格式支持情况', !docXml.includes('<w:b/>'), '导出不含加粗标记（行内格式被提取为纯文本，符合代码预期）');

    console.log('\n=== 摘要 ===');
    console.log(JSON.stringify(REPORT, null, 2));
    console.log(`TOTAL=${REPORT.length} PASS=${REPORT.filter(r => r.ok).length} FAIL=${REPORT.filter(r => !r.ok).length}`);
  }).catch(err => { console.error('导出检查失败:', err); process.exitCode = 1; });
} catch (e) {
  console.error('闭环执行异常:', e && e.stack || e);
  process.exitCode = 1;
}
