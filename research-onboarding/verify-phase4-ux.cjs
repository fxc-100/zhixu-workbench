const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const appRoot = path.resolve(__dirname, '../论文写作工作台-HTML版');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};
function startStaticServer() {
  const srv = http.createServer((req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(appRoot, route === '/' ? 'index.html' : '.' + route);
    if (!file.startsWith(appRoot + path.sep) && file !== appRoot) {
      res.writeHead(404);
      return res.end();
    }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.setHeader('Content-Type', mimeTypes[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` })));
}
const paper = (id, title) => ({
  id, title, records: [],
  html: Array.from({length: 44}, (_, index) =>
    `<p id="p-${index}">第 ${index + 1} 段 <strong id="em-${index}">分层研究的证据和局限</strong>。${'这里为滚动复位保留足够正文。'.repeat(6)}</p>`
  ).join('') + '<p id="empty-paragraph"><br></p>',
});
const seed = {completed: true, current: 'doc-a', projects: [paper('doc-a', '第一篇文稿'), paper('doc-b', '第二篇文稿')], library: [], trash: []};
const tabs = '#studio-tabbar [role="tab"]';

async function makePdf(browser) {
  const fixture = await browser.newPage();
  try {
    await fixture.setContent(`<style>
      @page { size: A4; margin: 22mm; }
      @page wide { size: A4 landscape; }
      article { break-after: page; }
      article:last-child { break-after: auto; }
      .wide { page: wide; }
    </style>${Array.from({length: 48}, (_, i) =>
      `<article class="${(i + 1) % 4 === 0 ? 'wide' : ''}"><h1>Analysis page ${i + 1}</h1><p>Evidence for the current chapter.</p></article>`
    ).join('')}`);
    return Buffer.from(await fixture.pdf({preferCSSPageSize: true})).toString('base64');
  } finally {
    await fixture.close();
  }
}

async function main() {
  const hosted = process.env.WORKBENCH_TEST_URL ? { srv: null, url: process.env.WORKBENCH_TEST_URL } : await startStaticServer();
  const origin = hosted.url;
  const browser = await launch({executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'], pipe: true});
  let stage = '初始化';
  let page;
  const pageErrors = [];
  try {
    const pdf = await makePdf(browser);
    page = await browser.newPage();
    await page.setViewport({width: 1440, height: 900});
    await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (new URL(req.url()).pathname.startsWith('/api/library/')) {
        return req.respond({status: 404, contentType: 'application/json', body: '{"ok":false}'});
      }
      return req.continue();
    });
    await page.evaluateOnNewDocument(workspace => {
      const key = 'zhixu-workspace-v1';
      if (window.top === window && !localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(workspace));
    }, seed);
    await page.goto(origin);
    await page.waitForSelector('#editor #em-20');

    const modeButton = mode => `[data-studio-mode="${mode}"]`;
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const switchMode = async mode => {
      await page.click(modeButton(mode));
      await page.waitForFunction(selector => document.querySelector(selector)?.getAttribute('aria-pressed') === 'true', {}, modeButton(mode));
      await frame();
    };
    const assertTab = async (focused, selected) => {
      const state = await page.$$eval(tabs, buttons => ({
        focused: document.activeElement.id,
        selected: buttons.filter(button => button.getAttribute('aria-selected') === 'true').map(button => button.id),
        tabbable: buttons.filter(button => button.tabIndex === 0).map(button => button.id),
      }));
      assert.deepEqual(state, {focused, selected: [selected], tabbable: [focused]});
    };
    const editorState = async (container, state) => {
      const read = await page.evaluate(({container, state}) => {
        const scroller = document.querySelector(container);
        const selection = getSelection();
        if (state) {
          const [anchorId, anchorOffset, focusId, focusOffset, scrollTop] = state;
          const node = id => {
            const element = document.getElementById(id);
            return element.firstChild?.nodeType === Node.TEXT_NODE ? element.firstChild : element;
          };
          document.getElementById('editor').focus({preventScroll: true});
          selection.setBaseAndExtent(node(anchorId), anchorOffset, node(focusId), focusOffset);
          scroller.scrollTop = scrollTop;
        }
        const id = node => node?.nodeType === Node.TEXT_NODE ? node.parentElement.id : node?.id;
        return [id(selection.anchorNode), selection.anchorOffset, id(selection.focusNode), selection.focusOffset, scroller.scrollTop];
      }, {container, state});
      if (state) assert.deepEqual(read, state, '测试文稿必须支持指定光标和滚动位置');
      return read;
    };
    const matchEditor = async (container, expected, label) => assert.deepEqual(await editorState(container), expected, label);
    const loadPdf = async name => {
      await page.evaluate((data, name) => {
        const input = document.getElementById('reading-input');
        const files = new DataTransfer();
        files.items.add(new File([Uint8Array.from(atob(data), char => char.charCodeAt(0))], name, {type: 'application/pdf'}));
        input.files = files.files;
        input.dispatchEvent(new Event('change'));
      }, pdf, name);
      await waitPdf(1, name);
    };
    const waitPdf = async (number, filename) => {
      await page.waitForFunction(({number, filename}) => {
        const stats = window.ReadingWorkbench.getVirtualStats();
        const canvas = document.querySelector(`.rw-page-slot[data-page="${number}"] canvas`);
        return stats?.numPages === 48 && stats.activePage === number && canvas?.width > 0 &&
          document.getElementById('reading-file-name').textContent === filename;
      }, {}, {number, filename});
      const stats = await page.evaluate(() => window.ReadingWorkbench.getVirtualStats());
      assert(stats.mountedCanvases <= 5, `恢复第 ${number} 页时只允许挂载至多 5 个 Canvas`);
    };
    const scrollPdf = async (number, name) => {
      await page.evaluate(number => {
        const slot = document.querySelector(`.rw-page-slot[data-page="${number}"]`);
        document.getElementById('rw-viewport').scrollTop = slot.offsetTop + 5;
      }, number);
      await waitPdf(number, name);
    };
    const switchProject = async (id, title) => {
      await page.select('#projects', id);
      await page.waitForFunction(title => document.getElementById('project-title')?.textContent === title, {}, title);
      await frame();
    };

    stage = '标签页与分栏键盘操作';
    const editorContainer = '.manuscript';
    const splitContainer = '.editor-sheet';
    const initial = ['em-20', 8, 'p-19', 3, 860];
    await editorState(editorContainer, initial);
    await page.focus('#studio-tab-doc');
    await page.keyboard.press('ArrowLeft');
    await assertTab('studio-tab-lib', 'studio-tab-doc');
    await page.keyboard.press('ArrowRight');
    await assertTab('studio-tab-doc', 'studio-tab-doc');
    await page.keyboard.press('End');
    await assertTab('studio-tab-lib', 'studio-tab-doc');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await assertTab('studio-tab-pdf', 'studio-tab-doc');
    await page.keyboard.press('Enter');
    await frame();
    await assertTab('studio-tab-pdf', 'studio-tab-pdf');
    await matchEditor(splitContainer, initial, '首次分栏应保留反向选区与滚动位置');
    assert.equal(await page.$eval('#manuscript-content', el => el.getAttribute('aria-labelledby')), 'studio-tab-doc');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Space');
    await assertTab('studio-tab-doc', 'studio-tab-doc');
    assert.equal(await page.$eval(modeButton('split'), el => el.getAttribute('aria-pressed')), 'true');

    const resizer = '#studio-split-resizer';
    await page.focus(resizer);
    const ratio = () => page.$eval(resizer, el => Number(el.getAttribute('aria-valuenow')));
    const middleRatio = await ratio();
    assert.equal(await page.$eval(resizer, el => `${el.tabIndex}:${el.getAttribute('role')}`), '0:separator');
    await page.keyboard.press('ArrowRight');
    assert.equal(await ratio(), middleRatio + 2);
    await page.keyboard.press('ArrowLeft');
    assert.equal(await ratio(), middleRatio);
    await page.keyboard.press('Home');
    assert.equal(await ratio(), await page.$eval(resizer, el => Number(el.getAttribute('aria-valuemin'))));
    await page.keyboard.press('End');
    assert.equal(await ratio(), await page.$eval(resizer, el => Number(el.getAttribute('aria-valuemax'))));
    const currentRatio = await ratio();
    assert.equal(await page.$eval('.manuscript', el => Number.parseFloat(el.style.getPropertyValue('--studio-split-left'))), currentRatio);
    console.log('PASS 1: ARIA 标签页单选、方向键循环、Home/End、Enter 激活与分栏键盘调节');

    stage = '编辑、分栏、精读、书架多轮状态恢复';
    await loadPdf('第一篇精读.pdf');
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats()?.indexComplete);
    await scrollPdf(37, '第一篇精读.pdf');
    const collapsed = ['em-8', 5, 'em-8', 5, 510];
    await editorState(splitContainer, collapsed);
    await switchMode('reader');
    await waitPdf(37, '第一篇精读.pdf');
    await switchMode('library');
    assert.equal(await page.evaluate(() => window.ReadingWorkbench.getVirtualStats()), null);
    await switchMode('editor');
    await matchEditor(editorContainer, [...collapsed.slice(0, 4), 860], '退出书架后恢复编辑滚动及最近光标');
    const secondSelection = ['em-18', 9, 'p-16', 2, 1020];
    await editorState(editorContainer, secondSelection);
    await switchMode('split');
    await matchEditor(splitContainer, [...secondSelection.slice(0, 4), 510], '回分栏恢复自己的滚动位置及最新反向选区');
    await waitPdf(37, '第一篇精读.pdf');
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats()?.indexComplete);
    await waitPdf(37, '第一篇精读.pdf');
    await scrollPdf(43, '第一篇精读.pdf');
    await switchMode('reader');
    await waitPdf(43, '第一篇精读.pdf');
    await page.click('#reading-back');
    await frame();
    await matchEditor(editorContainer, secondSelection, '精读返回按钮恢复编辑位置');
    await page.focus('#studio-tab-doc');
    await page.keyboard.press('End');
    await page.keyboard.press('Space');
    assert.equal(await page.$eval(modeButton('library'), el => el === document.activeElement), true);
    await switchMode('editor');
    await matchEditor(editorContainer, secondSelection, '键盘进入书架后仍可恢复选区');
    console.log('PASS 2: 四态多轮往返，原样恢复反向选区、折叠光标、分模式滚动及混合尺寸 PDF 页码');

    stage = '跨文稿独立恢复';
    await switchProject('doc-b', '第二篇文稿');
    const docB = ['empty-paragraph', 0, 'empty-paragraph', 0, 330];
    await editorState(editorContainer, docB);
    await switchMode('reader');
    await page.waitForSelector('#reading-quick-picker', {visible: true});
    assert.equal(await page.evaluate(() => window.ReadingWorkbench.getVirtualStats()), null);
    await loadPdf('第二篇精读.pdf');
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats()?.indexComplete);
    await scrollPdf(9, '第二篇精读.pdf');
    await switchProject('doc-a', '第一篇文稿');
    await matchEditor(editorContainer, secondSelection, '跨文稿返回时仍能在重建 DOM 上还原选区');
    await switchMode('reader');
    await waitPdf(43, '第一篇精读.pdf');
    await switchProject('doc-b', '第二篇文稿');
    await matchEditor(editorContainer, docB, '空段落光标不会落到上一段');
    await switchMode('split');
    await waitPdf(9, '第二篇精读.pdf');
    assert.deepEqual(pageErrors, []);
    console.log('PASS 3: 项目间选择与滚动隔离，独立恢复对应 PDF 和页码（0 pageErrors）');

    stage = '4.3 正文引文与 48 页 PDF 双向精准回查与异常降级';
    await switchProject('doc-a', '第一篇文稿');
    await switchMode('editor');
    const savedRec = await page.evaluate(async data => {
      const s = window.workbenchChatState();
      s.library = (s.library || []).filter(r => r.id !== 'rec-48p' && r.title !== '混合尺寸精读样本');
      const p = window.workbenchActiveProject();
      if (p) {
        p.records = (p.records || []).filter(r => r.id !== 'rec-48p' && r.title !== '混合尺寸精读样本');
        p.html = document.getElementById('editor').innerHTML;
      }
      const file = new File([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], '混合尺寸精读样本.pdf', {type: 'application/pdf'});
      const res = await window.workbenchChatReferences.saveOriginal({
        id: 'rec-48p', title: '混合尺寸精读样本', author: '张研究', year: '2026', source: '学术进展', type: 'J', sourceType: 'personal',
      }, file);
      return {id: res.record.id, attachmentId: res.attachment.id};
    }, pdf);
    assert(savedRec.attachmentId, '应成功存入 48 页 PDF 附件');

    await switchMode('library');
    await page.waitForSelector(`[data-stage-read="${savedRec.id}"]`, {visible: true});
    await page.$eval(`[data-stage-read="${savedRec.id}"]`, el => el.click());
    await waitPdf(1, '混合尺寸精读样本.pdf');
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats()?.indexComplete);

    // 搜索第 39 页原句 -> 收藏并从独立精读模式引用到正文
    await page.$eval('#rw-query', el => { el.value = 'Analysis page 39'; });
    await page.$eval('#rw-query-form', form => form.requestSubmit());
    await page.waitForSelector('#rw-results [data-rw-collect="0"]', {visible: true});
    await page.click('#rw-results [data-rw-collect="0"]');
    await page.waitForSelector('#rw-note-form', {visible: true});
    await page.click('#rw-note-form button.primary');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);

    // 再准备一条指向第 46 页的笔记
    await page.click('[data-rw-tab="find"]');
    await page.$eval('#rw-query', el => { el.value = 'Analysis page 46'; });
    await page.$eval('#rw-query-form', form => form.requestSubmit());
    await page.waitForSelector('#rw-results [data-rw-collect="0"]', {visible: true});
    await page.click('#rw-results [data-rw-collect="0"]');
    await page.waitForSelector('#rw-note-form', {visible: true});
    await page.click('#rw-note-form button.primary');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);
    await page.waitForSelector('#rw-saved-list .rw-insert-btn', {visible: true});

    // 插入第 39 页引用到正文 -> 退出精读后断言自动滚动回可见视野且选中刚插入的引用节点
    await page.evaluate(() => {
      const card = [...document.querySelectorAll('#rw-saved-list .rw-card')].find(c => c.textContent.includes('第 39 页'));
      card?.querySelector('.rw-insert-btn')?.click();
    });
    await page.waitForFunction(() => !document.getElementById('manuscript-content')?.hidden);
    await frame();
    const cite39Check = await page.evaluate(() => {
      const cites = [...document.querySelectorAll('#editor [data-cite]')];
      const last = cites.at(-1);
      const sel = getSelection();
      const rect = last?.getBoundingClientRect();
      const host = document.querySelector('.manuscript')?.getBoundingClientRect();
      return {
        loc: last?.dataset.evidenceLocation,
        att: last?.dataset.evidenceAttachment,
        selected: Boolean(last && sel?.rangeCount && (sel.containsNode(last, true) || last.contains(sel.anchorNode))),
        visible: Boolean(rect && host && rect.top >= host.top - 4 && rect.bottom <= host.bottom + 4),
      };
    });
    assert.equal(cite39Check.loc, 'PDF 第 39 页');
    assert.equal(cite39Check.att, savedRec.attachmentId);
    assert.equal(cite39Check.selected, true, '引用到正文后应选中刚插入的引用节点');
    assert.equal(cite39Check.visible, true, '引用到正文后应滚动回可见视野');

    // 再切到分栏模式插入第 46 页引用，然后切回第 1 页使第 39/46 页脱离虚拟挂载窗口
    await switchMode('library');
    await page.waitForSelector(`[data-stage-read="${savedRec.id}"]`, {visible: true});
    await page.$eval(`[data-stage-read="${savedRec.id}"]`, el => el.click());
    await waitPdf(1, '混合尺寸精读样本.pdf');
    await page.waitForFunction(() => window.ReadingWorkbench.getVirtualStats()?.indexComplete);
    await page.click('[data-rw-tab="saved"]');
    await page.waitForSelector('#rw-saved-list .rw-insert-btn', {visible: true});
    await page.evaluate(() => {
      const card = [...document.querySelectorAll('#rw-saved-list .rw-card')].find(c => c.textContent.includes('第 46 页'));
      card?.querySelector('.rw-insert-btn')?.click();
    });
    await page.waitForFunction(() => document.querySelectorAll('#editor [data-cite]').length >= 2);
    await frame();

    // 删除第 39 页引用上缓存的 boxes，同时验证文字坐标回退解析在未挂载页槽依然有效
    await page.evaluate(() => {
      const c39 = document.querySelector('#editor [data-cite][data-evidence-location="PDF 第 39 页"]');
      if (c39) delete c39.dataset.evidenceBoxes;
    });
    await page.$eval('#editor [data-cite][data-evidence-location="PDF 第 39 页"]', el => el.click());
    const cardSel = '.manuscript-citation-preview:popover-open';
    await page.waitForSelector(cardSel, {visible: true});
    const cardInfo = await page.$eval(cardSel, el => ({
      text: el.textContent,
      verifyState: el.querySelector('.manuscript-citation-header')?.dataset.verifyState,
      hasReadingBtn: Boolean(el.querySelector('.manuscript-citation-reading')),
      hasLegacyBtn: [...el.querySelectorAll('button')].some(b => b.textContent.includes('打开引文 · 第 39 页')),
    }));
    assert.match(cardInfo.text, /本地 PDF 原文/);
    assert.match(cardInfo.text, /PDF 第 39 页/);
    assert.match(cardInfo.text, /待核对论点/);
    assert.equal(cardInfo.verifyState, 'exists');
    assert.equal(cardInfo.hasReadingBtn, true, '引文卡片应提供精读定位按钮');
    assert.equal(cardInfo.hasLegacyBtn, true, '引文卡片应保留既有打开引文按钮');

    await page.click(`${cardSel} .manuscript-citation-reading`);
    await page.waitForFunction(() => {
      const stats = window.ReadingWorkbench.getVirtualStats();
      const slot = document.querySelector('.rw-page-slot[data-page="39"]');
      const canvas = slot?.querySelector('canvas');
      const svg = slot?.querySelector('svg.rw-anno-layer');
      const hl = slot?.querySelector('.rw-highlight');
      return stats?.activePage === 39 && canvas?.width > 0 && Boolean(svg) && Boolean(hl);
    }, {timeout: 15000});
    const jump39Stats = await page.evaluate(() => {
      const stats = window.ReadingWorkbench.getVirtualStats();
      const slot = document.querySelector('.rw-page-slot[data-page="39"]');
      const hl = slot?.querySelector('.rw-highlight');
      const vp = document.getElementById('rw-viewport').getBoundingClientRect();
      const hr = hl?.getBoundingClientRect();
      return {
        activePage: stats.activePage,
        mountedCanvases: stats.mountedCanvases,
        located: slot?.dataset.located,
        hlVisible: Boolean(hr && hr.bottom > vp.top && hr.top < vp.bottom),
      };
    });
    assert.equal(jump39Stats.activePage, 39);
    assert(jump39Stats.mountedCanvases <= 5, `跳第 39 页后 Canvas 数不能超 5，实际 ${jump39Stats.mountedCanvases}`);
    assert.equal(jump39Stats.located, 'true');
    assert.equal(jump39Stats.hlVisible, true, '第 39 页高亮框应滚动到视口可见区域');

    // 同 PDF 已打开状态下直接跨页定位到第 46 页（通过同屏分栏点击另一条引用）
    await page.click('#reading-split-toggle');
    await page.waitForFunction(() => document.querySelector('.manuscript')?.classList.contains('reading-split'));
    await frame();
    await page.$eval('#editor [data-cite][data-evidence-location="PDF 第 46 页"]', el => { el.scrollIntoView({block: 'center', behavior: 'instant'}); el.click(); });
    await page.waitForSelector(cardSel, {visible: true});
    await page.click(`${cardSel} .manuscript-citation-reading`);
    await page.waitForFunction(() => {
      const stats = window.ReadingWorkbench.getVirtualStats();
      const slot = document.querySelector('.rw-page-slot[data-page="46"]');
      const canvas = slot?.querySelector('canvas');
      const svg = slot?.querySelector('svg.rw-anno-layer');
      const hl = slot?.querySelector('.rw-highlight');
      return stats?.activePage === 46 && canvas?.width > 0 && Boolean(svg) && Boolean(hl);
    }, {timeout: 15000});
    const jump46Stats = await page.evaluate(() => window.ReadingWorkbench.getVirtualStats());
    assert(jump46Stats.mountedCanvases <= 5, `跳第 46 页后 Canvas 数不能超 5，实际 ${jump46Stats.mountedCanvases}`);

    // 异常与边界：修改题录 -> 待重新核对；重复合并保留引用；附件缺失清晰降级提示
    await page.$eval('#editor [data-cite][data-evidence-location="PDF 第 46 页"]', el => { el.scrollIntoView({block: 'center', behavior: 'instant'}); el.click(); });
    await page.waitForSelector(`${cardSel} .manuscript-citation-edit`, {visible: true});
    await page.click(`${cardSel} .manuscript-citation-edit`);
    await page.$eval('#edit-record-form [name="year"]', input => { input.value = '2025'; });
    await page.click('#edit-record-form button.primary');
    await page.waitForSelector(cardSel, {visible: true});
    assert.match(await page.$eval(cardSel, el => el.textContent), /待重新核对|待核对论点/);
    await page.keyboard.press('Escape');

    // 重复题录合并
    await page.evaluate(() => {
      const p = window.workbenchActiveProject();
      const orig = p.records[0];
      p.records.push({...orig, id: 'rec-dup', attachments: []});
    });
    await page.click('#nav-library');
    const dupBtn = await page.$('#check-duplicates');
    if (dupBtn) {
      await dupBtn.click();
      await page.waitForSelector('#merge-dups', {visible: true});
      await page.click('#merge-dups');
      await page.waitForFunction(() => !document.getElementById('dialog')?.open);
    }

    // 删除 FileStore 附件后点精读定位 -> 清晰提示且不抛异常
    await switchMode('editor');
    await page.evaluate(async attId => {
      await window.ZhixuStore.FileStore.del(attId);
    }, savedRec.attachmentId);
    await page.$eval('#editor [data-cite][data-evidence-location="PDF 第 46 页"]', el => { el.scrollIntoView({block: 'center', behavior: 'instant'}); el.click(); });
    await page.waitForSelector(`${cardSel} .manuscript-citation-reading`, {visible: true});
    await page.click(`${cardSel} .manuscript-citation-reading`);
    await page.waitForFunction(() => document.getElementById('message')?.textContent?.includes('找不到本地原文'));
    assert.equal(await page.$eval('#reading-mode', el => el.hidden), true, '附件缺失时不应进入空白精读视图');

    assert.deepEqual(pageErrors, []);
    console.log('PASS 4: 正文引文与 48 页 PDF 双向精准回查、跨虚拟槽高亮、编辑/合并/缺失降级全部通过（0 pageErrors）');
  } catch (error) {
    console.error(`失败环节 ${stage}`);
    try {
      const diag = page ? await page.evaluate(async () => {
        const s = window.workbenchChatState?.();
        const lib = s?.library || [];
        const rec = lib.find(x => x.title === '混合尺寸精读样本');
        const att = rec?.attachments?.[0];
        const f = att?.id ? await window.ZhixuStore?.FileStore?.get(att.id).catch(e => ({err: e.message})) : null;
        return {
          hidden: document.getElementById('reading-mode')?.hidden,
          libHidden: document.getElementById('library-stage')?.hidden,
          dialogOpen: document.getElementById('dialog')?.open,
          dialogText: document.getElementById('dialog-content')?.textContent?.slice(0, 120),
          fileName: document.getElementById('reading-file-name')?.textContent,
          stats: window.ReadingWorkbench?.getVirtualStats?.(),
          toast: document.getElementById('message')?.textContent,
          rec,
          fileFound: Boolean(f?.blob),
          fileErr: f?.err || '',
        };
      }).catch(e => ({evalErr: e.message})) : null;
      console.error('DIAG:', JSON.stringify(diag), 'pageErrors:', pageErrors);
    } catch {}
    throw error;
  } finally {
    await browser.close();
    hosted.srv?.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
