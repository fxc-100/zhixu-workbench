const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
};

const server = http.createServer(async (req, res) => {
  const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (route === '/api/ai/status') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ configured: true }));
  }
  if (route === '/api/ai/providers') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ providers: [], active: '' }));
  }
  if (route === '/api/ai/memory') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ enabled: true, profile: {}, items: [], previewPrompt: '' }));
  }
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + route);
  if (!file.startsWith(root + path.sep) && file !== root) {
    res.writeHead(404);
    return res.end();
  }
  try {
    const content = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox'],
    pipe: true,
  });

  const errors = [];
  let stage = 'init';
  try {
    // ===== Part 1 (3.1): Mid-screen split reading + AI drawer + topbar layout =====
    stage = '3.1 中屏分栏与 AI 抽屉响应式布局验收';
    const ctx1 = await browser.createBrowserContext();
    const p1 = await ctx1.newPage();
    p1.setDefaultTimeout(12000);
    p1.on('pageerror', e => errors.push(`splitPage: ${e.message}`));

    const longBody = Array.from({ length: 18 }, (_, i) => `<h2>第${i + 1}章 研究进展与论证</h2><p>这是用于测试分栏滚动到底部的长文稿段落内容，第 ${i + 1} 节示例阐述了写作与阅读联动的认知机制。</p>`).join('');
    await p1.evaluateOnNewDocument(html => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
          completed: true,
          profile: { role: '研究生', stage: '写作中' },
          current: 'p-split',
          projects: [{ id: 'p-split', title: '分栏与响应布局长标题测试文档示例名称', html, records: [] }],
          library: [],
          snapshots: {},
          trash: [],
        }));
      }
    }, longBody);

    await p1.setViewport({ width: 1280, height: 860 });
    await p1.goto(origin, { waitUntil: 'load' });
    await p1.waitForSelector('#studio-layout-switch [data-studio-mode="split"]', { visible: true });

    await p1.click('#studio-layout-switch [data-studio-mode="split"]');
    await p1.waitForFunction(() => document.querySelector('.manuscript')?.classList.contains('reading-split'));
    await p1.waitForFunction(() => !document.getElementById('reading-mode')?.hidden);

    // Ensure AI drawer is open
    const collapsedInitial = await p1.$eval('#workspace', el => el.classList.contains('assistant-collapsed'));
    if (collapsedInitial) {
      await p1.click('#topbar-chat');
      await p1.waitForFunction(() => !document.getElementById('workspace').classList.contains('assistant-collapsed'));
    }

    for (const vp of [
      { width: 1024, height: 768, overlayExpected: true },
      { width: 1150, height: 820, overlayExpected: true },
      { width: 1152, height: 720, overlayExpected: true },
      { width: 1280, height: 860, overlayExpected: true },
      { width: 1440, height: 900, overlayExpected: false },
    ]) {
      await p1.setViewport({ width: vp.width, height: vp.height });
      await new Promise(r => setTimeout(r, 120));
      // Open AI drawer if previously collapsed
      const isCollapsed = await p1.$eval('#workspace', el => el.classList.contains('assistant-collapsed'));
      if (isCollapsed) {
        await p1.click('#topbar-chat');
        await p1.waitForFunction(() => !document.getElementById('workspace').classList.contains('assistant-collapsed'));
      }
      const metrics = await p1.evaluate(() => {
        const docScrollW = document.documentElement.scrollWidth;
        const ms = document.querySelector('.manuscript');
        const msRect = ms.getBoundingClientRect();
        const rd = document.getElementById('reading-mode');
        const rdRect = rd.getBoundingClientRect();
        const bar = document.querySelector('.document-bar');
        const lit = document.querySelector('.literature');
        const litPos = getComputedStyle(lit).position;
        const draftBox = document.getElementById('assistant-draft').getBoundingClientRect();
        const splitBtnBox = document.getElementById('studio-layout-switch')?.getBoundingClientRect();
        return {
          innerWidth: window.innerWidth,
          docScrollW,
          msRight: Math.round(msRect.right),
          rdRight: Math.round(rdRect.right),
          barScrollW: bar.scrollWidth,
          barClientW: bar.clientWidth,
          litPos,
          draftVisible: draftBox.width > 120 && draftBox.height > 20 && draftBox.bottom <= window.innerHeight + 2,
          switchRightOk: !splitBtnBox || splitBtnBox.right <= msRect.right + 1,
        };
      });
      assert.ok(metrics.docScrollW <= metrics.innerWidth + 1, `${vp.width}px 外层横向溢出: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.rdRight <= metrics.innerWidth + 1 && metrics.rdRight <= metrics.msRight + 1, `${vp.width}px 精读区右边缘裁切: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.barScrollW <= metrics.barClientW + 2, `${vp.width}px 顶栏内容溢出: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.switchRightOk, `${vp.width}px 布局切换器超出容器`);
      assert.ok(metrics.draftVisible, `${vp.width}px AI 输入区未完整可达: ${JSON.stringify(metrics)}`);
      if (vp.overlayExpected) {
        assert.equal(metrics.litPos, 'fixed', `${vp.width}px 中屏分栏下 AI 抽屉应切换为覆盖式 fixed 抽屉`);
      }
      // Verify editor-sheet and reading-mode scroll without outer page scroll
      const scrolledOk = await p1.evaluate(() => {
        const sheet = document.querySelector('.editor-sheet');
        const rd = document.getElementById('reading-mode');
        sheet.scrollTop = sheet.scrollHeight;
        rd.scrollTop = rd.scrollHeight;
        return sheet.scrollHeight >= sheet.clientHeight && document.documentElement.scrollWidth <= window.innerWidth + 1;
      });
      assert.ok(scrolledOk, `${vp.width}px 滚动至底部异常`);
    }
    await ctx1.close();
    console.log('PASS 1 (3.1): 1024/1150/1152(125%)/1280/1440 分栏精读 + AI 抽屉同开零裁切、顶栏零溢出全部通过');

    // ===== Part 2 (3.2): Narrow screen 3-level heading draft cycle & zero occlusion =====
    stage = '3.2 窄屏(390/768/1440)三级目录样稿生成/取消/重生成/接受闭环';
    const ctx2 = await browser.createBrowserContext();
    const p2 = await ctx2.newPage();
    p2.setDefaultTimeout(12000);
    p2.on('pageerror', e => errors.push(`narrowPage: ${e.message}`));

    await p2.evaluateOnNewDocument(() => {
      if (window.top !== window) return;
      const realFetch = window.fetch.bind(window);
      window.fetch = async (url, opts) => {
        if (url === '/api/wf/search') return Response.json({ ok: true, mode: 'live', records: [] });
        if (url.startsWith('/api/literature/search?')) return Response.json({ ok: true, total: 0, hasMore: false, records: [] });
        if (url === '/api/ai/chat') {
          const text = window.__mockDraft || '这是验证三级目录生成闭环的测试段落。';
          return new Response(JSON.stringify({ text }) + '\n' + JSON.stringify({ done: true }) + '\n');
        }
        return realFetch(url, opts);
      };
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
          completed: true,
          profile: { role: '研究生', stage: '写作中' },
          current: 'p-3lvl',
          projects: [{
            id: 'p-3lvl',
            title: '三级目录窄屏稳健性样稿',
            html: '<h2>一、研究背景</h2><p><br></p><h3>（一）核心概念</h3><p><br></p><h4>1. 概念维度拆解</h4><p><br></p><h2>二、研究方法</h2><p><br></p>',
            records: [],
          }],
          library: [],
          snapshots: {},
          trash: [],
        }));
      }
    });

    await p2.goto(origin, { waitUntil: 'load' });
    await p2.waitForSelector('#flow-start', { visible: true });

    for (const vp of [
      { width: 390, height: 844, suffix: 'R390' },
      { width: 768, height: 900, suffix: 'R768' },
      { width: 1440, height: 900, suffix: 'R1440' },
    ]) {
      await p2.setViewport({ width: vp.width, height: vp.height });
      await new Promise(r => setTimeout(r, 80));
      // Clear paragraph content cleanly to re-test outline draft cycle at this viewport
      await p2.evaluate(() => {
        document.querySelectorAll('#editor p').forEach(p => { p.innerHTML = '<br>'; });
        document.getElementById('editor').dispatchEvent(new Event('input', { bubbles: true }));
        const h4 = document.querySelector('#editor h4');
        const range = document.createRange();
        range.selectNodeContents(h4);
        range.collapse(false);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      });
      await p2.evaluate(s => { window.__mockDraft = `预览草稿_${s}`; }, vp.suffix);
      await p2.click('#flow-start');
      await p2.waitForFunction(() => document.querySelector('.flow-controls [role=status]')?.textContent?.includes('初稿已生成'));
      await p2.click('#project-title');

      const panelCheck = await p2.evaluate(() => {
        const panel = document.querySelector('.flow-controls');
        const cancelBtn = panel.querySelector('[data-action="cancel"]');
        const pRect = panel.getBoundingClientRect();
        const cRect = cancelBtn.getBoundingClientRect();
        const cx = cRect.left + cRect.width / 2;
        const cy = cRect.top + cRect.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        const docBar = document.querySelector('.document-bar');
        return {
          hidden: panel.hidden,
          dialogOpen: Boolean(document.querySelector('dialog[open]')),
          inViewport: pRect.left >= 0 && pRect.top >= 0 && pRect.right <= window.innerWidth + 1 && pRect.bottom <= window.innerHeight + 1,
          aboveTopbarOk: pRect.top >= Math.min(docBar.getBoundingClientRect().bottom, 56) - 2,
          cancelHitOk: Boolean(hit && (hit === cancelBtn || cancelBtn.contains(hit))),
          hitTag: hit?.outerHTML?.slice(0, 80) || '',
        };
      });
      assert.equal(panelCheck.hidden, false, `${vp.width}px 点击文稿标题后浮动生成面板不应消失`);
      assert.equal(panelCheck.dialogOpen, false, `${vp.width}px 点击文稿标题不应误触弹窗`);
      assert.ok(panelCheck.inViewport, `${vp.width}px 浮动生成面板超出视口: ${JSON.stringify(panelCheck)}`);
      assert.ok(panelCheck.cancelHitOk, `${vp.width}px 取消按钮被遮挡! 命中元素=${panelCheck.hitTag}`);

      await p2.click('.flow-controls [data-action="cancel"]');
      const afterCancel = await p2.evaluate(() => ({
        ghostCount: document.querySelectorAll('.flow-ghost').length,
        hasPreviewInDom: document.getElementById('editor').textContent.includes('预览草稿_'),
        hasPreviewInLs: (localStorage.getItem('zhixu-workspace-v1') || '').includes('预览草稿_'),
      }));
      assert.equal(afterCancel.ghostCount, 0);
      assert.equal(afterCancel.hasPreviewInDom, false, `${vp.width}px 取消后正文仍有预览残留`);
      assert.equal(afterCancel.hasPreviewInLs, false, `${vp.width}px 取消后本地存储仍有预览残留`);
    }

    // Complete accept -> switch section -> reload verify persistence at 390x844
    await p2.setViewport({ width: 390, height: 844 });
    await p2.evaluate(() => {
      window.__mockDraft = '正式接受段落_FINAL_3LVL';
      const h4 = document.querySelector('#editor h4');
      const range = document.createRange();
      range.selectNodeContents(h4);
      range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await p2.click('#flow-start');
    await p2.waitForFunction(() => document.querySelector('.flow-controls [role=status]')?.textContent?.includes('初稿已生成'));
    await p2.click('.flow-controls [data-action="accept"]');
    await p2.waitForSelector('#ai-write-undo', {visible:true});
    await p2.keyboard.press('Escape');
    await p2.evaluate(() => window.ZhixuStorageEngine?.flushIdbWrites?.());
    await p2.reload({ waitUntil: 'load' });
    await p2.waitForSelector('#editor');
    const persistedOccurrences = await p2.evaluate(() => {
      const txt = document.getElementById('editor').textContent;
      return txt.split('正式接受段落_FINAL_3LVL').length - 1;
    });
    assert.equal(persistedOccurrences, 1, '接受后刷新应严格只保留 1 处写入');
    await ctx2.close();
    console.log('PASS 2 (3.2): 390×844 / 768×900 / 1440×900 三级目录样稿生成/防遮挡取消/接受/刷新闭环全部通过');

    // ===== Part 3 (3.3): Direct Draft vs Search Trigger Paths (5 scenarios) =====
    stage = '3.3 正文生成「直接起草 vs 查资料后生成」五路策略断言';
    const ctx3 = await browser.createBrowserContext();
    const p3 = await ctx3.newPage();
    p3.setDefaultTimeout(12000);
    p3.on('pageerror', e => errors.push(`plannerPage: ${e.message}`));

    await p3.evaluateOnNewDocument(() => {
      if (window.top !== window) return;
      const realFetch = window.fetch.bind(window);
      window.__searchCalls = 0;
      window.__draftCalls = [];
      window.__searchMode = 'empty'; // 'empty' | 'hit' | 'fail' | 'hold'
      window.fetch = async (url, opts) => {
        if (url === '/api/wf/search') {
          window.__searchCalls++;
          if (window.__searchMode === 'hold') {
            await new Promise(resolve => { window.__releaseHold = resolve; });
            return Response.json({ ok: true, mode: 'live', records: [] });
          }
          if (window.__searchMode === 'fail') {
            return Response.json({ ok: false, error: { message: '服务暂不可用' } }, { status: 503 });
          }
          if (window.__searchMode === 'hit') {
            return Response.json({
              ok: true,
              mode: 'live',
              records: [{
                id: 'hit-1', sourceId: 'wf-hit-1', docId: 'Periodical_wf-hit-1', collection: 'Periodical', provider: 'wanfang', title: '认知脚手架实证研究',
                author: '李明', year: '2024', source: '教育研究', doi: '10.1234/scaffold-2024',
                abstract: '实验证明认知脚手架能够在复杂写作任务中显著提升论证结构完整性与文本质量。',
              }],
            });
          }
          return Response.json({ ok: true, mode: 'live', records: [] });
        }
        if (url.startsWith('/api/literature/search?')) {
          return Response.json({ ok: true, total: 0, hasMore: false, records: [] });
        }
        if (url === '/api/ai/chat') {
          const body = JSON.parse(opts.body);
          if (body.purpose === 'body-draft') window.__draftCalls.push(body.messages[0].content);
          const q = body.messages[0].content || '';
          let text = '直接无文献生成的清晰论证段落。';
          if (q.startsWith('为下面一段中文论文寻找')) text = JSON.stringify({ zh: '认知脚手架', en: 'cognitive scaffolding' });
          else if (q.startsWith('根据论文语境筛选')) text = JSON.stringify([{ id: 1, option: 1, quote: '实验证明认知脚手架能够在复杂写作任务中显著提升论证结构完整性与文本质量。', reason: '直接支撑写作机制' }]);
          return new Response(JSON.stringify({ text }) + '\n' + JSON.stringify({ done: true }) + '\n');
        }
        return realFetch(url, opts);
      };
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
          completed: true,
          profile: {},
          current: 'p-blank',
          projects: [
            { id: 'p-blank', title: '未命名文稿', html: '', records: [] },
            { id: 'p-titled', title: '认知脚手架对写作质量的影响', html: '<h2>一、文献综述</h2><p>既有探讨多聚焦短文。</p>', records: [] },
          ],
          library: [],
          snapshots: {},
          trash: [],
        }));
      }
    });

    await p3.goto(origin, { waitUntil: 'load' });
    await p3.waitForSelector('#flow-start', { visible: true });

    // (1) Blank untitled project -> direct uncited draft with 0 search calls
    await p3.click('#flow-start');
    await p3.waitForFunction(() => document.querySelector('.flow-controls [role=status]')?.textContent?.includes('尚未填写题目或章节'));
    const blankStats = await p3.evaluate(() => ({ searchCalls: window.__searchCalls, draftCalls: window.__draftCalls.length, hasPromptTag: window.__draftCalls[0]?.includes('本次为无文献起草') }));
    assert.equal(blankStats.searchCalls, 0, '空白未命名文稿不应触发检索');
    assert.equal(blankStats.draftCalls, 1);
    assert.equal(blankStats.hasPromptTag, true);
    await p3.click('.flow-controls [data-action="cancel"]');

    // Switch to titled project
    await p3.select('#projects', 'p-titled');
    await p3.waitForFunction(() => document.getElementById('project-title')?.textContent?.includes('认知脚手架'));

    // (2) Search Hit + Explicit "直接无文献起草"
    await p3.evaluate(() => { window.__searchCalls = 0; window.__draftCalls.length = 0; window.__searchMode = 'hit'; });
    await p3.click('#flow-start');
    await p3.waitForFunction(() => document.querySelector('.flow-controls [role=status]')?.textContent?.includes('已选 1 条可用证据'));
    const hasBothBtns = await p3.evaluate(() => !document.querySelector('[data-action="write"]').hidden && !document.querySelector('[data-action="draft-direct"]').hidden);
    assert.ok(hasBothBtns, '命中证据时应同时提供「按文献生成」与「直接无文献起草」');
    await p3.click('.flow-controls [data-action="draft-direct"]');
    await p3.waitForFunction(() => document.querySelector('.flow-controls [role=status]')?.textContent?.includes('已选择直接无文献起草'));
    await p3.click('.flow-controls [data-action="cancel"]');

    // (3) Zero-hit search -> automatic uncited fallback
    await p3.evaluate(() => { window.__searchCalls = 0; window.__draftCalls.length = 0; window.__searchMode = 'empty'; });
    await p3.click('#flow-start');
    await p3.waitForFunction(() => document.querySelector('.flow-controls [role=status]')?.textContent?.includes('未找到能直接支持本节的文献'));
    await p3.click('.flow-controls [data-action="cancel"]');

    // (4) Failed 503 search -> automatic uncited fallback
    await p3.evaluate(() => { window.__searchCalls = 0; window.__draftCalls.length = 0; window.__searchMode = 'fail'; });
    await p3.click('#flow-start');
    await p3.waitForFunction(() => document.querySelector('.flow-controls [role=status]')?.textContent?.includes('本次检索未取得可用证据'));
    await p3.click('.flow-controls [data-action="cancel"]');

    // (5) Abort mid-search -> no ghost leaked & 0 body-draft calls
    await p3.evaluate(() => { window.__searchCalls = 0; window.__draftCalls.length = 0; window.__searchMode = 'hold'; });
    await p3.click('#flow-start');
    await p3.waitForFunction(() => window.__searchCalls >= 1);
    await p3.click('.flow-controls [data-action="cancel"]');
    await p3.evaluate(() => window.__releaseHold?.());
    await new Promise(r => setTimeout(r, 80));
    const abortCheck = await p3.evaluate(() => ({
      ghosts: document.querySelectorAll('.flow-ghost').length,
      draftCalls: window.__draftCalls.length,
      panelHidden: document.querySelector('.flow-controls').hidden,
    }));
    assert.deepEqual(abortCheck, { ghosts: 0, draftCalls: 0, panelHidden: true });
    await ctx3.close();
    console.log('PASS 3 (3.3): 空白直写 / 命中可选无文献 / 零命中回退 / 503回退 / 检索中断取消 五路行为全部通过');

    assert.deepEqual(errors, []);
    console.log('ALL PHASE 3 STABILITY TESTS PASSED WITH 0 PAGE ERRORS!');
  } catch (err) {
    console.error(`FAILED at stage [${stage}]:`, err);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main();
