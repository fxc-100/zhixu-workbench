const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2'
};

function argValue(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outPath = argValue('--out', '');
const targetChars = Number(argValue('--chars', '70000')) || 70000;
const snapshotCount = Number(argValue('--snapshots', '25')) || 25;

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function stats(values) {
  if (!values.length) return { avg: 0, p95: 0, max: 0 };
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    avg: Number((sum / values.length).toFixed(2)),
    p95: percentile(values, 95),
    max: Number(Math.max(...values).toFixed(2))
  };
}

function makeHeavyWorkspace(charsGoal, snapCount) {
  const records = [];
  const library = [];
  for (let i = 0; i < 120; i++) {
    const isPersonal = i % 5 === 0;
    const kindCode = ['J', 'M', 'D', 'C'][i % 4];
    const rec = {
      id: `lib-${i + 1}`,
      title: `科研工作台与学术阅读实验研究（第 ${i + 1} 篇）：认知负荷与长文检索效率分析`,
      author: `研究者${(i % 12) + 1}; 合作者${(i % 7) + 1}`,
      year: String(2018 + (i % 9)),
      source: isPersonal ? '本地资料库' : ['教育研究', '中国图书馆学报', '科学出版社', 'Computers & Education'][i % 4],
      type: kindCode,
      sourceType: isPersonal ? 'personal' : 'catalog',
      material: isPersonal ? 'dataset' : undefined,
      availability: i % 3 === 0 ? 'fulltext' : (i % 3 === 1 ? 'abstract' : 'citation'),
      abstract: `本文围绕多栏排版、文献摘录精度、论证结构对齐与长文写作性能开展对照实验（样本编号 #${i + 1}）。`,
      note: isPersonal ? `个人批注手稿与对照组记录 #${i + 1}` : '',
      categories: ['uncategorized'],
      attachments: i % 3 === 0 ? [{ id: `att-${i + 1}`, name: `paper-${i + 1}.pdf`, type: 'application/pdf', size: 24000 }] : []
    };
    library.push(rec);
    if (i < 60) {
      records.push({ ...rec, id: `rec-${i + 1}`, verification: 'checked' });
    }
  }

  const chapterThemes = [
    '问题缘起与核心假设（认知脚手架双通道假设H1）',
    '国内外研究综述与理论脉络',
    '研究设计与分层随机抽样方案（N=480）',
    '测量工具信效度检验与编码规范',
    '实验干预流程与控制变量设计',
    '前测数据分布与基线均衡性检验',
    '双通道脚手架对论点密度的主效应分析',
    '学习者自我调节学习水平的中介作用模型',
    '不同学科背景下的异质性与分组回归',
    '眼动与行为日志揭示的注意力分配特征',
    '文献精读批注与引用溯源准确率比较',
    '跨章节概念一致性与文本连贯性检验',
    '高负荷长文写作中的工具可用性反馈',
    '定性访谈编码与典型案例深描',
    '稳健性检验与内生性讨论',
    '理论边界条件与负向结果解释',
    '面向硕博学位论文的写作支持启示',
    '讨论与政策启示（回应核心假设）',
    '研究局限与未来研究展望',
    '结论与核心贡献总结'
  ];

  const basePara = '学术写作需要长期的文献积累、严谨的概念界定以及可追溯的证据链条。在实际研究情境中，研究者常常在多篇PDF文献、批注摘录、多级章节结构与复杂论证段落之间高频切换，系统必须同时兼顾局部精细编辑流畅度、全篇大纲与术语体系的一致性校验，以及大容量历史版本安全持久化能力。';
  const blocks = [];
  let charTotal = 0;
  let citeCursor = 0;
  const totalChapters = chapterThemes.length;
  const charsPerChapter = Math.ceil(charsGoal / totalChapters);

  for (let ch = 1; ch <= totalChapters; ch++) {
    const theme = chapterThemes[ch - 1];
    const h2 = `第${ch}章 ${theme}`;
    blocks.push(`<h2 data-chapter-prompt="阐释第${ch}章核心论证与实证证据">${h2}</h2>`);
    charTotal += h2.length;

    let anchorSentence = '';
    if (ch === 1) anchorSentence = '本文正式提出认知脚手架双通道假设H1：当工作台同步提供全篇层级骨架与精准跨章证据回溯时，作者的自我调节学习效能显著提升。';
    else if (ch === 3) anchorSentence = '本研究在多所高校开展分层随机抽样N=480，按照学科类别与年级水平均衡分配实验组与对照组。';
    else if (ch === 18) anchorSentence = '综合实证发现，本章就认知脚手架双通道假设H1在真实科研协同写作场景中的边界与政策启示展开深入讨论。';

    const subTitles = [`${ch}.1 核心概念界定与机制分析`, `${ch}.2 实证过程与数据证据检验`];
    for (let s = 0; s < subTitles.length; s++) {
      blocks.push(`<h3>${subTitles[s]}</h3>`);
      charTotal += subTitles[s].length;
      const targetSubChars = Math.ceil(charsPerChapter / 2);
      let subChars = 0;
      let firstPara = true;
      while (subChars < targetSubChars) {
        const citeId = records[citeCursor % records.length].id;
        const citeNum = (citeCursor % records.length) + 1;
        citeCursor++;
        const lead = (s === 0 && firstPara && anchorSentence) ? anchorSentence : `在第${ch}章第${s + 1}节的实证检验环节中，研究团队结合自我调节学习理论对交互日志进行了细粒度编码。`;
        const pText = `${lead}${basePara.repeat(2)}`;
        const isBenchTarget = ch === 1 && s === 0 && firstPara;
        const isCtxTarget = ch === 18 && s === 0 && firstPara;
        blocks.push(`<p${isBenchTarget ? ' data-bench-target="1"' : ''}${isCtxTarget ? ' data-ctx-target="1"' : ''}>${pText}<span data-cite="${citeId}" data-verify="checked">[${citeNum}]</span></p>`);
        subChars += pText.length;
        charTotal += pText.length;
        firstPara = false;
      }
    }
  }

  const heavyHtml = blocks.join('');
  const snapshotsList = Array.from({ length: snapCount }, (_, idx) => ({
    ts: Date.now() - (idx + 1) * 60000,
    title: '七万字学位论文压力基准测试稿',
    chars: charTotal,
    manual: idx % 5 === 0,
    html: heavyHtml
  }));

  return {
    seed: {
      completed: true,
      profile: { role: '研究生', stage: '写作中' },
      current: 'p-bench-70k',
      projects: [
        {
          id: 'p-bench-70k',
          title: '七万字学位论文压力基准测试稿',
          style: 'GB/T 7714',
          paperOutline: {
            title: '七万字学位论文压力基准测试稿',
            question: '分层随机抽样下认知脚手架双通道假设H1如何影响长文写作的自我调节学习效能？'
          },
          terms: [
            { term: '自我调节学习', aliases: ['自我调控学习', 'SRL'] },
            { term: '认知脚手架', aliases: ['思维支架'] }
          ],
          html: heavyHtml,
          records
        }
      ],
      library,
      snapshots: {},
      customCategories: []
    },
    snapshotsList,
    charTotal
  };
}

async function metricsMap(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = {};
  for (const m of metrics) map[m.name] = m.value;
  return map;
}

const syntheticPdf60 = buildSyntheticPdf(60);

function buildSyntheticPdf(numPages) {
  const parts = [];
  let offset = 0;
  const push = str => {
    const buf = Buffer.from(str, 'latin1');
    parts.push(buf);
    offset += buf.length;
  };
  const offsets = [0];
  const pushObj = (id, body) => {
    offsets[id] = offset;
    push(`${id} 0 obj\n${body}\nendobj\n`);
  };
  push('%PDF-1.4\n');
  const kidRefs = [];
  for (let p = 1; p <= numPages; p++) kidRefs.push(`${4 + (p - 1) * 2} 0 R`);
  pushObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  pushObj(2, `<< /Type /Pages /Kids [ ${kidRefs.join(' ')} ] /Count ${numPages} >>`);
  pushObj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let p = 1; p <= numPages; p++) {
    const pageId = 4 + (p - 1) * 2;
    const contentId = pageId + 1;
    let streamText = `BT\n/F1 14 Tf\n72 720 Td\n(Zhixu Workbench Synthetic Thesis Benchmark Page ${p} of ${numPages}.) Tj\n0 -28 Td\n(Standard empirical method evidence sentence on page ${p}.) Tj\n`;
    if (p === 35) {
      streamText += '0 -28 Td\n(Page 35 critical experimental result: cognitive scaffolding increased retention by 24 percent.) Tj\n';
    } else if (p === 55) {
      streamText += '0 -28 Td\n(Page 55 key conclusion anchor: cross-chapter virtual canvas keeps memory bounded.) Tj\n';
    }
    streamText += 'ET\n';
    const streamLen = Buffer.byteLength(streamText, 'latin1');
    pushObj(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
    pushObj(contentId, `<< /Length ${streamLen} >>\nstream\n${streamText}endstream`);
  }
  const xrefOffset = offset;
  const objCount = 4 + numPages * 2;
  let xref = `xref\n0 ${objCount}\n0000000000 65535 f \n`;
  for (let id = 1; id < objCount; id++) {
    xref += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
  }
  push(xref);
  push(`trailer\n<< /Size ${objCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(parts);
}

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
  if (route === '/api/ai/chat' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('Content-Type', 'application/x-ndjson');
    return res.end(JSON.stringify({ text: '已结合第1章认知脚手架双通道假设H1与第18章讨论完成分析。' }) + '\n{"done":true}\n');
  }
  if (route === '/bench-60p.pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    return res.end(syntheticPdf60);
  }
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + route);
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox', '--enable-precise-memory-info'],
    pipe: true
  });

  try {
    const { seed, snapshotsList, charTotal } = makeHeavyWorkspace(targetChars, snapshotCount);
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(25000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const capturedChatPayloads = [];
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (req.url().endsWith('/api/ai/chat') && req.method() === 'POST') {
        try { capturedChatPayloads.push(JSON.parse(req.postData() || '{}')); } catch {}
      }
      req.continue();
    });

    const cdp = await page.createCDPSession();
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    await page.evaluateOnNewDocument(({ baseSeed }) => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify(baseSeed));
      }
      window.__perfLongTasks = [];
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            window.__perfLongTasks.push({ startTime: entry.startTime, duration: entry.duration });
          }
        }).observe({ type: 'longtask', buffered: true });
      } catch (_) {}
    }, { baseSeed: seed });

    await page.goto(origin, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#editor')?.textContent?.length > 50000);

    // 0. Measure Snapshot Tiering & Storage Quota Resilience (saving `snapshotCount` full snapshots!)
    const snapshotScale = await page.evaluate(async (snaps) => {
      let quotaHits = 0;
      let savedCount = 0;
      // Trigger manual/auto snapshots via the app's save flow or direct state test
      // First check if ZhixuStore.SnapshotStore exists (AFTER) vs legacy localStorage-only (BEFORE)
      const hasColdStore = Boolean(window.ZhixuStore?.SnapshotStore);
      const t0 = performance.now();
      const ws = window.workbenchChatState();
      ws.snapshots = ws.snapshots || {};
      ws.snapshots['p-bench-70k'] = [];
      for (let i = 0; i < snaps.length; i++) {
        const s = snaps[i];
        ws.snapshots['p-bench-70k'].push(s);
        // Trigger a save if snapshots button exists or test save semantics via #save-document
      }
      // Click #save-document once so app.js `save()` processes the 25 snapshots using its active storage strategy!
      document.getElementById('save-document')?.click();
      const saveMs = Number((performance.now() - t0).toFixed(2));
      await new Promise(r => setTimeout(r, 150));
      const lsRaw = localStorage.getItem('zhixu-workspace-v1') || '';
      const saveStatus = document.getElementById('save-status')?.textContent || '';
      if (saveStatus.includes('失败')) quotaHits++;
      else savedCount = (JSON.parse(lsRaw).snapshots?.['p-bench-70k'] || []).length;
      return {
        hasColdStore,
        requestedSnapshots: snaps.length,
        persistedMetadataCount: savedCount,
        saveMs,
        localStoragePayloadKB: Number((lsRaw.length / 1024).toFixed(1)),
        quotaFailed: quotaHits > 0,
        saveStatus
      };
    }, snapshotsList);

    // 1. Cold Load Metrics
    const navStats = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      return {
        domContentLoadedMs: Number((nav?.domContentLoadedEventEnd || 0).toFixed(2)),
        loadEventMs: Number((nav?.loadEventEnd || 0).toFixed(2)),
        charCount: document.getElementById('character-count')?.textContent || '',
        seededCharGoal: window.__benchCharGoal || 0
      };
    });
    const m0 = await metricsMap(cdp);
    const coldLoad = {
      ...navStats,
      seededCharsApprox: charTotal,
      nodes: Math.round(m0.Nodes || 0),
      jsHeapUsedMB: Number(((m0.JSHeapUsedSize || 0) / 1048576).toFixed(2))
    };

    // 2. Heavy Manuscript Editing (30 consecutive keystrokes on 70,000+ char thesis with 60 headings & 60 cites)
    await page.evaluate(() => {
      window.__perfLongTasks.length = 0;
      window.__keyInputTimes = [];
      const ed = document.getElementById('editor');
      const p = ed.querySelector('p[data-bench-target="1"]') || ed.querySelector('p');
      const r = document.createRange();
      r.setStart(p, 0);
      r.collapse(true);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      ed.focus();

      ed.addEventListener('input', () => {
        window.__currentInputStart = performance.now();
      }, true);
      ed.addEventListener('input', () => {
        if (window.__currentInputStart != null) {
          window.__keyInputTimes.push(performance.now() - window.__currentInputStart);
          window.__currentInputStart = null;
        }
      }, false);
    });

    const editBefore = await metricsMap(cdp);
    const typingWallStart = Date.now();
    await page.keyboard.type('ABCDEFGHIJKLMNOPQRSTUVWXYZ1234', { delay: 12 });
    await new Promise(r => setTimeout(r, 450));
    const totalTypingWallMs = Date.now() - typingWallStart;
    const editAfter = await metricsMap(cdp);

    const editData = await page.evaluate(() => ({
      keyInputTimes: window.__keyInputTimes || [],
      longTasks: window.__perfLongTasks || [],
      saveStatus: document.getElementById('save-status')?.textContent || ''
    }));
    const keyStats = stats(editData.keyInputTimes);
    const heavyEditing = {
      keystrokes: editData.keyInputTimes.length,
      avgInputHandlerMs: keyStats.avg,
      p95InputHandlerMs: keyStats.p95,
      maxInputHandlerMs: keyStats.max,
      totalTypingWallMs,
      layoutCountDelta: Math.round((editAfter.LayoutCount || 0) - (editBefore.LayoutCount || 0)),
      recalcStyleCountDelta: Math.round((editAfter.RecalcStyleCount || 0) - (editBefore.RecalcStyleCount || 0)),
      scriptDurationDeltaMs: Number((((editAfter.ScriptDuration || 0) - (editBefore.ScriptDuration || 0)) * 1000).toFixed(2)),
      layoutDurationDeltaMs: Number((((editAfter.LayoutDuration || 0) - (editBefore.LayoutDuration || 0)) * 1000).toFixed(2)),
      longTasksCount: editData.longTasks.length,
      longTasksTotalMs: Number(editData.longTasks.reduce((a, b) => a + b.duration, 0).toFixed(2)),
      saveStatusAfterSettle: editData.saveStatus
    };

    // 3. Heavy Library Bookshelf (120 records) & live search typing
    const libStart = await page.evaluate(() => performance.now());
    await page.click('#studio-layout-switch [data-studio-mode="library"]');
    await page.waitForFunction(() => !document.getElementById('library-stage')?.hidden && document.querySelectorAll('.library-book-card').length === 120);
    const shelfRenderMs = await page.evaluate(t0 => Number((performance.now() - t0).toFixed(2)), libStart);
    const shelfNodes = (await metricsMap(cdp)).Nodes || 0;

    await page.evaluate(() => {
      const input = document.getElementById('library-stage-query');
      window.__initialSearchInputRef = input;
      window.__searchKeyTimes = [];
      input.focus();
      input.addEventListener('input', () => { window.__currentSearchStart = performance.now(); }, true);
      document.getElementById('library-stage').addEventListener('input', () => {
        if (window.__currentSearchStart != null) {
          window.__searchKeyTimes.push(performance.now() - window.__currentSearchStart);
          window.__currentSearchStart = null;
        }
      }, false);
    });
    await page.keyboard.type('第10篇分析', { delay: 15 });
    const searchData = await page.evaluate(() => ({
      times: window.__searchKeyTimes || [],
      inputPreserved: document.getElementById('library-stage-query') === window.__initialSearchInputRef
    }));
    await page.$eval('#library-stage-query', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
    const searchStats = stats(searchData.times);
    const heavyLibrary = {
      recordCount: 120,
      shelfRenderMs,
      shelfDomNodes: Math.round(shelfNodes),
      searchKeystrokes: searchData.times.length,
      searchAvgKeyMs: searchStats.avg,
      searchMaxKeyMs: searchStats.max,
      inputPreserved: searchData.inputPreserved
    };

    // 4. Multi-view Switching & Memory Stability (4 cycles)
    await page.click('#studio-layout-switch [data-studio-mode="editor"]');
    await page.waitForFunction(() => document.getElementById('library-stage')?.hidden && !document.getElementById('manuscript-content')?.hidden);
    await cdp.send('HeapProfiler.collectGarbage');
    const memBefore = await metricsMap(cdp);
    const cycleStart = Date.now();
    for (let c = 0; c < 4; c++) {
      await page.click('#studio-layout-switch [data-studio-mode="library"]');
      await page.waitForFunction(() => !document.getElementById('library-stage')?.hidden);
      await page.click('#studio-layout-switch [data-studio-mode="split"]');
      await page.waitForFunction(() => document.querySelector('.manuscript.reading-split') !== null);
      await page.click('#studio-layout-switch [data-studio-mode="editor"]');
      await page.waitForFunction(() => document.querySelector('.manuscript.reading-split') === null && document.getElementById('library-stage')?.hidden);
    }
    const avgSwitchCycleMs = Number(((Date.now() - cycleStart) / 4).toFixed(2));
    await cdp.send('HeapProfiler.collectGarbage');
    const memAfter = await metricsMap(cdp);
    const heapBeforeMB = Number(((memBefore.JSHeapUsedSize || 0) / 1048576).toFixed(2));
    const heapAfterMB = Number(((memAfter.JSHeapUsedSize || 0) / 1048576).toFixed(2));
    const viewSwitchMemory = {
      cycles: 4,
      avgSwitchCycleMs,
      heapBeforeMB,
      heapAfterMB,
      heapDeltaMB: Number((heapAfterMB - heapBeforeMB).toFixed(2)),
      nodesDelta: Math.round((memAfter.Nodes || 0) - (memBefore.Nodes || 0))
    };

    // 5. Long-Manuscript Context Recall at Chapter 18 of 70k thesis
    await page.evaluate(() => {
      const ed = document.getElementById('editor');
      const p = ed.querySelector('p[data-ctx-target="1"]') || ed.querySelectorAll('p')[40];
      p.scrollIntoView({ block: 'center' });
      const r = document.createRange();
      r.setStart(p, 0);
      r.collapse(true);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await new Promise(r => setTimeout(r, 120));
    await page.click('#nav-chat');
    await page.waitForFunction(() => document.querySelector('.send-button') && !document.querySelector('#assistant-draft')?.disabled);
    capturedChatPayloads.length = 0;
    const ctxT0 = Date.now();
    await page.$eval('#assistant-draft', el => {
      el.value = '请结合前文提出的核心假设、具体抽样规模与工作台术语规范，评估当前这一章的讨论和全文末章结论是否连贯、用词是否一致？';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelectorAll('#ai-messages article').length >= 2 && document.getElementById('ai-stop')?.hidden);
    const chatRoundTripMs = Date.now() - ctxT0;
    const sentPrompt = capturedChatPayloads[0]?.messages?.find(m => m.role === 'user')?.content || '';
    const ctxIdx = sentPrompt.indexOf('工作台上下文');
    const injectedContext = ctxIdx >= 0 ? sentPrompt.slice(ctxIdx) : '';
    const longContextRecall = {
      hasZhixuLongContext: await page.evaluate(() => Boolean(window.ZhixuLongContext)),
      chatRoundTripMs,
      sentPromptChars: sentPrompt.length,
      injectedContextChars: injectedContext.length,
      hasCh1AndCh20InOutline: /第1章/.test(injectedContext) && /第20章/.test(injectedContext),
      hasChapter1HypothesisRecall: injectedContext.includes('认知脚手架双通道假设H1'),
      hasChapter3MethodRecall: injectedContext.includes('分层随机抽样N=480'),
      hasGlossaryTerm: injectedContext.includes('自我调节学习') && injectedContext.includes('自我调控学习')
    };

    // 6. Phase 2 Multi-Project IDB Incremental Persistence (5 x 70k chars = ~350k chars)
    const multiCtx = await browser.createBrowserContext();
    const multiPage = await multiCtx.newPage();
    await multiPage.setViewport({ width: 1440, height: 920 });
    multiPage.setDefaultTimeout(25000);
    multiPage.on('pageerror', e => errors.push(`multiPage: ${e.message}`));
    const multiSeed = (() => {
      const baseSeed = makeHeavyWorkspace(targetChars, 2);
      const templateProj = baseSeed.seed.projects[0];
      const projects = Array.from({ length: 5 }, (_, idx) => {
        const num = idx + 1;
        return {
          ...templateProj,
          id: `p-multi-${num}`,
          title: `多篇学位论文压测第${num}篇`,
          html: `<h2>第${num}篇 专属首章标识MARKER_PROJ_${num}</h2>` + templateProj.html,
          records: templateProj.records.map(r => ({ ...r }))
        };
      });
      const snapshots = {};
      for (const proj of projects) {
        snapshots[proj.id] = Array.from({ length: 2 }, (_, j) => ({
          ts: Date.now() - (j + 1) * 60000,
          title: proj.title,
          chars: baseSeed.charTotal,
          manual: j === 0,
          html: proj.html
        }));
      }
      return {
        ...baseSeed.seed,
        current: 'p-multi-1',
        projects,
        snapshots,
      };
    })();

    await multiPage.evaluateOnNewDocument(initSeed => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify(initSeed));
      }
    }, multiSeed);

    await multiPage.goto(origin, { waitUntil: 'load' });
    await multiPage.waitForFunction(() => document.querySelector('#editor')?.textContent?.includes('MARKER_PROJ_1'));
    await multiPage.evaluate(async () => {
      await window.ZhixuStorageEngine?.flushIdbWrites?.();
    });

    const editWriteMetrics = await multiPage.evaluate(async () => {
      window.ZhixuStore?.WorkspaceStore?.resetStats?.();
      const ed = document.getElementById('editor');
      const p = ed.querySelector('p');
      p.textContent = 'DELTATED_PROJECT_1_MARKER ' + p.textContent;
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('save-document')?.click();
      await window.ZhixuStorageEngine?.flushIdbWrites?.();
      await new Promise(r => setTimeout(r, 80));
      const lsRaw = localStorage.getItem('zhixu-workspace-v1') || '';
      const statsSnap = { ...(window.ZhixuStore?.WorkspaceStore?.stats || {}) };
      const statusText = document.getElementById('save-status')?.textContent || '';
      return {
        projectWritesDelta: statsSnap.projectWrites ?? -1,
        libraryWritesDelta: statsSnap.libraryWrites ?? -1,
        localStoragePayloadKB: Number((lsRaw.length / 1024).toFixed(1)),
        quotaFailed: statusText.includes('失败'),
        storageVersion: JSON.parse(lsRaw || '{}')._storageVersion || 1,
      };
    });

    await multiPage.select('#projects', 'p-multi-4');
    await multiPage.waitForFunction(() => document.querySelector('#editor')?.textContent?.includes('MARKER_PROJ_4'));
    await multiPage.evaluate(() => window.ZhixuStorageEngine?.flushIdbWrites?.());
    await multiPage.reload({ waitUntil: 'load' });
    await multiPage.waitForFunction(() => document.querySelector('#editor')?.textContent?.includes('MARKER_PROJ_4'));
    await multiPage.evaluate(() => window.ZhixuStorageEngine?.hydrateAll?.(window.workbenchChatState?.()));
    const multiIntegrity = await multiPage.evaluate(() => {
      const ws = window.workbenchChatState?.() || {};
      return {
        projectCount: (ws.projects || []).length,
        allFiveFullLength: (ws.projects || []).length === 5 && (ws.projects || []).every(p => (p.html || '').length > 50000),
        project1RetainedDeltaEdit: Boolean((ws.projects || []).find(p => p.id === 'p-multi-1')?.html?.includes('DELTATED_PROJECT_1_MARKER')),
        activeIsProject4: document.getElementById('projects')?.value === 'p-multi-4',
      };
    });
    const multiProjectIdbStress = {
      totalCharsApprox: multiSeed.projects.length * charTotal,
      ...editWriteMetrics,
      ...multiIntegrity,
    };
    await multiCtx.close();

    // 7. Phase 2 60-Page PDF Continuous Virtual Scroll Stress Test
    const pdfCtx = await browser.createBrowserContext();
    const pdfPage = await pdfCtx.newPage();
    await pdfPage.setViewport({ width: 1440, height: 920 });
    pdfPage.setDefaultTimeout(25000);
    pdfPage.on('pageerror', e => errors.push(`pdfPage: ${e.message}`));
    await pdfPage.evaluateOnNewDocument(() => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) {
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
          completed: true,
          profile: { role: '研究生', stage: '写作中' },
          current: 'p-pdf-bench',
          projects: [{ id: 'p-pdf-bench', title: '60页PDF虚拟滚动压测稿', html: '<p>正文初始段落</p>', records: [] }],
          library: [],
          snapshots: {}
        }));
      }
      window.__pdfLongTasks = [];
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            window.__pdfLongTasks.push({ startTime: entry.startTime, duration: entry.duration });
          }
        }).observe({ type: 'longtask', buffered: true });
      } catch (_) {}
    });
    await pdfPage.goto(origin, { waitUntil: 'load' });
    await pdfPage.waitForSelector('#nav-reading');
    await pdfPage.click('#nav-reading');
    await pdfPage.waitForFunction(() => !document.getElementById('reading-mode')?.hidden);
    const pdfOpenT0 = Date.now();
    await pdfPage.evaluate(async () => {
      const pdfBlob = await fetch('/bench-60p.pdf').then(r => r.blob());
      const dt = new DataTransfer();
      dt.items.add(new File([pdfBlob], 'Synthetic-60-Pages.pdf', { type: 'application/pdf' }));
      const input = document.getElementById('reading-input');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    });
    await pdfPage.waitForFunction(() => {
      const c = document.querySelector('#rw-pdf-page .rw-page-slot[data-page="1"] canvas');
      return Boolean(c && c.width > 0);
    }, { timeout: 15000 });
    const openToFirstPageMs = Date.now() - pdfOpenT0;
    const initialVStats = await pdfPage.evaluate(() => window.ReadingWorkbench?.getVirtualStats?.());

    // Clear longtask buffer before scroll sweeps
    await pdfPage.evaluate(() => { window.__pdfLongTasks.length = 0; });
    const canvasCaps = [initialVStats?.mountedCanvases || 0];
    const visitedPages = [];
    for (const target of [15, 35, 58]) {
      await pdfPage.evaluate(p => {
        const vp = document.getElementById('rw-viewport');
        const slot = document.querySelector(`.rw-page-slot[data-page="${p}"]`);
        if (vp && slot) {
          vp.scrollTop = slot.offsetTop + 4;
          vp.dispatchEvent(new Event('scroll'));
        }
      }, target);
      await pdfPage.waitForFunction(p => {
        const st = window.ReadingWorkbench?.getVirtualStats?.();
        const c = document.querySelector(`.rw-page-slot[data-page="${p}"] canvas`);
        return Boolean(st && st.activePage === p && c && c.width > 0);
      }, { timeout: 15000 }, target);
      await new Promise(r => setTimeout(r, 120));
      const snap = await pdfPage.evaluate(() => window.ReadingWorkbench?.getVirtualStats?.());
      canvasCaps.push(snap?.mountedCanvases || 0);
      visitedPages.push({ target, activePage: snap?.activePage, mountedCanvases: snap?.mountedCanvases });

      if (target === 35) {
        await pdfPage.click('[data-rw-tool="rect"]');
        await pdfPage.click('[data-rw-color="data"]');
        const rBox = await pdfPage.$eval('.rw-page-slot[data-page="35"]', el => {
          const r = el.getBoundingClientRect();
          return { x1: r.left + 80, y1: r.top + 120, x2: r.left + 210, y2: r.top + 185 };
        });
        await pdfPage.mouse.move(rBox.x1, rBox.y1);
        await pdfPage.mouse.down();
        await pdfPage.mouse.move(rBox.x2, rBox.y2, { steps: 5 });
        await pdfPage.mouse.up();
        await pdfPage.waitForFunction(() => document.querySelectorAll('.rw-page-slot[data-page="35"] svg.rw-anno-layer g[data-anno-id]').length >= 1);
      }
    }
    await pdfPage.waitForFunction(() => window.ReadingWorkbench?.getVirtualStats?.()?.indexComplete === true, { timeout: 15000 });
    await pdfPage.evaluate(() => {
      const vp = document.getElementById('rw-viewport');
      const slot = document.querySelector('.rw-page-slot[data-page="35"]');
      if (vp && slot) {
        vp.scrollTop = slot.offsetTop + 4;
        vp.dispatchEvent(new Event('scroll'));
      }
    });
    await pdfPage.waitForFunction(() => {
      const st = window.ReadingWorkbench?.getVirtualStats?.();
      return Boolean(st && st.activePage === 35 && document.querySelectorAll('.rw-page-slot[data-page="35"] svg.rw-anno-layer g[data-anno-id]').length >= 1);
    }, { timeout: 15000 });
    const pdfScrollSummary = await pdfPage.evaluate(async () => {
      await window.ZhixuStorageEngine?.flushIdbWrites?.();
      return {
        finalStats: window.ReadingWorkbench?.getVirtualStats?.(),
        longTasksCount: (window.__pdfLongTasks || []).length,
        page35AnnoCount: document.querySelectorAll('.rw-page-slot[data-page="35"] svg.rw-anno-layer g[data-anno-id]').length,
      };
    });
    const pdfVirtualScrollStress = {
      numPages: initialVStats?.numPages || 0,
      openToFirstPageMs,
      maxMountedCanvases: Math.max(...canvasCaps, pdfScrollSummary.finalStats?.mountedCanvases || 0),
      visitedPages,
      indexedPages: pdfScrollSummary.finalStats?.indexedPages || 0,
      indexComplete: Boolean(pdfScrollSummary.finalStats?.indexComplete),
      page35AnnoCount: pdfScrollSummary.page35AnnoCount,
      longTasksCount: pdfScrollSummary.longTasksCount,
    };
    await pdfCtx.close();

    const report = {
      timestamp: new Date().toISOString(),
      pageErrors: errors,
      snapshotScale,
      coldLoad,
      heavyEditing,
      heavyLibrary,
      viewSwitchMemory,
      longContextRecall,
      multiProjectIdbStress,
      pdfVirtualScrollStress
    };

    if (outPath) {
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await fs.writeFile(outPath, JSON.stringify(report, null, 2), 'utf8');
    }
    console.log(JSON.stringify(report, null, 2));
    if (errors.length) {
      console.error('PAGE_ERRORS:', errors);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
