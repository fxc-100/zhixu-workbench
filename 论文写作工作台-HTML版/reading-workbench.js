(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const core = window.ReadingCore;
  const assetRoot = new URL('vendor/pdfjs/', document.baseURI).href;
  const moduleUrl = new URL('pdf.min.js', assetRoot).href;
  const sample = [
    { prompt: '论文的核心观点是什么？', answer: '在这项模拟研究中，提取练习改善了七天后的回忆表现，两组的即时表现接近。', find: 'Retrieval practice improved recall after seven days, while immediate recall was similar.' },
    { prompt: '两组的结果差多少？', answer: '七天后的回忆率为 67% 和 52%，相差 15 个百分点。即时测验相差 2 个百分点。', find: 'After seven days, the retrieval group recalled 67% of ideas versus 52% for rereading.' },
    { prompt: '实验是怎么分组的？', answer: '120 名本科生被随机分到提取练习组和重读组。两组阅读同一篇材料，学习时间相同。', find: 'We randomly assigned 120 undergraduates to retrieval practice or rereading.' },
  ];
  const SEMANTICS = {
    claim: { id: 'claim', label: '核心论点', short: '论点', hex: '#d97706', fill: 'rgba(245, 158, 11, 0.25)', stroke: '#d97706' },
    method: { id: 'method', label: '研究方法', short: '方法', hex: '#059669', fill: 'rgba(16, 185, 129, 0.22)', stroke: '#059669' },
    data: { id: 'data', label: '关键数据', short: '数据', hex: '#2563eb', fill: 'rgba(59, 130, 246, 0.22)', stroke: '#2563eb' },
    question: { id: 'question', label: '存疑待核', short: '存疑', hex: '#dc2626', fill: 'rgba(239, 68, 68, 0.22)', stroke: '#dc2626' },
  };
  const SEMANTIC_ORDER = ['claim', 'method', 'data', 'question'];
  const TOOL_LABELS = { highlight: '划词高亮', freehand: '手绘圈画', rect: '矩形框选', ellipse: '椭圆圈点' };

  const MAX_MOUNTED_PAGES = 5;
  const MAX_RASTERS = 6;
  const INDEX_BATCH_SIZE = 3;
  const SLOT_GAP = 14;
  let hooks, active, generation = 0, panel = 'find', pdfModule;
  let activeTool = 'select', activeColor = 'claim', showAnnotations = true, colorFilter = '';
  let aiController = null, aiClaims = [], aiSummaryNote = '', pulseAnnoId = '';

  const getPdf = () => pdfModule ||= import(moduleUrl).then(pdf => {
    pdf.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', assetRoot).href;
    return pdf;
  }).catch(error => { pdfModule = null; throw error; });

  function openPdfDocument(pdf, bytes) {
    return pdf.getDocument({
      data: bytes, isEvalSupported: false,
      cMapUrl: new URL('cmaps/', assetRoot).href, cMapPacked: true,
      standardFontDataUrl: new URL('standard_fonts/', assetRoot).href,
      wasmUrl: new URL('wasm/', assetRoot).href,
    });
  }

  async function readArticleText(file, { maxPages = Infinity, signal } = {}) {
    const [pdf, bytes] = await Promise.all([getPdf(), file.arrayBuffer()]);
    const task = openPdfDocument(pdf, bytes);
    try {
      const doc = await task.promise;
      const pages = [];
      for (let number = 1; number <= Math.min(doc.numPages, maxPages); number++) {
        signal?.throwIfAborted();
        const page = await doc.getPage(number);
        const content = await page.getTextContent();
        const lines = [];
        let line = '';
        for (const item of content.items) {
          if (typeof item.str !== 'string') continue;
          line += item.str;
          if (item.hasEOL) { if (line.trim()) lines.push(line.trim()); line = ''; }
        }
        if (line.trim()) lines.push(line.trim());
        pages.push({ number, lines });
        page.cleanup();
      }
      return pages;
    } finally { await task.destroy(); }
  }

  function semanticInfo(id) {
    return SEMANTICS[id] || SEMANTICS.claim;
  }

  function getAnnotations(key) {
    if (!key || !hooks?.annotations) return [];
    const list = hooks.annotations(key);
    return Array.isArray(list) ? list : [];
  }

  function saveAnnotations(key, list) {
    if (!key || !hooks?.saveAnnotations) return false;
    return hooks.saveAnnotations(key, list);
  }

  function init(options) {
    hooks = options;
    $('reading-tools').innerHTML = `
      <div class="rw-layout">
        <div class="rw-original" aria-label="PDF 原文">
          <div class="rw-pagebar">
            <div class="rw-pages"><button type="button" class="rw-icon" id="rw-prev" aria-label="上一页">‹</button><label class="sr-only" for="rw-page">页码</label><input id="rw-page" type="number" min="1" value="1"><span id="rw-total"></span><button type="button" class="rw-icon" id="rw-next" aria-label="下一页">›</button></div>
            <div class="rw-zoom-group" role="group" aria-label="页面缩放">
              <button type="button" class="rw-icon" id="rw-zoom-out" aria-label="缩小" title="缩小">−</button>
              <button type="button" class="button small rw-zoom-readout" id="rw-zoom-fit" title="恢复适宽">100%</button>
              <button type="button" class="rw-icon" id="rw-zoom-in" aria-label="放大" title="放大">＋</button>
            </div>
            <button type="button" class="button small" id="rw-save-selection" disabled>收藏选文</button>
            <button type="button" class="button small" id="rw-manual">框选提取</button>
          </div>
          <div class="rw-anno-bar" role="toolbar" aria-label="勾画圈点工具">
            <div class="rw-tool-group" role="group" aria-label="标注工具">
              <button type="button" class="rw-tool-btn" data-rw-tool="select" aria-pressed="true" title="选中文字或点击已有标注">选字</button>
              <button type="button" class="rw-tool-btn" data-rw-tool="freehand" aria-pressed="false" title="自由手绘笔勾画">手绘笔</button>
              <button type="button" class="rw-tool-btn" data-rw-tool="rect" aria-pressed="false" title="画矩形框标注">矩形框</button>
              <button type="button" class="rw-tool-btn" data-rw-tool="ellipse" aria-pressed="false" title="画椭圆圈点">椭圆圈</button>
              <button type="button" class="rw-tool-btn" data-rw-tool="eraser" aria-pressed="false" title="点击已有标注即可擦除">橡皮擦</button>
            </div>
            <div class="rw-color-group" role="group" aria-label="语义颜色">
              ${SEMANTIC_ORDER.map(id => {
                const s = SEMANTICS[id];
                return `<button type="button" class="rw-color-dot" data-rw-color="${id}" aria-pressed="${id === activeColor}" title="${s.label}" aria-label="${s.label}" style="--dot:${s.hex}"></button>`;
              }).join('')}
            </div>
            <button type="button" class="button small" id="rw-toggle-annos" aria-pressed="true" title="隐藏或显示勾画标注">显隐标注</button>
            <button type="button" class="button small rw-ai-trigger" id="rw-ai-extract-doc" title="一键提取整篇论文的核心论据">✨ AI 提炼论据</button>
          </div>
          <div id="rw-scan-hint" class="rw-scan-hint" hidden>
            <p id="rw-scan-status" role="status"></p>
            <button type="button" class="button small" id="rw-scan-select">矩形框选</button>
          </div>
          <div class="rw-viewport" id="rw-viewport" tabindex="0" aria-label="PDF 页面，可滚动">
            <div class="rw-pdf-page" id="rw-pdf-page"></div>
            <div id="rw-selection-toolbar" class="rw-selection-toolbar" role="toolbar" aria-label="选区快捷操作" hidden>
              ${SEMANTIC_ORDER.map(id => `<button type="button" class="rw-sel-dot" data-sel-color="${id}" title="高亮：${SEMANTICS[id].label}" aria-label="高亮：${SEMANTICS[id].label}" style="--dot:${SEMANTICS[id].hex}"></button>`).join('')}
              <span class="rw-sel-sep" aria-hidden="true"></span>
              <button type="button" data-sel-action="note">写笔记</button>
              <button type="button" data-sel-action="ai">AI 提炼</button>
              ${hooks.insertToManuscript ? '<button type="button" data-sel-action="insert">引用</button>' : ''}
            </div>
            <div id="rw-anno-popover" class="rw-anno-popover" role="dialog" aria-label="标注批注" hidden></div>
          </div>
          <p id="rw-page-status" class="sr-only" role="status"></p>
        </div>
        <aside class="rw-sidebar" aria-label="精读工具">
          <div class="rw-tabs" aria-label="精读工具视图">
            <button type="button" data-rw-tab="find" aria-pressed="true">原文定位</button><button type="button" data-rw-tab="figures" aria-pressed="false">图表目录 <span id="rw-count"></span></button><button type="button" data-rw-tab="saved" aria-pressed="false">笔记批注</button><button type="button" data-rw-tab="ai" aria-pressed="false">AI 论据</button>
          </div>
          <section id="rw-find" class="rw-panel" aria-label="原文定位">
            <form id="rw-query-form" class="rw-search"><label for="rw-query">这篇论文里，你想找什么？</label><div><input type="search" id="rw-query" maxlength="250" placeholder="输入问题、关键词或原句" required><button class="button primary small">定位</button></div></form>
            <div id="rw-suggestions" class="rw-suggestions"></div>
            <div id="rw-results" aria-live="polite"></div>
          </section>
          <section id="rw-figures" class="rw-panel" aria-label="图表目录" hidden>
            <div class="rw-list-heading"><h2>原文图表</h2><button type="button" class="button small" id="rw-batch" disabled>导出所选</button></div>
            <p class="rw-hint">按原文页码排列。可调整框选范围，表格数据可核对后导出。</p>
            <div id="rw-figure-list"></div>
          </section>
          <section id="rw-saved" class="rw-panel" aria-label="笔记与批注" hidden>
            <div class="rw-list-heading">
              <h2>笔记批注</h2>
              <div class="rw-export-actions">
                <button type="button" class="button small" id="rw-export-md" title="导出为 Markdown 读书笔记">导出 MD</button>
                <button type="button" class="button small" id="rw-export-docx" title="导出为 Word 读书笔记">导出 Word</button>
                <label class="sr-only" for="rw-scope">笔记范围</label>
                <select id="rw-scope"><option value="current">当前文献</option><option value="all">全部文献</option></select>
              </div>
            </div>
            <details class="rw-summary-box" open>
              <summary>全文阅读总结与随笔 <span id="rw-summary-state" class="rw-hint"></span></summary>
              <textarea id="rw-doc-summary" rows="3" maxlength="8000" placeholder="随时写下本文的核心观点、方法评价或阅读灵感（自动保存）…"></textarea>
            </details>
            <div class="rw-color-filter" role="group" aria-label="按语义色筛选">
              <button type="button" class="rw-filter-pill" data-rw-color-filter="" aria-pressed="true">全部</button>
              ${SEMANTIC_ORDER.map(id => `<button type="button" class="rw-filter-pill" data-rw-color-filter="${id}" aria-pressed="false"><i style="background:${SEMANTICS[id].hex}"></i>${SEMANTICS[id].short}</button>`).join('')}
            </div>
            <label class="rw-topic-filter" for="rw-topic-filter">研究问题<select id="rw-topic-filter"><option value="">全部问题</option></select></label>
            <div id="rw-saved-list"></div>
          </section>
          <section id="rw-ai" class="rw-panel" aria-label="AI 论据提取" hidden>
            <div class="rw-list-heading">
              <h2>AI 重要论据提取</h2>
              <button type="button" class="button small" id="rw-ai-stop" hidden>停止</button>
            </div>
            <p class="rw-hint">AI 辅助梳理核心论点、方法、数据与存疑点。结果仅供线索参考，请点击「定位原文」核实后再写入论文。</p>
            <div class="rw-ai-actions">
              <button type="button" class="button small primary" id="rw-ai-run-doc">✨ 提取整篇论据</button>
              <button type="button" class="button small" id="rw-ai-run-page">🔍 提炼当前页</button>
            </div>
            <p id="rw-ai-status" class="rw-hint" role="status"></p>
            <div id="rw-ai-results"></div>
          </section>
        </aside>
      </div>`;

    $('reading-tools').querySelectorAll('[data-rw-tab]').forEach(button => button.onclick = () => showPanel(button.dataset.rwTab));
    $('reading-tools').querySelectorAll('[data-rw-tool]').forEach(button => button.onclick = () => setTool(button.dataset.rwTool));
    $('rw-scan-select').onclick = async () => {
      const model = active;
      const range = model?.sparseTextRange;
      if (!range) return;
      if (model.page < range.first || model.page > range.last) await go(range.first);
      if (active !== model || model.closing) return;
      if (!showAnnotations) $('rw-toggle-annos').click();
      setTool('rect');
      model.scanRegionPending = true;
      $('reading-tools').querySelector('[data-rw-tool="rect"]')?.focus({ preventScroll: true });
    };
    $('reading-tools').querySelectorAll('[data-rw-color]').forEach(button => button.onclick = () => setColor(button.dataset.rwColor));
    $('reading-tools').querySelectorAll('[data-rw-color-filter]').forEach(button => button.onclick = () => {
      colorFilter = button.dataset.rwColorFilter;
      $('reading-tools').querySelectorAll('[data-rw-color-filter]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      renderSaved();
    });

    $('rw-toggle-annos').onclick = () => {
      showAnnotations = !showAnnotations;
      $('rw-toggle-annos').setAttribute('aria-pressed', String(showAnnotations));
      $('rw-toggle-annos').textContent = showAnnotations ? '显隐标注' : '显示标注';
      $('rw-pdf-page').querySelectorAll('.rw-anno-layer').forEach(layer => { layer.hidden = !showAnnotations; });
    };

    $('rw-zoom-out').onclick = () => setZoom((active?.zoom || 1) - 0.15);
    $('rw-zoom-in').onclick = () => setZoom((active?.zoom || 1) + 0.15);
    $('rw-zoom-fit').onclick = () => setZoom(1);

    $('rw-query-form').onsubmit = event => {
      event.preventDefault();
      runQuery($('rw-query').value.trim());
    };
    $('rw-prev').onclick = () => go(active.page - 1);
    $('rw-next').onclick = () => go(active.page + 1);
    $('rw-page').onchange = () => go(Number($('rw-page').value) || active.page);
    $('rw-page').onkeydown = event => { if (event.key === 'Enter') $('rw-page').blur(); };
    $('rw-manual').onclick = () => {
      const model = active;
      const { width, height } = model.view;
      const region = { x: width * .16, y: height * .26, w: width * .68, h: height * .42 };
      editRegion({ id: `manual-${Date.now()}`, page: model.page, type: 'figure', label: '框选', caption: '', region }, true);
    };
    $('rw-scope').onchange = renderSaved;
    $('rw-topic-filter').onchange = renderSaved;
    $('rw-batch').onclick = batch;
    $('rw-save-selection').onclick = () => { if (active?.selectedText) saveDialog(active.selectedText); };
    $('rw-export-md').onclick = exportMarkdownNotes;
    $('rw-export-docx').onclick = exportWordNotes;

    let summaryTimer = null;
    $('rw-doc-summary').addEventListener('input', () => {
      if (!active) return;
      $('rw-summary-state').textContent = '保存中…';
      clearTimeout(summaryTimer);
      const key = active.key, val = $('rw-doc-summary').value;
      summaryTimer = setTimeout(() => {
        if (hooks.saveSummary?.(key, val)) $('rw-summary-state').textContent = '已自动保存';
        else $('rw-summary-state').textContent = '保存失败';
      }, 250);
    });

    $('rw-ai-extract-doc').onclick = () => { showPanel('ai'); runDocExtraction(); };
    $('rw-ai-run-doc').onclick = runDocExtraction;
    $('rw-ai-run-page').onclick = () => runPageOrSelectionExtraction(active?.selectedText?.quote || '', active?.page);
    $('rw-ai-stop').onclick = () => { aiController?.abort(); aiController = null; };

    const selBar = $('rw-selection-toolbar');
    selBar.addEventListener('mousedown', e => e.preventDefault());
    selBar.querySelectorAll('[data-sel-color]').forEach(btn => btn.onclick = () => {
      if (!active?.selectedText) return;
      setColor(btn.dataset.selColor);
      createHighlightFromSelection(active.selectedText, btn.dataset.selColor);
    });
    selBar.querySelectorAll('[data-sel-action]').forEach(btn => btn.onclick = async () => {
      const sel = active?.selectedText;
      if (!sel) return;
      const act = btn.dataset.selAction;
      hideSelectionToolbar();
      if (act === 'note') saveDialog({ ...sel, color: activeColor });
      else if (act === 'ai') { showPanel('ai'); await runPageOrSelectionExtraction(sel.quote, sel.page); }
      else if (act === 'insert' && hooks.insertToManuscript) {
        await hooks.insertToManuscript({
          title: active.source.title,
          sample: !!active.source.sample,
          attachments: active.source.id ? [{ id: active.source.id }] : [],
          entry: sel,
        });
      }
    });

    document.addEventListener('selectionchange', () => {
      const selection = window.getSelection();
      const anchorEl = selection?.anchorNode ? (selection.anchorNode.nodeType === 1 ? selection.anchorNode : selection.anchorNode.parentElement) : null;
      const slot = anchorEl?.closest?.('.rw-page-slot');
      const pageNum = Number(slot?.dataset.page) || 0;
      const entry = (pageNum && active?.mounted?.get(pageNum)) || null;
      const layer = entry?.layer || null;
      const text = selection?.toString().replace(/\s+/g, ' ').trim();
      const valid = Boolean(activeTool === 'select' && entry?.view && layer && text && layer.contains(selection.anchorNode) && layer.contains(selection.focusNode));
      $('rw-save-selection').disabled = !valid;
      if (!valid) { hideSelectionToolbar(); return; }
      const parent = slot.getBoundingClientRect();
      const scale = entry.view.width / parent.width;
      const rects = [...selection.getRangeAt(0).getClientRects()].filter(rect => rect.width > 0);
      const boxes = rects.map(rect => ({ x: (rect.x - parent.x) * scale, y: (rect.y - parent.y) * scale, w: rect.width * scale, h: rect.height * scale }));
      active.selectedText = { type: 'quote', quote: text.slice(0, 2400), page: pageNum, boxes };
      positionSelectionToolbar(selection.getRangeAt(0).getBoundingClientRect());
    });

    $('rw-viewport').addEventListener('scroll', () => {
      hideSelectionToolbar();
      hideAnnoPopover();
      const model = active;
      if (!model?.doc || !model.slots?.size) return;
      if (model.scrollRaf) return;
      model.scrollRaf = requestAnimationFrame(() => {
        model.scrollRaf = 0;
        if (active !== model || !model.doc) return;
        const vp = $('rw-viewport');
        if (!vp) return;
        if (model.programmaticLock && performance.now() < model.programmaticLock.until && Math.abs(vp.scrollTop - model.programmaticLock.scrollTop) <= 2) {
          reconcileVirtualWindow(model, model.page);
          return;
        }
        model.programmaticLock = null;
        const focusY = vp.scrollTop + vp.clientHeight * 0.25;
        const nextPage = findPageAtScrollY(model, focusY);
        if (nextPage && nextPage !== model.page) {
          setActivePageMeta(model, nextPage);
        }
        reconcileVirtualWindow(model, model.page);
      });
    }, { passive: true });

    $('rw-pdf-page').addEventListener('click', event => {
      const model = active;
      if (!model || activeTool !== 'select' || !showAnnotations) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      const slot = event.target.closest('.rw-page-slot');
      const pageNum = Number(slot?.dataset.page) || 0;
      const entry = pageNum ? model.mounted?.get(pageNum) : null;
      if (!entry?.svg || !entry?.view) return;
      const rect = entry.svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const pt = {
        x: Math.max(0, Math.min(entry.view.width, (event.clientX - rect.left) / rect.width * entry.view.width)),
        y: Math.max(0, Math.min(entry.view.height, (event.clientY - rect.top) / rect.height * entry.view.height)),
      };
      const hit = hitAnnotation(getAnnotations(model.key).filter(a => a.page === pageNum), pt.x, pt.y);
      if (!hit) return;
      const g = entry.svg.querySelector(`[data-anno-id="${hit.id}"]`);
      if (g) openAnnoPopover(hit, g);
    });

    document.addEventListener('pointerdown', event => {
      const pop = $('rw-anno-popover');
      if (pop && !pop.hidden && !pop.contains(event.target) && !event.target.closest('[data-anno-id]')) {
        hideAnnoPopover();
      }
    });

    new ResizeObserver(() => {
      const model = active;
      if (!model?.doc || $('reading-tools').hidden) return;
      const refDim = model.slotDims.get(model.page) || model.defaultView;
      const firstSlot = model.slots?.get(model.page) || model.slots?.get(1);
      if (refDim && firstSlot && Math.abs(widthFor(refDim) - firstSlot.offsetWidth) > 2) {
        relayoutVirtualStack(model);
      } else if (firstSlot) {
        const viewport = $('rw-viewport');
        if (findPageAtScrollY(model, viewport.scrollTop + viewport.clientHeight * 0.25) !== model.page) {
          viewport.scrollTop = model.slotTops[model.page - 1].top;
        }
      }
    }).observe($('rw-viewport'));
  }

  function setTool(tool) {
    if (active && tool !== 'rect') active.scanRegionPending = false;
    activeTool = tool;
    $('reading-tools').querySelectorAll('[data-rw-tool]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.rwTool === tool)));
    hideSelectionToolbar();
    hideAnnoPopover();
    $('rw-pdf-page')?.querySelectorAll('.rw-anno-layer').forEach(layer => { layer.dataset.tool = tool; });
  }

  function setColor(color) {
    activeColor = SEMANTICS[color] ? color : 'claim';
    $('reading-tools').querySelectorAll('[data-rw-color]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.rwColor === activeColor)));
  }

  function setZoom(next) {
    if (!active?.doc) return;
    active.zoom = Math.max(0.7, Math.min(2.2, Math.round(next * 100) / 100));
    $('rw-zoom-fit').textContent = `${Math.round(active.zoom * 100)}%`;
    relayoutVirtualStack(active);
  }

  function hideSelectionToolbar() {
    const bar = $('rw-selection-toolbar');
    if (bar) bar.hidden = true;
  }

  function positionSelectionToolbar(rect) {
    const vp = $('rw-viewport'), bar = $('rw-selection-toolbar');
    if (!vp || !bar || !rect.width) return;
    bar.hidden = false;
    const vRect = vp.getBoundingClientRect();
    const bw = bar.offsetWidth || 220, bh = bar.offsetHeight || 36;
    const left = Math.max(8, Math.min(rect.left - vRect.left + rect.width / 2 - bw / 2, vp.clientWidth - bw - 8));
    const topAbove = rect.top - vRect.top - bh - 8;
    const top = topAbove > 6 ? topAbove : Math.min(vp.clientHeight - bh - 8, rect.bottom - vRect.top + 8);
    bar.style.left = `${Math.round((vp.scrollLeft || 0) + left)}px`;
    bar.style.top = `${Math.round((vp.scrollTop || 0) + Math.max(6, top))}px`;
  }

  function hideAnnoPopover() {
    const pop = $('rw-anno-popover');
    if (pop) { pop.hidden = true; pop.replaceChildren(); }
  }

  function createHighlightFromSelection(sel, color) {
    if (!active) return;
    const item = {
      id: `anno-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      page: sel.page,
      tool: 'highlight',
      color: color || activeColor,
      boxes: sel.boxes,
      quote: sel.quote,
      note: '',
      createdAt: Date.now(),
    };
    const next = [item, ...getAnnotations(active.key)];
    if (saveAnnotations(active.key, next)) {
      window.getSelection()?.removeAllRanges();
      hideSelectionToolbar();
      renderAnnotations(sel.page);
      if (panel === 'saved') renderSaved();
      hooks.toast(`已高亮（${semanticInfo(item.color).label}）`);
    }
  }

  function releaseMountedSlot(model, pageNum) {
    const entry = model?.mounted?.get(pageNum);
    if (!entry) return;
    entry.textLayer?.cancel?.();
    if (entry.canvas) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    const slot = model.slots?.get(pageNum);
    if (slot) slot.replaceChildren();
    if (!model.rasters?.has(pageNum)) entry.pdfPage?.cleanup?.();
    model.mounted.delete(pageNum);
  }

  function close() {
    generation++;
    aiController?.abort();
    aiController = null;
    const model = active;
    active = null;
    aiClaims = [];
    aiSummaryNote = '';
    pulseAnnoId = '';
    hideSelectionToolbar();
    hideAnnoPopover();
    if (model) {
      model.closing = true;
      if (model.scrollRaf) cancelAnimationFrame(model.scrollRaf);
      model.observer?.disconnect();
      for (const pageNum of [...(model.mounted?.keys() || [])]) releaseMountedSlot(model, pageNum);
      for (const pending of model.rasters?.values() || []) {
        pending?.then?.(res => {
          if (res?.canvas) { res.canvas.width = 0; res.canvas.height = 0; }
          res?.page?.cleanup?.();
        }).catch(() => {});
      }
      model.rasters?.clear();
      model.slots?.clear();
      if (model.task) model.task.destroy().catch(() => {});
    }
    $('reading-tools').hidden = true;
    const stack = $('rw-pdf-page');
    stack.classList.remove('rw-pdf-stack');
    stack.style.width = '';
    stack.style.height = '';
    stack.replaceChildren();
    $('rw-figure-list').replaceChildren();
    $('reading-load-status').hidden = true;
  }

  function setActivePageMeta(model, pageNum) {
    model.page = pageNum;
    model.view = model.slotDims.get(pageNum) || model.defaultView;
    $('rw-page').value = pageNum;
    $('rw-prev').disabled = pageNum <= 1;
    $('rw-next').disabled = pageNum >= (model.doc?.numPages || 1);
    $('rw-manual').disabled = false;
    $('rw-page-status').textContent = `第 ${pageNum} 页 / 共 ${model.doc?.numPages || 1} 页`;
    window.dispatchEvent(new Event('workbench-reading-context'));
  }

  function slotSize(model, pageNum, availableWidth) {
    const dim = model.slotDims.get(pageNum) || model.defaultView || { width: 612, height: 792 };
    const width = widthFor(dim, availableWidth);
    const height = Math.max(100, Math.round(width * dim.height / dim.width));
    return { dim, width, height };
  }

  function recomputeSlotTops(model) {
    const viewport = $('rw-viewport');
    const availableWidth = viewport.clientWidth;
    const previous = model.slotTops[model.page - 1];
    const scrollTop = viewport.scrollTop;
    const focusOffset = viewport.clientHeight * 0.25;
    const tops = [];
    let y = 0;
    const count = model.doc?.numPages || 0;
    for (let n = 1; n <= count; n++) {
      const slot = model.slots.get(n);
      const { width, height } = slotSize(model, n, availableWidth);
      if (slot) {
        slot.style.width = `${width}px`;
        slot.style.height = `${height}px`;
      }
      tops.push({ page: n, top: y, bottom: y + height });
      y += height + SLOT_GAP;
    }
    model.slotTops = tops;
    const next = tops[model.page - 1];
    if (!previous || !next || (model.page === 1 && scrollTop === 0)) return;
    if (previous.top !== next.top || previous.bottom !== next.bottom) {
      const prevH = previous.bottom - previous.top;
      const nextH = next.bottom - next.top;
      if (Math.abs(prevH - nextH) <= 1) {
        viewport.scrollTop = Math.max(0, scrollTop + (next.top - previous.top));
      } else {
        const fraction = (scrollTop + focusOffset - previous.top) / prevH;
        const insidePage = Math.min(0.9, Math.max(0.1, fraction));
        viewport.scrollTop = Math.max(0, next.top + nextH * insidePage - focusOffset);
      }
    }
  }

  function findPageAtScrollY(model, y) {
    const tops = model.slotTops;
    if (!tops?.length) return model.page || 1;
    let lo = 0, hi = tops.length - 1, ans = 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (tops[mid].top <= y) {
        ans = tops[mid].page;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  function buildVirtualStack(model) {
    const stack = $('rw-pdf-page');
    stack.classList.add('rw-pdf-stack');
    const baseW = widthFor(model.defaultView);
    stack.style.width = `${baseW}px`;
    stack.style.height = 'auto';
    model.slots.clear();
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= model.doc.numPages; n++) {
      const slot = document.createElement('div');
      slot.className = 'rw-page-slot';
      slot.dataset.page = String(n);
      model.slots.set(n, slot);
      frag.append(slot);
    }
    stack.replaceChildren(frag);
    recomputeSlotTops(model);
  }

  function setupVirtualObserver(model) {
    model.observer?.disconnect();
    const vp = $('rw-viewport');
    if (!vp || typeof IntersectionObserver !== 'function') return;
    model.observer = new IntersectionObserver(entries => {
      if (active !== model || model.closing) return;
      for (const entry of entries) {
        const p = Number(entry.target.dataset.page);
        if (!p) continue;
        if (entry.isIntersecting) model.visiblePages.add(p);
        else model.visiblePages.delete(p);
      }
      reconcileVirtualWindow(model, model.page);
    }, { root: vp, rootMargin: '420px 0px', threshold: [0, 0.05] });
    for (const slot of model.slots.values()) model.observer.observe(slot);
  }

  function relayoutVirtualStack(model) {
    if (!model?.doc) return;
    const stack = $('rw-pdf-page');
    stack.style.width = `${widthFor(model.defaultView)}px`;
    recomputeSlotTops(model);
    const keep = [...model.mounted.keys()];
    for (const p of keep) releaseMountedSlot(model, p);
    reconcileVirtualWindow(model, model.page);
  }

  async function open(blob, source, jump, resumePage = 1) {
    const nextGeneration = generation + 1;
    close();
    const status = $('reading-load-status');
    status.hidden = false;
    status.textContent = '正在读取 PDF 首屏…';
    $('reading-native').disabled = true;
    const model = active = {
      source,
      blob,
      page: 1,
      zoom: 1,
      assets: [],
      index: [],
      pages: [],
      inspectedSet: new Set(),
      rasters: new Map(),
      slots: new Map(),
      slotDims: new Map(),
      slotTops: [],
      mounted: new Map(),
      mounting: new Map(),
      visiblePages: new Set(),
      desiredPages: new Set(),
      checked: new Set(),
      selectedText: null,
      pageRequest: 0,
      indexedPages: 0,
      indexComplete: false,
      pendingHighlights: null,
      pendingQuery: '',
      scrollRaf: 0,
    };
    $('rw-zoom-fit').textContent = '100%';
    setTool('select');
    if (location.protocol === 'file:') {
      status.textContent = '从工作台启动器打开，可使用文献精读、勾画圈点和图表提取。';
      return;
    }
    try {
      const [pdf, bytes] = await Promise.all([getPdf(), blob.arrayBuffer()]);
      if (nextGeneration !== generation) return;
      model.pdf = pdf;
      model.task = openPdfDocument(pdf, bytes);
      model.doc = await model.task.promise;
      if (nextGeneration !== generation) return;
      model.key = model.source.sample ? 'zhixu-reading-sample-v1' : model.doc.fingerprints[0];

      const startPage = Math.min(model.doc.numPages, Math.max(1, Math.trunc(jump?.page || resumePage)));
      const firstPdfPage = await model.doc.getPage(startPage);
      if (nextGeneration !== generation) return;
      const firstView = firstPdfPage.getViewport({ scale: 1 });
      model.defaultView = { width: firstView.width, height: firstView.height };
      model.slotDims.set(startPage, model.defaultView);
      model.view = model.defaultView;

      try {
        const firstInspected = await core.inspectPage(firstPdfPage, pdf);
        if (nextGeneration !== generation) return;
        model.pages.push(firstInspected);
        model.inspectedSet.add(startPage);
        model.indexedPages = 1;
        model.assets = core.figures(model.pages);
        model.index = core.sentences(model.pages);
      } catch {
        model.partial = true;
      }

      $('rw-total').textContent = `/ ${model.doc.numPages}`;
      $('rw-page').max = model.doc.numPages;
      $('rw-count').textContent = model.assets.length;
      $('rw-query').value = '';
      $('rw-scope').value = jump ? 'all' : 'current';
      $('rw-topic-filter').value = '';
      $('rw-doc-summary').value = hooks.summary?.(model.key) || '';
      $('rw-summary-state').textContent = $('rw-doc-summary').value ? '已保存' : '';
      $('rw-ai-results').replaceChildren();
      $('rw-ai-status').textContent = '';
      refreshScanHint(model);
      $('reading-tools').hidden = false;
      $('reading-frame').hidden = true;
      $('reading-native').disabled = false;

      buildVirtualStack(model);
      setupVirtualObserver(model);
      renderSuggestions();
      renderFigures();
      showPanel(jump ? 'saved' : 'find');
      if (model.index.length) runQuery(sample[0].prompt);
      else $('rw-results').innerHTML = '<p class="rw-empty">正在后台建立全文索引，可先浏览当前页或使用自由勾画圈点…</p>';

      const boxes = jump ? await resolveJumpBoxes(model, startPage, jump) : [];
      if (nextGeneration !== generation || active !== model) return;
      await go(startPage, boxes, jump || null);
      if (nextGeneration !== generation) return;
      void startBackgroundIndex(model, nextGeneration);
    } catch (error) {
      if (nextGeneration !== generation) return;
      status.textContent = error?.name === 'PasswordException' ? '此 PDF 需要密码，可切换到原始阅读器打开。' : '精读组件未能打开此 PDF，可使用下方的原始阅读器。';
      $('reading-tools').hidden = true;
      $('reading-frame').hidden = false;
    }
  }

  async function startBackgroundIndex(model, expectedGen) {
    const status = $('reading-load-status');
    const limit = Math.min(model.doc.numPages, 100);
    const pendingPages = [];
    for (let n = 1; n <= limit; n++) {
      if (!model.inspectedSet.has(n)) pendingPages.push(n);
    }
    let dimsDirty = false;
    for (let i = 0; i < pendingPages.length; i += INDEX_BATCH_SIZE) {
      if (expectedGen !== generation || active !== model || model.closing) return;
      const slice = pendingPages.slice(i, i + INDEX_BATCH_SIZE);
      for (const pageNumber of slice) {
        if (expectedGen !== generation || active !== model || model.closing) return;
        try {
          const pdfPage = await model.doc.getPage(pageNumber);
          if (expectedGen !== generation || active !== model || model.closing) return;
          const v = pdfPage.getViewport({ scale: 1 });
          const prevDim = model.slotDims.get(pageNumber);
          if (!prevDim || Math.abs(prevDim.width - v.width) > 0.5 || Math.abs(prevDim.height - v.height) > 0.5) {
            model.slotDims.set(pageNumber, { width: v.width, height: v.height });
            dimsDirty = true;
          }
          const inspected = await core.inspectPage(pdfPage, model.pdf);
          if (expectedGen !== generation || active !== model || model.closing) return;
          model.pages.push(inspected);
          model.inspectedSet.add(pageNumber);
          if (!model.mounted.has(pageNumber) && !model.rasters.has(pageNumber)) pdfPage.cleanup();
        } catch {
          model.partial = true;
        }
      }
      model.pages.sort((a, b) => a.number - b.number);
      model.indexedPages = model.inspectedSet.size;
      if (!model.sparseTextRange) refreshScanHint(model);
      model.assets = core.figures(model.pages);
      model.index = core.sentences(model.pages);
      $('rw-count').textContent = model.assets.length;
      if (dimsDirty) {
        dimsDirty = false;
        recomputeSlotTops(model);
      }
      if (status && limit > 3) {
        status.hidden = false;
        status.textContent = `后台建索引中（${model.indexedPages} / ${limit} 页）…`;
      }
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    if (expectedGen !== generation || active !== model || model.closing) return;
    model.partial ||= limit < model.doc.numPages;
    model.indexComplete = true;
    refreshScanHint(model);
    model.assets = core.figures(model.pages);
    model.index = core.sentences(model.pages);
    $('rw-count').textContent = model.assets.length;
    renderFigures();
    if (model.pendingQuery) {
      const q = model.pendingQuery;
      model.pendingQuery = '';
      runQuery(q);
    } else if (model.page === 1 && model.index.length && $('rw-results')?.querySelector('.rw-empty')) {
      runQuery(sample[0].prompt);
    }
    if (!model.index.length) {
      status.hidden = false;
      status.textContent = '未识别到可检索文字（可能是扫描版 PDF），仍可自由手绘圈点并使用 AI 识图提炼。';
      if (!$('rw-results').querySelector('.rw-card')) {
        $('rw-results').innerHTML = '<p class="rw-empty">这份 PDF 没有可搜索的文字层。可使用上方「手绘笔 / 矩形框 / 椭圆圈」圈点后交给 AI 识图提炼。</p>';
      }
    } else if (model.partial) {
      status.hidden = false;
      status.textContent = '索引覆盖前 100 页内可解析的内容。仍可翻页、自由勾画和手动框选。';
    } else {
      status.hidden = true;
    }
  }

  function refreshScanHint(model) {
    const hint = $('rw-scan-hint');
    const status = $('rw-scan-status');
    const threshold = model.doc?.numPages === 2 ? 2 : 3;
    let first = 0, last = 0, longest = null;
    for (const { number, nativeTextChars } of model.pages) {
      if (!Number.isFinite(nativeTextChars) || nativeTextChars >= 20) { first = last = 0; continue; }
      if (!first || number !== last + 1) first = number;
      last = number;
      if (last - first + 1 >= threshold && (!longest || last - first > longest.last - longest.first)) longest = { first, last };
    }
    model.sparseTextRange = longest;
    hint.hidden = !longest;
    const message = longest ? '第 ' + longest.first + '–' + longest.last + ' 页的原生文字很少，可能是扫描页。框出需要读取的区域后，点「AI 提炼」。' : '';
    if (status.textContent !== message) status.textContent = message;
  }

  function showPanel(name) {
    panel = name;
    for (const key of ['find', 'figures', 'saved', 'ai']) {
      $(`rw-${key}`).hidden = key !== name;
      document.querySelector(`[data-rw-tab="${key}"]`)?.setAttribute('aria-pressed', String(key === name));
    }
    if (name === 'saved') renderSaved();
    if (name === 'figures') loadThumbnails(active);
  }

  function renderSuggestions() {
    const suggestions = active.source.sample ? sample.map(item => item.prompt) : ['论文的核心观点是什么？', '研究方法和样本', '主要结果', '研究的局限'];
    $('rw-suggestions').innerHTML = suggestions.map(text => `<button type="button" class="rw-chip" data-rw-suggestion>${escape(text)}</button>`).join('');
    $('rw-suggestions').querySelectorAll('button').forEach(button => button.onclick = () => {
      $('rw-query').value = button.textContent;
      runQuery(button.textContent);
    });
  }

  function runQuery(query) {
    const model = active;
    if (!query) return;
    const prepared = model.source.sample ? sample.find(item => item.prompt === query) : null;
    const hits = core.search(model.index, prepared?.find || query);
    const summary = prepared && hits.length ? `<div class="rw-summary"><strong>示例结论</strong><p>${escape(prepared.answer)}</p></div>` : '';
    const root = $('rw-results');
    if (!hits.length) {
      if (!model.indexComplete && !model.source.sample) {
        model.pendingQuery = query;
        root.innerHTML = `<p class="rw-empty">后台正在建全文索引（已完成 ${model.indexedPages || 0} / ${Math.min(model.doc?.numPages || 0, 100)} 页），建立后将自动补全搜索结果…</p>`;
      } else {
        root.innerHTML = '<p class="rw-empty">没有找到相关原句。可试试论文中的词语、短句，或切换「AI 论据」提炼。</p>';
      }
      return;
    }
    model.pendingQuery = '';
    const heading = prepared ? '原文依据' : query === sample[0].prompt ? '摘要与结论中的原句' : '匹配的原句';
    root.innerHTML = `${summary}<h2 class="rw-section-title">${heading}</h2>${hits.map((hit, index) => {
      const figure = linkedAsset(hit, model.assets) || (prepared === sample[0] ? model.assets.find(item => item.type === 'figure') : null);
      return `<article class="rw-card"><div class="rw-location"><span>第 ${hit.page} 页</span>${hit.section ? `<span>${escape(hit.section)}</span>` : ''}</div><blockquote>${escape(hit.quote)}</blockquote><div class="rw-actions"><button type="button" class="rw-link" data-rw-locate="${index}">定位原句</button><button type="button" class="rw-link" data-rw-collect="${index}">收藏</button>${figure ? `<button type="button" class="rw-link" data-rw-related="${escape(figure.id)}">查看${escape(figure.label.replace(' ', ''))}</button>` : ''}</div></article>`;
    }).join('')}`;
    root.querySelectorAll('[data-rw-locate]').forEach(button => button.onclick = () => locate(hits[Number(button.dataset.rwLocate)]));
    root.querySelectorAll('[data-rw-collect]').forEach(button => button.onclick = () => saveDialog(hits[Number(button.dataset.rwCollect)]));
    root.querySelectorAll('[data-rw-related]').forEach(button => button.onclick = () => {
      const entry = model.assets.find(item => item.id === button.dataset.rwRelated);
      showPanel('figures');
      locate(entry);
    });
  }

  function linkedAsset(hit, assets) {
    const reference = hit.quote.match(/\b(fig(?:ure)?\.?|table)\s*(\d+)|([图表])\s*(\d+)/i);
    if (reference) {
      const kind = /table|表/i.test(reference[1] || reference[3]) ? '表' : '图';
      return assets.find(entry => entry.label === `${kind} ${reference[2] || reference[4]}`);
    }
    if (/results?|结果/i.test(hit.section)) return assets.find(entry => entry.page === hit.page);
  }

  function raster(model, number) {
    if (!model.rasters.has(number)) {
      const pending = model.doc.getPage(number).then(async page => {
        const view = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 2400 / Math.max(view.width, view.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        return { page, canvas, view, scale };
      });
      model.rasters.set(number, pending);
      pending.catch(() => { if (model.rasters.get(number) === pending) model.rasters.delete(number); });
      if (model.rasters.size > MAX_RASTERS) {
        for (const oldKey of [...model.rasters.keys()]) {
          if (model.rasters.size <= MAX_RASTERS) break;
          if (oldKey === number || model.mounted?.has(oldKey)) continue;
          const oldPending = model.rasters.get(oldKey);
          model.rasters.delete(oldKey);
          oldPending?.then?.(res => {
            if (res?.canvas) { res.canvas.width = 0; res.canvas.height = 0; }
            res?.page?.cleanup?.();
          }).catch(() => {});
        }
        while (model.rasters.size > MAX_RASTERS) {
          const oldestKey = model.rasters.keys().next().value;
          if (oldestKey === number) break;
          const oldPending = model.rasters.get(oldestKey);
          model.rasters.delete(oldestKey);
          oldPending?.then?.(res => {
            if (res?.canvas) { res.canvas.width = 0; res.canvas.height = 0; }
            if (!model.mounted?.has(oldestKey)) res?.page?.cleanup?.();
          }).catch(() => {});
        }
      }
    }
    return model.rasters.get(number);
  }

  function outline(box, view) {
    const node = document.createElement('span');
    node.className = 'rw-highlight';
    node.style.cssText = `left:${box.x / view.width * 100}%;top:${box.y / view.height * 100}%;width:${box.w / view.width * 100}%;height:${box.h / view.height * 100}%`;
    return node;
  }

  const widthFor = (view, availableWidth = $('rw-viewport').clientWidth) => {
    const base = Math.floor(Math.min(view.width, Math.max(190, availableWidth - 32)));
    return Math.round(base * (active?.zoom || 1));
  };

  function annotationRegion(anno) {
    if (anno.region) return anno.region;
    if (anno.boxes?.length) return core.boxFor(anno.boxes, 4);
    if (anno.points?.length) {
      const xs = anno.points.map(p => p.x), ys = anno.points.map(p => p.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      return { x: minX - 6, y: minY - 6, w: Math.max(16, maxX - minX + 12), h: Math.max(16, maxY - minY + 12) };
    }
    return null;
  }

  function extractTextInRegion(model, pageNum, region) {
    const page = model.pages.find(item => item.number === pageNum);
    if (!page || !region) return '';
    return page.items
      .filter(item => item.x + item.w * .5 >= region.x && item.x + item.w * .5 <= region.x + region.w && item.baseline >= region.y && item.baseline <= region.y + region.h)
      .map(item => item.text).join(' ').replace(/\s+/g, ' ').trim();
  }

  function renderAnnotationsForSlot(model, pageNum, svg) {
    if (!model || !svg) return;
    svg.hidden = !showAnnotations;
    svg.dataset.tool = activeTool;
    const list = getAnnotations(model.key).filter(a => a.page === pageNum);
    const ns = 'http://www.w3.org/2000/svg';
    svg.replaceChildren();
    for (const anno of list) {
      const sem = semanticInfo(anno.color);
      const g = document.createElementNS(ns, 'g');
      g.setAttribute('data-anno-id', anno.id);
      if (anno.id === pulseAnnoId) g.classList.add('rw-anno-pulse');
      if (anno.tool === 'highlight' && Array.isArray(anno.boxes)) {
        for (const box of anno.boxes) {
          const r = document.createElementNS(ns, 'rect');
          r.setAttribute('x', box.x); r.setAttribute('y', box.y);
          r.setAttribute('width', box.w); r.setAttribute('height', box.h);
          r.setAttribute('rx', '2'); r.setAttribute('fill', sem.fill);
          g.append(r);
        }
      } else if (anno.tool === 'freehand' && Array.isArray(anno.points) && anno.points.length > 1) {
        const poly = document.createElementNS(ns, 'polyline');
        poly.setAttribute('points', anno.points.map(pt => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' '));
        poly.setAttribute('fill', 'none');
        poly.setAttribute('stroke', sem.stroke);
        poly.setAttribute('stroke-width', '2.5');
        poly.setAttribute('stroke-linecap', 'round');
        poly.setAttribute('stroke-linejoin', 'round');
        poly.setAttribute('stroke-opacity', '0.88');
        g.append(poly);
      } else if (anno.tool === 'rect' && anno.region) {
        const r = document.createElementNS(ns, 'rect');
        r.setAttribute('x', anno.region.x); r.setAttribute('y', anno.region.y);
        r.setAttribute('width', anno.region.w); r.setAttribute('height', anno.region.h);
        r.setAttribute('rx', '3');
        r.setAttribute('fill', sem.fill); r.setAttribute('fill-opacity', '0.5');
        r.setAttribute('stroke', sem.stroke); r.setAttribute('stroke-width', '2');
        g.append(r);
      } else if (anno.tool === 'ellipse' && anno.region) {
        const e = document.createElementNS(ns, 'ellipse');
        e.setAttribute('cx', anno.region.x + anno.region.w / 2);
        e.setAttribute('cy', anno.region.y + anno.region.h / 2);
        e.setAttribute('rx', Math.max(4, anno.region.w / 2));
        e.setAttribute('ry', Math.max(4, anno.region.h / 2));
        e.setAttribute('fill', sem.fill); e.setAttribute('fill-opacity', '0.45');
        e.setAttribute('stroke', sem.stroke); e.setAttribute('stroke-width', '2');
        g.append(e);
      }
      g.addEventListener('click', event => {
        if (activeTool !== 'eraser') return;
        event.stopPropagation();
        const next = getAnnotations(model.key).filter(item => item.id !== anno.id);
        if (saveAnnotations(model.key, next)) {
          renderAnnotations(pageNum);
          if (panel === 'saved') renderSaved();
          hooks.toast('已删除该标注');
        }
      });
      svg.append(g);
    }
  }

  function renderAnnotations(onlyPage = null) {
    const model = active;
    if (!model?.mounted) return;
    if (onlyPage != null) {
      const entry = model.mounted.get(onlyPage);
      if (entry?.svg) renderAnnotationsForSlot(model, onlyPage, entry.svg);
      return;
    }
    for (const [pageNum, entry] of model.mounted.entries()) {
      if (entry?.svg) renderAnnotationsForSlot(model, pageNum, entry.svg);
    }
  }

  function hitAnnotation(annos, px, py) {
    for (const a of annos) {
      if (a.tool === 'highlight' && Array.isArray(a.boxes)) {
        if (a.boxes.some(b => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h)) return a;
      } else {
        const reg = annotationRegion(a);
        if (reg && px >= reg.x && px <= reg.x + reg.w && py >= reg.y && py <= reg.y + reg.h) return a;
      }
    }
    return null;
  }

  function attachDrawingHandlers(svg, model, view, pageNum) {
    const ns = 'http://www.w3.org/2000/svg';
    let drawing = null;
    const toPdfPoint = event => {
      const rect = svg.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(view.width, (event.clientX - rect.left) / rect.width * view.width)),
        y: Math.max(0, Math.min(view.height, (event.clientY - rect.top) / rect.height * view.height)),
      };
    };
    svg.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !['freehand', 'rect', 'ellipse'].includes(activeTool)) return;
      event.preventDefault();
      hideAnnoPopover();
      const start = toPdfPoint(event);
      const sem = semanticInfo(activeColor);
      let el;
      if (activeTool === 'freehand') {
        el = document.createElementNS(ns, 'polyline');
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', sem.stroke);
        el.setAttribute('stroke-width', '2.5');
        el.setAttribute('stroke-linecap', 'round');
        el.setAttribute('stroke-linejoin', 'round');
        el.setAttribute('points', `${start.x.toFixed(1)},${start.y.toFixed(1)}`);
        drawing = { tool: 'freehand', points: [start], el };
      } else if (activeTool === 'rect') {
        el = document.createElementNS(ns, 'rect');
        el.setAttribute('fill', sem.fill); el.setAttribute('fill-opacity', '0.5');
        el.setAttribute('stroke', sem.stroke); el.setAttribute('stroke-width', '2');
        drawing = { tool: 'rect', start, region: { x: start.x, y: start.y, w: 0, h: 0 }, el };
      } else {
        el = document.createElementNS(ns, 'ellipse');
        el.setAttribute('fill', sem.fill); el.setAttribute('fill-opacity', '0.45');
        el.setAttribute('stroke', sem.stroke); el.setAttribute('stroke-width', '2');
        drawing = { tool: 'ellipse', start, region: { x: start.x, y: start.y, w: 0, h: 0 }, el };
      }
      svg.append(el);
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (!drawing) return;
      const pt = toPdfPoint(event);
      if (drawing.tool === 'freehand') {
        const last = drawing.points.at(-1);
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 2.2) return;
        drawing.points.push(pt);
        drawing.el.setAttribute('points', drawing.points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
      } else {
        const region = {
          x: Math.min(drawing.start.x, pt.x), y: Math.min(drawing.start.y, pt.y),
          w: Math.abs(pt.x - drawing.start.x), h: Math.abs(pt.y - drawing.start.y),
        };
        drawing.region = region;
        if (drawing.tool === 'rect') {
          drawing.el.setAttribute('x', region.x); drawing.el.setAttribute('y', region.y);
          drawing.el.setAttribute('width', region.w); drawing.el.setAttribute('height', region.h);
        } else {
          drawing.el.setAttribute('cx', region.x + region.w / 2); drawing.el.setAttribute('cy', region.y + region.h / 2);
          drawing.el.setAttribute('rx', region.w / 2); drawing.el.setAttribute('ry', region.h / 2);
        }
      }
    });
    const finish = () => {
      if (!drawing) return;
      const d = drawing;
      drawing = null;
      d.el.remove();
      let valid = false;
      if (d.tool === 'freehand') valid = d.points.length >= 2;
      else valid = d.region.w >= 8 && d.region.h >= 8;
      if (!valid) return;
      const region = d.tool === 'freehand' ? annotationRegion({ points: d.points }) : d.region;
      const autoText = extractTextInRegion(model, pageNum, region);
      const item = {
        id: `anno-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        page: pageNum,
        tool: d.tool,
        color: activeColor,
        ...(d.tool === 'freehand' ? { points: d.points } : { region: d.region }),
        quote: autoText.slice(0, 600),
        note: '',
        createdAt: Date.now(),
      };
      if (saveAnnotations(model.key, [item, ...getAnnotations(model.key)])) {
        renderAnnotations(pageNum);
        if (panel === 'saved') renderSaved();
        hooks.toast(`已保存${TOOL_LABELS[item.tool]}`);
        if (model.scanRegionPending && d.tool === 'rect') {
          setTool('select');
          requestAnimationFrame(() => {
            const target = svg.querySelector('[data-anno-id="' + item.id + '"]');
            if (active === model && target) openAnnoPopover(item, target);
          });
        }
      }
    };
    svg.addEventListener('pointerup', finish);
    svg.addEventListener('pointercancel', finish);
  }

  function openAnnoPopover(anno, targetEl) {
    const model = active, pop = $('rw-anno-popover'), vp = $('rw-viewport');
    if (!model || !pop || !vp) return;
    const sem = semanticInfo(anno.color);
    const region = annotationRegion(anno);
    pop.innerHTML = `
      <div class="rw-anno-pop-head">
        <span class="rw-sem-badge" style="background:${sem.badgeBg};color:${sem.badgeText}">${sem.label} · ${TOOL_LABELS[anno.tool] || '标注'}</span>
        <div class="rw-anno-pop-colors">${SEMANTIC_ORDER.map(id => `<button type="button" class="rw-color-dot" data-pop-color="${id}" aria-pressed="${id === anno.color}" title="${SEMANTICS[id].label}" style="--dot:${SEMANTICS[id].hex}"></button>`).join('')}</div>
        <button type="button" class="rw-link" data-pop-close>✕</button>
      </div>
      ${anno.quote ? `<blockquote>${escape(anno.quote)}</blockquote>` : ''}
      <textarea class="rw-anno-pop-note" rows="2" maxlength="1200" placeholder="写下这条标注的批注或心得…">${escape(anno.note || '')}</textarea>
      <div class="rw-anno-pop-actions">
        <button type="button" class="button small" data-pop-save>保存批注</button>
        <button type="button" class="button small" data-pop-ai>✨ AI 提炼</button>
        ${hooks.insertToManuscript && anno.quote ? '<button type="button" class="button small" data-pop-insert>引用到正文</button>' : ''}
        <button type="button" class="rw-link rw-danger-link" data-pop-del>删除</button>
      </div>`;
    pop.hidden = false;
    const r = targetEl.getBoundingClientRect(), vr = vp.getBoundingClientRect();
    const pw = Math.min(310, vp.clientWidth - 16), ph = pop.offsetHeight || 190;
    const left = Math.max(8, Math.min(r.left - vr.left, vp.clientWidth - pw - 8));
    const top = Math.max(8, Math.min(r.bottom - vr.top + 6, vp.clientHeight - ph - 8));
    pop.style.left = `${Math.round((vp.scrollLeft || 0) + left)}px`;
    pop.style.top = `${Math.round((vp.scrollTop || 0) + top)}px`;

    pop.querySelector('[data-pop-close]').onclick = hideAnnoPopover;
    pop.querySelectorAll('[data-pop-color]').forEach(btn => btn.onclick = () => {
      const next = getAnnotations(model.key).map(a => a.id === anno.id ? { ...a, color: btn.dataset.popColor } : a);
      if (saveAnnotations(model.key, next)) {
        anno.color = btn.dataset.popColor;
        renderAnnotations(anno.page);
        if (panel === 'saved') renderSaved();
        const nextEl = $('rw-pdf-page').querySelector(`.rw-page-slot[data-page="${anno.page}"] [data-anno-id="${anno.id}"]`) || targetEl;
        openAnnoPopover(anno, nextEl);
      }
    });
    pop.querySelector('[data-pop-save]').onclick = () => {
      const text = pop.querySelector('.rw-anno-pop-note').value.trim();
      const next = getAnnotations(model.key).map(a => a.id === anno.id ? { ...a, note: text } : a);
      if (saveAnnotations(model.key, next)) {
        anno.note = text;
        if (panel === 'saved') renderSaved();
        hideAnnoPopover();
        hooks.toast('批注已保存');
      }
    };
    pop.querySelector('[data-pop-del]').onclick = () => {
      const next = getAnnotations(model.key).filter(a => a.id !== anno.id);
      if (saveAnnotations(model.key, next)) {
        hideAnnoPopover();
        renderAnnotations(anno.page);
        if (panel === 'saved') renderSaved();
        hooks.toast('标注已删除');
      }
    };
    pop.querySelector('[data-pop-insert]')?.addEventListener('click', async () => {
      hideAnnoPopover();
      await hooks.insertToManuscript({
        title: model.source.title,
        sample: !!model.source.sample,
        attachments: model.source.id ? [{ id: model.source.id }] : [],
        entry: { type: 'quote', quote: anno.quote, page: anno.page, boxes: anno.boxes || [], annoId: anno.id },
      });
    });
    pop.querySelector('[data-pop-ai]').onclick = async () => {
      hideAnnoPopover();
      showPanel('ai');
      if (anno.quote && anno.quote.length >= 12) {
        await runPageOrSelectionExtraction(anno.quote, anno.page);
      } else if (region) {
        await runRegionVisionExtraction(model, anno.page, region);
      } else {
        await runPageOrSelectionExtraction('', anno.page);
      }
    };
  }

  function computeDesiredWindow(model, anchorPage) {
    const count = model.doc?.numPages || 1;
    const center = Math.min(count, Math.max(1, Math.trunc(anchorPage || model.page || 1)));
    const pool = new Set([center]);
    for (const p of model.visiblePages || []) {
      pool.add(p);
      if (p > 1) pool.add(p - 1);
      if (p < count) pool.add(p + 1);
    }
    if (center > 1) pool.add(center - 1);
    if (center < count) pool.add(center + 1);
    const sorted = [...pool]
      .filter(n => n >= 1 && n <= count)
      .sort((a, b) => Math.abs(a - center) - Math.abs(b - center))
      .slice(0, MAX_MOUNTED_PAGES);
    return new Set(sorted);
  }

  function enforceMountBudget(model, anchorPage, desiredSet) {
    for (const mountedPage of [...model.mounted.keys()]) {
      if (desiredSet && !desiredSet.has(mountedPage)) {
        releaseMountedSlot(model, mountedPage);
      }
    }
    while (model.mounted.size >= MAX_MOUNTED_PAGES) {
      let victim = null;
      let maxDist = -1;
      for (const mountedPage of model.mounted.keys()) {
        if (mountedPage === anchorPage) continue;
        const dist = Math.abs(mountedPage - anchorPage);
        if (dist > maxDist) {
          maxDist = dist;
          victim = mountedPage;
        }
      }
      if (victim == null) break;
      releaseMountedSlot(model, victim);
    }
  }

  function reconcileVirtualWindow(model, anchorPage = model.page) {
    if (!model?.doc || model.closing || active !== model) return;
    const desired = computeDesiredWindow(model, anchorPage);
    model.desiredPages = desired;
    enforceMountBudget(model, anchorPage, desired);
    for (const pageNum of desired) {
      void mountPageSlot(model, pageNum);
    }
  }

  async function mountPageSlot(model, pageNum) {
    if (!model?.doc || model.closing || active !== model) return;
    const slot = model.slots?.get(pageNum);
    if (!slot) return;
    const boxes = model.pendingHighlights?.page === pageNum ? (model.pendingHighlights.boxes || []) : [];
    const highlightsSig = boxes.length ? JSON.stringify(boxes) : '';
    const existing = model.mounted.get(pageNum);
    const curDim = model.slotDims.get(pageNum) || model.defaultView;
    const targetWidth = curDim ? widthFor(curDim) : 0;
    if (existing && targetWidth && existing.width === targetWidth && existing.highlightsSig === highlightsSig) {
      return;
    }
    if (existing && targetWidth && existing.width === targetWidth && existing.highlightsSig !== highlightsSig) {
      slot.querySelectorAll('.rw-highlight').forEach(el => el.remove());
      if (boxes.length) {
        const hlNodes = boxes.map(box => outline(box, existing.view));
        existing.canvas.after(...hlNodes);
      }
      existing.highlightsSig = highlightsSig;
      return;
    }
    if (model.mounting.has(pageNum)) return model.mounting.get(pageNum);

    const job = (async () => {
      try {
        const { canvas, page, view } = await raster(model, pageNum);
        if (active !== model || model.closing) return;
        if (model.desiredPages && !model.desiredPages.has(pageNum) && pageNum !== model.page) return;

        const prevDim = model.slotDims.get(pageNum);
        model.slotDims.set(pageNum, { width: view.width, height: view.height });
        const width = widthFor(view);
        const height = Math.max(100, Math.round(width * view.height / view.width));
        if (!prevDim || Math.abs(prevDim.width - view.width) > 0.5 || Math.abs(prevDim.height - view.height) > 0.5) {
          recomputeSlotTops(model);
        } else {
          slot.style.width = `${width}px`;
          slot.style.height = `${height}px`;
        }
        slot.style.setProperty('--scale-factor', String(width / view.width));
        slot.style.setProperty('--total-scale-factor', `calc(var(--scale-factor) * ${view.userUnit})`);

        if (pageNum === model.page) model.view = view;
        releaseMountedSlot(model, pageNum);
        enforceMountBudget(model, model.page, model.desiredPages);

        const layer = document.createElement('div');
        layer.className = 'textLayer';
        const displayed = document.createElement('canvas');
        displayed.width = canvas.width;
        displayed.height = canvas.height;
        displayed.getContext('2d').drawImage(canvas, 0, 0);
        displayed.setAttribute('aria-hidden', 'true');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'rw-anno-layer');
        svg.setAttribute('data-page', String(pageNum));
        svg.setAttribute('viewBox', `0 0 ${view.width} ${view.height}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.dataset.tool = activeTool;
        const activeBoxes = model.pendingHighlights?.page === pageNum ? (model.pendingHighlights.boxes || []) : [];
        const hlNodes = activeBoxes.map(box => outline(box, view));
        slot.replaceChildren(displayed, ...hlNodes, layer, svg);

        const textLayer = new model.pdf.TextLayer({
          textContentSource: page.streamTextContent(),
          container: layer,
          viewport: page.getViewport({ scale: width / view.width }),
        });
        model.mounted.set(pageNum, {
          canvas: displayed,
          layer,
          svg,
          textLayer,
          view,
          width,
          pdfPage: page,
          highlightsSig: activeBoxes.length ? JSON.stringify(activeBoxes) : '',
        });
        attachDrawingHandlers(svg, model, view, pageNum);
        renderAnnotations(pageNum);
        textLayer.render().catch(() => {});
      } catch {
        if (active === model && slot.isConnected && !model.mounted.has(pageNum)) {
          slot.innerHTML = `<p class="rw-empty">第 ${pageNum} 页无法渲染，可尝试打开原始 PDF。</p>`;
        }
      } finally {
        model.mounting.delete(pageNum);
      }
    })();

    model.mounting.set(pageNum, job);
    return job;
  }

  const normMatchText = text => String(text || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  async function resolveJumpBoxes(model, pageNum, jump) {
    if (!model || !jump) return [];
    if (Array.isArray(jump.boxes) && jump.boxes.length) return jump.boxes;
    if (jump.region) return [jump.region];
    const annos = getAnnotations(model.key).filter(a => a.page === pageNum);
    if (jump.annoId) {
      const hitAnno = annos.find(a => a.id === jump.annoId);
      if (hitAnno) {
        if (Array.isArray(hitAnno.boxes) && hitAnno.boxes.length) return hitAnno.boxes;
        const reg = annotationRegion(hitAnno);
        if (reg) return [reg];
      }
    }
    const quote = String(jump.quote || '').trim();
    if (!quote) return [];
    let pageObj = model.pages.find(p => p.number === pageNum);
    if (!pageObj && model.doc && !model.inspectedSet.has(pageNum)) {
      try {
        const pdfPage = await model.doc.getPage(pageNum);
        if (active !== model || model.closing) return [];
        const v = pdfPage.getViewport({ scale: 1 });
        const prevDim = model.slotDims.get(pageNum);
        if (!prevDim || Math.abs(prevDim.width - v.width) > 0.5 || Math.abs(prevDim.height - v.height) > 0.5) {
          model.slotDims.set(pageNum, { width: v.width, height: v.height });
          recomputeSlotTops(model);
        }
        pageObj = await core.inspectPage(pdfPage, model.pdf);
        if (active !== model || model.closing) return [];
        model.pages.push(pageObj);
        model.pages.sort((a, b) => a.number - b.number);
        model.inspectedSet.add(pageNum);
        model.indexedPages = model.inspectedSet.size;
        if (!model.mounted.has(pageNum) && !model.rasters.has(pageNum)) pdfPage.cleanup();
      } catch {
        pageObj = null;
      }
    }
    if (pageObj) {
      const hits = core.search(core.sentences([pageObj]), quote);
      if (hits[0]?.boxes?.length) return hits[0].boxes;
      const target = normMatchText(quote);
      if (target) {
        const lineHits = (pageObj.lines || []).filter(line => {
          const lt = normMatchText(line.text);
          return lt.length >= 4 && (lt.includes(target) || target.includes(lt));
        });
        if (lineHits.length) return lineHits.map(l => ({ x: l.x, y: l.y, w: l.w, h: l.h }));
      }
    }
    const targetNorm = normMatchText(quote);
    if (targetNorm) {
      const matchAnno = annos.find(a => a.quote && (normMatchText(a.quote) === targetNorm || normMatchText(a.quote).includes(targetNorm) || targetNorm.includes(normMatchText(a.quote))));
      if (matchAnno) {
        if (Array.isArray(matchAnno.boxes) && matchAnno.boxes.length) return matchAnno.boxes;
        const reg = annotationRegion(matchAnno);
        if (reg) return [reg];
      }
    }
    return [];
  }

  async function go(number, boxes = [], jumpMeta = null) {
    const model = active;
    if (!model?.doc) return;
    number = Math.min(model.doc.numPages, Math.max(1, Math.trunc(number)));
    const request = ++model.pageRequest;
    model.boxes = boxes;
    model.pendingHighlights = boxes.length ? { page: number, boxes } : null;
    model.selectedText = null;
    $('rw-save-selection').disabled = true;
    hideSelectionToolbar();
    hideAnnoPopover();
    setActivePageMeta(model, number);
    $('rw-page-status').textContent = `正在加载第 ${number} 页`;

    if (jumpMeta && !boxes.length) {
      const resolved = await resolveJumpBoxes(model, number, jumpMeta);
      if (active !== model || request !== model.pageRequest) return;
      boxes = resolved;
      model.boxes = boxes;
      model.pendingHighlights = boxes.length ? { page: number, boxes } : null;
    }

    for (const s of model.slots?.values() || []) delete s.dataset.located;
    const preSlot = model.slots.get(number);
    const viewport = $('rw-viewport');
    if (viewport && preSlot) {
      const targetPreTop = Math.max(0, preSlot.offsetTop);
      model.programmaticLock = { page: number, scrollTop: targetPreTop, until: performance.now() + 240 };
      viewport.scrollTop = targetPreTop;
    }

    const desired = computeDesiredWindow(model, number);
    model.desiredPages = desired;
    enforceMountBudget(model, number, desired);
    await mountPageSlot(model, number);
    if (active !== model || request !== model.pageRequest) return;

    const slot = model.slots.get(number);
    const entry = model.mounted.get(number);
    const slotTop = slot ? slot.offsetTop : ((model.slotTops?.[number - 1]?.top) || 0);
    const view = entry?.view || model.slotDims.get(number) || model.defaultView;
    const pageH = slot?.clientHeight || (view && slot ? Math.round((slot.clientWidth || widthFor(view)) * view.height / view.width) : 0);
    const rawOffset = (boxes.length && view && pageH) ? Math.max(0, boxes[0].y / view.height * pageH - 75) : 0;
    const maxOffset = pageH > 80 ? Math.max(0, pageH - 80) : 0;
    const offsetInPage = Math.min(rawOffset, maxOffset);
    if (viewport) {
      const targetTop = Math.max(0, slotTop + offsetInPage);
      model.programmaticLock = { page: number, scrollTop: targetTop, until: performance.now() + 240 };
      viewport.scrollTop = targetTop;
    }
    if (slot && (jumpMeta || boxes.length)) {
      slot.dataset.located = 'true';
    }
    const targetAnnoId = jumpMeta?.annoId || '';
    if (targetAnnoId) {
      pulseAnnoId = targetAnnoId;
      renderAnnotations(number);
      setTimeout(() => { if (pulseAnnoId === targetAnnoId) { pulseAnnoId = ''; renderAnnotations(number); } }, 1800);
    }
    reconcileVirtualWindow(model, number);
    if (boxes.length) $('rw-page-status').textContent = `第 ${number} 页，已定位高亮`;
    else if (jumpMeta) $('rw-page-status').textContent = `第 ${number} 页（未匹配到精确文本框，已定位到目标页）`;
    else $('rw-page-status').textContent = `第 ${number} 页 / 共 ${model.doc?.numPages || 1} 页`;
  }

  const targetBoxes = entry => entry.type === 'quote' ? (entry.boxes || []) : (entry.region ? [entry.region] : []);
  async function locate(entry, annoId = '') {
    if (!active?.doc || !entry) return;
    pulseAnnoId = annoId || entry.annoId || '';
    await go(entry.page || 1, targetBoxes(entry), {
      quote: entry.quote || '',
      annoId: pulseAnnoId,
      region: entry.region,
    });
    const viewport = $('rw-viewport');
    if (getComputedStyle($('reading-tools').querySelector('.rw-sidebar')).gridRowStart === '1') {
      viewport.scrollIntoView({ block: 'start' });
    }
    if (pulseAnnoId) {
      const pid = pulseAnnoId;
      setTimeout(() => { if (pulseAnnoId === pid) { pulseAnnoId = ''; renderAnnotations(); } }, 1800);
    }
  }

  async function crop(model, entry) {
    const { canvas, scale } = await raster(model, entry.page);
    const x = Math.min(canvas.width - 1, Math.max(0, Math.round(entry.region.x * scale)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.round(entry.region.y * scale)));
    const w = Math.max(1, Math.min(canvas.width - x, Math.round(entry.region.w * scale)));
    const h = Math.max(1, Math.min(canvas.height - y, Math.round(entry.region.h * scale)));
    const result = document.createElement('canvas');
    result.width = w;
    result.height = h;
    result.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    return result;
  }

  function renderFigures() {
    const model = active;
    const root = $('rw-figure-list');
    $('rw-count').textContent = model.assets.length;
    $('rw-batch').disabled = !model.checked.size;
    if (!model.assets.length) {
      root.innerHTML = '<p class="rw-empty">未找到带编号的图题或表题。可翻到相应页，使用「框选提取」。</p>';
      return;
    }
    root.innerHTML = model.assets.map((entry, index) => `<article class="rw-card rw-asset"><div class="rw-location"><label><input type="checkbox" data-rw-check="${index}" ${model.checked.has(entry.id) ? 'checked' : ''} aria-label="选择${escape(entry.label)}"> ${escape(entry.label)}</label><span>第 ${entry.page} 页</span></div><button type="button" class="rw-asset-preview" data-rw-preview="${index}" aria-label="在原文定位${escape(entry.label)}"><img alt="" hidden><span>${entry.type === 'table' ? '原表' : '原图'}</span></button><p>${escape(entry.caption || entry.label)}</p><div class="rw-actions"><button type="button" class="rw-link" data-rw-adjust="${index}">调整范围</button><button type="button" class="rw-link" data-rw-image="${index}">PNG</button>${entry.type === 'table' ? `<button type="button" class="rw-link" data-rw-table="${index}">编辑数据</button>` : ''}<button type="button" class="rw-link" data-rw-asset-save="${index}">收藏</button></div></article>`).join('');
    function bind(attribute, handler) {
      root.querySelectorAll(`[data-rw-${attribute}]`).forEach(button => button.onclick = () => handler(model.assets[Number(button.getAttribute(`data-rw-${attribute}`))]));
    }
    bind('preview', locate);
    bind('adjust', entry => editRegion(entry));
    bind('image', entry => exportImage(entry));
    bind('table', entry => editTable(entry));
    bind('asset-save', entry => saveDialog(entry));
    root.querySelectorAll('[data-rw-check]').forEach(input => input.onchange = () => {
      const id = model.assets[Number(input.dataset.rwCheck)].id;
      if (input.checked) model.checked.add(id); else model.checked.delete(id);
      $('rw-batch').disabled = !model.checked.size;
    });
    if (panel === 'figures') loadThumbnails(model);
  }

  async function loadThumbnails(model) {
    const nodes = [...$('rw-figure-list').querySelectorAll('[data-rw-preview]')];
    for (const node of nodes) {
      if (active !== model || !node.isConnected || panel !== 'figures') return;
      if (node.dataset.loading || !node.querySelector('img').hidden) continue;
      node.dataset.loading = 'true';
      try {
        const image = await crop(model, model.assets[Number(node.dataset.rwPreview)]);
        const thumb = document.createElement('canvas');
        const scale = Math.min(1, 420 / image.width, 190 / image.height);
        thumb.width = Math.max(1, Math.round(image.width * scale));
        thumb.height = Math.max(1, Math.round(image.height * scale));
        thumb.getContext('2d').drawImage(image, 0, 0, thumb.width, thumb.height);
        const img = node.querySelector('img');
        img.src = thumb.toDataURL();
        img.hidden = false;
        node.querySelector('span').hidden = true;
      } catch {
        node.querySelector('span').textContent = '缩略图不可用';
      } finally {
        delete node.dataset.loading;
      }
    }
  }

  const fileName = entry => `${entry.type === 'table' ? 'table' : 'figure'}-p${entry.page}-${entry.id.replace(/[^a-z\d-]/gi, '-')}`;
  const safeTitle = value => String(value).replace(/[\\/:*?"<>|]/g, '_').slice(0, 100);
  const png = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('无法生成图片')), 'image/png'));

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  const sourceInfo = (model, entry) => `${model.source.title}\n${model.source.name} · 第 ${entry.page} 页 · ${entry.label}\n${entry.caption || ''}\n`;

  async function exportImage(entry) {
    try { download(await png(await crop(active, entry)), `${fileName(entry)}.png`); }
    catch { hooks.toast('图片生成失败，请重试。'); }
  }

  async function batch() {
    const model = active;
    const button = $('rw-batch');
    const entries = model.assets.filter(entry => model.checked.has(entry.id));
    button.disabled = true;
    button.textContent = '正在生成…';
    try {
      const files = {};
      for (const entry of entries) {
        const key = fileName(entry);
        files[`${key}.png`] = new Uint8Array(await (await png(await crop(model, entry))).arrayBuffer());
        files[`${key}-source.txt`] = new TextEncoder().encode(sourceInfo(model, entry));
        if (entry.editedTable) files[`${key}.csv`] = new TextEncoder().encode(toCsv(entry.editedTable));
      }
      const archive = await hooks.zip(files);
      if (model === active) download(archive, `${safeTitle(model.source.title)}-图表.zip`);
    } catch {
      if (model === active) hooks.toast('图表导出失败，请重试。');
    } finally {
      button.textContent = '导出所选';
      button.disabled = !active?.checked.size;
    }
  }

  function normalizeRegion(region, view) {
    const x = Math.max(0, Math.min(view.width - 5, Number(region.x) || 0));
    const y = Math.max(0, Math.min(view.height - 5, Number(region.y) || 0));
    return { x, y, w: Math.max(5, Math.min(view.width - x, Number(region.w) || 5)), h: Math.max(5, Math.min(view.height - y, Number(region.h) || 5)) };
  }

  async function editRegion(entry, isNew = false) {
    const model = active;
    let rendering;
    try { rendering = await raster(model, entry.page); }
    catch { hooks.toast('这一页无法框选。'); return; }
    if (active !== model) return;
    const { canvas, view } = rendering;
    let box = normalizeRegion(entry.region, view);
    hooks.dialog(`<h2>${isNew ? '框选提取' : `调整 ${escape(entry.label)} 的范围`}</h2><p class="rw-hint">拖动重新框选整图、子图或表格。也可以修改下方坐标。</p><div class="rw-crop-stage" id="rw-crop-stage"></div><form id="rw-crop-form" class="rw-crop-form"><div class="rw-crop-fields">${[['x', '左'], ['y', '上'], ['w', '宽'], ['h', '高']].map(([key, label]) => `<label>${label}<input name="${key}" type="number" min="0" step="1" value="${Math.round(box[key])}" required></label>`).join('')}${isNew ? '<label>类型<select name="type"><option value="figure">图</option><option value="table">表</option></select></label>' : ''}</div><div class="dialog-actions"><button type="button" class="button" data-close>取消</button>${!isNew && entry.type === 'figure' ? '<button class="button" name="action" value="subfigure">另存为子图</button>' : ''}<button class="button primary" name="action" value="apply">使用此范围</button></div></form>`);
    const stage = $('rw-crop-stage');
    const form = $('rw-crop-form');
    const preview = document.createElement('canvas');
    preview.width = canvas.width;
    preview.height = canvas.height;
    preview.getContext('2d').drawImage(canvas, 0, 0);
    preview.setAttribute('aria-label', `第 ${entry.page} 页预览`);
    stage.append(preview, outline(box, view));
    function update(region, updateFields) {
      box = normalizeRegion(region, view);
      stage.lastElementChild.replaceWith(outline(box, view));
      if (updateFields) for (const key of ['x', 'y', 'w', 'h']) form.elements[key].value = Math.round(box[key]);
    }
    const point = event => {
      const rect = stage.getBoundingClientRect();
      return { x: (event.clientX - rect.x) / rect.width * view.width, y: (event.clientY - rect.y) / rect.height * view.height };
    };
    let start;
    stage.onpointerdown = event => { if (event.button === 0) { start = point(event); stage.setPointerCapture(event.pointerId); } };
    stage.onpointermove = event => {
      if (!start) return;
      const end = point(event);
      update({ x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(start.x - end.x), h: Math.abs(start.y - end.y) }, true);
    };
    stage.onpointerup = stage.onpointercancel = () => { start = null; };
    form.oninput = () => update(Object.fromEntries(new FormData(form)), false);
    form.onsubmit = event => {
      event.preventDefault();
      if (active !== model) return;
      const edited = { ...entry, region: box };
      delete edited.editedTable;
      if (isNew) {
        edited.type = form.elements.type.value;
        edited.label = edited.type === 'table' ? '自选表格' : '自选图像';
        model.assets.push(edited);
      } else if (event.submitter?.value === 'subfigure') {
        edited.id = `${entry.id}-sub-${Date.now()}`;
        edited.label += ' · 子图';
        model.assets.push(edited);
      } else {
        Object.assign(entry, edited);
        delete entry.editedTable;
      }
      model.assets.sort((a, b) => a.page - b.page || a.region.y - b.region.y || a.region.x - b.region.x);
      hooks.dismiss();
      renderFigures();
      showPanel('figures');
      locate(edited);
    };
  }

  function toCsv(input) {
    return '\ufeff' + input.trimEnd().split(/\r?\n/).map(row => row.split('\t').map(value => {
      const safe = /^\s*[=+@-]/.test(value) && !/^[-+]?\d+(?:\.\d+)?%?$/.test(value.trim()) ? `'${value}` : value;
      return `"${safe.replaceAll('"', '""')}"`;
    }).join(',')).join('\r\n');
  }

  function editTable(entry) {
    const model = active;
    const page = model.pages.find(item => item.number === entry.page);
    const text = entry.editedTable ?? (page ? core.tableText(page, entry.region, entry.caption) : '');
    hooks.dialog(`<h2>核对表格数据</h2><p class="rw-hint">${escape(entry.caption || entry.label)} · 第 ${entry.page} 页</p><div class="rw-table-preview" id="rw-table-preview"></div><p class="rw-hint">每行一条记录，列之间用制表符分隔。请对照原表检查表头、单位和脚注。</p><label class="rw-field">表格数据<textarea id="rw-table-data" rows="6" spellcheck="false">${escape(text)}</textarea></label><p id="rw-table-status" role="status"></p><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button><button type="button" class="button" id="rw-copy-table">复制供 Excel 使用</button><button type="button" class="button primary">下载 CSV</button></div>`);
    const preview = $('rw-table-preview');
    crop(model, entry).then(canvas => {
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${entry.label}原表`);
      if (preview.isConnected) preview.append(canvas);
    }).catch(() => { if (preview.isConnected) preview.textContent = '原表预览不可用。'; });
    $('rw-copy-table').onclick = async () => {
      const value = $('rw-table-data').value;
      if (!value.trim()) { $('rw-table-status').textContent = '没有可复制的数据。'; return; }
      try { await navigator.clipboard.writeText(value); entry.editedTable = value; $('rw-table-status').textContent = '已复制表格数据。'; }
      catch { $('rw-table-data').select(); $('rw-table-status').textContent = '请按 Ctrl+C 复制选中的数据。'; }
    };
    $('rw-table-preview').parentElement.querySelector('button.primary').onclick = () => {
      const value = $('rw-table-data').value;
      if (!value.trim()) { $('rw-table-status').textContent = '请先填写或提取表格数据。'; return; }
      entry.editedTable = value;
      download(new Blob([toCsv(value)], { type: 'text/csv;charset=utf-8' }), `${fileName(entry)}.csv`);
      $('rw-table-status').textContent = '已生成 CSV。';
    };
  }

  function saveDialog(entry) {
    const model = active;
    const notes = hooks.entries();
    const previous = notes.find(note => note.key === model.key && note.entry.page === entry.page && (entry.type === 'quote' ? note.entry.quote === entry.quote : note.entry.id === entry.id));
    const topics = [...new Set(notes.map(note => note.topic).filter(Boolean))];
    const initialColor = entry.color || previous?.color || (previous?.kind === 'question' ? 'question' : activeColor);
    hooks.dialog(`<h2>${previous ? '编辑证据笔记' : '收藏到证据笔记'}</h2><p class="rw-hint">${escape(model.source.title)} · 第 ${entry.page} 页</p><blockquote class="rw-dialog-quote">${escape(entry.quote || entry.caption || entry.label)}</blockquote><form id="rw-note-form" class="rw-note-form"><label class="rw-field">语义分类<select name="color">${SEMANTIC_ORDER.map(id => `<option value="${id}" ${initialColor === id ? 'selected' : ''}>${SEMANTICS[id].label}</option>`).join('')}</select></label><label class="rw-field">用途<select name="kind"><option value="evidence" ${previous?.kind === 'evidence' ? 'selected' : ''}>收藏证据</option><option value="question" ${previous?.kind === 'question' ? 'selected' : ''}>待核实问题</option></select></label><label class="rw-field">研究问题或小节<input name="topic" list="rw-existing-topics" maxlength="120" placeholder="输入或选一个已有问题" value="${escape(previous?.topic)}"></label><datalist id="rw-existing-topics">${topics.map(topic => `<option value="${escape(topic)}"></option>`).join('')}</datalist><label class="rw-field">备注<textarea name="note" rows="3" maxlength="2400" placeholder="为什么保留这条证据？还有什么需要核实？">${escape(previous?.note)}</textarea></label><p id="rw-note-status" role="status"></p><div class="dialog-actions"><button type="button" class="button" data-close>取消</button><button class="button primary">保存笔记</button></div></form>`);
    $('rw-note-form').onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      if (values.kind === 'question' && !values.note.trim()) { $('rw-note-status').textContent = '请在备注里写下需要核实的问题。'; return; }
      const button = form.querySelector('[type="submit"], .primary');
      button.disabled = true;
      try {
        await hooks.save({ model, entry, previous, values });
        if (entry.type === 'quote' && entry.boxes?.length && !getAnnotations(model.key).some(a => a.page === entry.page && a.quote === entry.quote)) {
          saveAnnotations(model.key, [{
            id: `anno-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            page: entry.page, tool: 'highlight', color: values.color || 'claim',
            boxes: entry.boxes, quote: entry.quote, note: values.note.trim(), createdAt: Date.now(),
          }, ...getAnnotations(model.key)]);
          renderAnnotations();
        }
        if (form.isConnected && model === active) { hooks.dismiss(); $('rw-topic-filter').value = ''; showPanel('saved'); hooks.toast('已保存证据笔记'); }
      } catch (error) {
        if (form.isConnected) $('rw-note-status').textContent = error.message || '保存失败，请重试。';
      } finally { button.disabled = false; }
    };
  }

  function renderSaved() {
    const model = active;
    const all = $('rw-scope').value === 'all';
    const scopedNotes = hooks.entries().filter(item => all || item.key === model?.key);
    const annos = (!all && model) ? getAnnotations(model.key) : [];
    const filter = $('rw-topic-filter');
    const previousTopic = filter.value;
    const topics = [...new Set(scopedNotes.map(note => note.topic).filter(Boolean))];
    filter.innerHTML = `<option value="">全部问题</option>${topics.map(topic => `<option value="${escape(topic)}">${escape(topic)}</option>`).join('')}`;
    filter.value = topics.includes(previousTopic) ? previousTopic : '';
    filter.disabled = !topics.length;
    const noteEntries = scopedNotes
      .filter(item => !filter.value || item.topic === filter.value)
      .filter(item => !colorFilter || (item.color || (item.kind === 'question' ? 'question' : 'claim')) === colorFilter)
      .map((item, idx) => ({ sourceType: 'note', idx, color: item.color || (item.kind === 'question' ? 'question' : 'claim'), item }));
    const annoEntries = (filter.value ? [] : annos)
      .filter(a => !colorFilter || a.color === colorFilter)
      .filter(a => !(a.tool === 'highlight' && noteEntries.some(n => n.item.entry?.page === a.page && n.item.entry?.quote === a.quote)))
      .map(a => ({ sourceType: 'anno', color: a.color || 'claim', anno: a }));

    const combined = [...noteEntries, ...annoEntries];
    const root = $('rw-saved-list');
    if (!combined.length) {
      root.innerHTML = '<p class="rw-empty">划词高亮、手绘圈点或收藏原句后，批注与论据都会汇总在这里，随时定位和引用到正文。</p>';
      return;
    }
    root.innerHTML = combined.map((row, index) => {
      const sem = semanticInfo(row.color);
      if (row.sourceType === 'note') {
        const item = row.item;
        return `<article class="rw-card" data-sem="${sem.id}"><div class="rw-location"><span class="rw-sem-badge" style="background:${sem.badgeBg};color:${sem.badgeText}">${sem.label}</span><span>${item.kind === 'question' ? (item.resolved ? '已核实' : '待核实') : '证据'} · 第 ${item.entry.page} 页</span>${item.topic ? `<span>${escape(item.topic)}</span>` : ''}</div><p class="rw-source-title">${escape(item.title)}</p><blockquote>${escape(item.entry.quote || item.entry.caption || item.entry.label)}</blockquote>${item.note ? `<p class="rw-user-note">${escape(item.note)}</p>` : ''}<div class="rw-actions">${hooks.insertToManuscript ? `<button type="button" class="rw-link rw-insert-btn" data-rw-insert="${index}">引用到正文</button>` : ''}<button type="button" class="rw-link" data-rw-reopen="${index}">回到原文</button><button type="button" class="rw-link" data-rw-copy-note="${index}">复制出处</button>${item.key === model?.key ? `<button type="button" class="rw-link" data-rw-edit-note="${index}">编辑</button>` : ''}${item.kind === 'question' ? `<button type="button" class="rw-link" data-rw-resolve="${index}">${item.resolved ? '标为待核实' : '标为已核实'}</button>` : ''}<button type="button" class="rw-link" data-rw-remove="${index}">移除</button></div></article>`;
      }
      const a = row.anno;
      return `<article class="rw-card" data-sem="${sem.id}"><div class="rw-location"><span class="rw-sem-badge" style="background:${sem.badgeBg};color:${sem.badgeText}">${sem.label}</span><span>${TOOL_LABELS[a.tool] || '标注'} · 第 ${a.page} 页</span></div>${a.quote ? `<blockquote>${escape(a.quote)}</blockquote>` : '<p class="rw-hint">页面图形圈点标注（无文字层或图形区）</p>'}${a.note ? `<p class="rw-user-note">${escape(a.note)}</p>` : ''}<div class="rw-actions">${hooks.insertToManuscript && a.quote ? `<button type="button" class="rw-link rw-insert-btn" data-rw-insert="${index}">引用到正文</button>` : ''}<button type="button" class="rw-link" data-rw-reopen="${index}">定位标注</button><button type="button" class="rw-link" data-rw-remove="${index}">移除</button></div></article>`;
    }).join('');

    root.querySelectorAll('[data-rw-insert]').forEach(button => button.onclick = () => {
      const row = combined[Number(button.dataset.rwInsert)];
      if (row.sourceType === 'note') hooks.insertToManuscript(row.item);
      else hooks.insertToManuscript({
        title: model.source.title, sample: !!model.source.sample,
        attachments: model.source.id ? [{ id: model.source.id }] : [],
        entry: { type: 'quote', quote: row.anno.quote, page: row.anno.page, boxes: row.anno.boxes || [], annoId: row.anno.id },
      });
    });
    root.querySelectorAll('[data-rw-reopen]').forEach(button => button.onclick = () => {
      const row = combined[Number(button.dataset.rwReopen)];
      if (row.sourceType === 'note') {
        const item = row.item;
        if (item.key === model?.key) locate(item.entry); else hooks.reopen(item);
      } else {
        locate({ page: row.anno.page, type: row.anno.tool === 'highlight' ? 'quote' : 'figure', boxes: row.anno.boxes, region: annotationRegion(row.anno) }, row.anno.id);
      }
    });
    root.querySelectorAll('[data-rw-edit-note]').forEach(button => button.onclick = () => saveDialog(combined[Number(button.dataset.rwEditNote)].item.entry));
    root.querySelectorAll('[data-rw-copy-note]').forEach(button => button.onclick = async () => {
      const item = combined[Number(button.dataset.rwCopyNote)].item;
      try {
        await navigator.clipboard.writeText(`${item.entry.quote || item.entry.caption || item.entry.label}\n出处：《${item.title}》第 ${item.entry.page} 页`);
        hooks.toast('已复制证据和出处');
      } catch { hooks.toast('浏览器未能复制，请手动选中内容。'); }
    });
    root.querySelectorAll('[data-rw-resolve]').forEach(button => button.onclick = () => {
      const item = combined[Number(button.dataset.rwResolve)].item;
      if (hooks.update(item.id, { resolved: !item.resolved })) renderSaved();
    });
    root.querySelectorAll('[data-rw-remove]').forEach(button => button.onclick = () => {
      const row = combined[Number(button.dataset.rwRemove)];
      if (row.sourceType === 'note') {
        if (hooks.update(row.item.id, null)) renderSaved();
      } else {
        const next = getAnnotations(model.key).filter(a => a.id !== row.anno.id);
        if (saveAnnotations(model.key, next)) { renderAnnotations(); renderSaved(); }
      }
    });
  }

  function parseAiJson(raw) {
    const cleaned = String(raw || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    return JSON.parse(match ? match[0] : cleaned);
  }

  function renderAiClaims() {
    const model = active, root = $('rw-ai-results');
    if (!root || !model) return;
    if (!aiClaims.length && !aiSummaryNote) {
      root.replaceChildren();
      return;
    }
    const overviewHtml = aiSummaryNote ? `<div class="rw-summary"><strong>AI 辅助提炼概要 · 需对照原文核对</strong><p>${escape(aiSummaryNote)}</p></div>` : '';
    const cardsHtml = aiClaims.map((c, idx) => {
      const sem = semanticInfo(c.category);
      return `<article class="rw-card" data-sem="${sem.id}"><div class="rw-location"><span class="rw-sem-badge" style="background:${sem.badgeBg};color:${sem.badgeText}">${sem.label}</span><span>约第 ${c.page || 1} 页 · AI 辅助提炼</span></div><p class="rw-source-title">${escape(c.summary)}</p>${c.quote ? `<blockquote>${escape(c.quote)}</blockquote>` : ''}<div class="rw-actions"><button type="button" class="rw-link" data-ai-locate="${idx}">定位核对</button><button type="button" class="rw-link" data-ai-save="${idx}">存为笔记</button>${hooks.insertToManuscript && c.quote ? `<button type="button" class="rw-link rw-insert-btn" data-ai-insert="${idx}">引用到正文</button>` : ''}</div></article>`;
    }).join('');
    root.innerHTML = overviewHtml + cardsHtml;
    root.querySelectorAll('[data-ai-locate]').forEach(btn => btn.onclick = () => {
      const c = aiClaims[Number(btn.dataset.aiLocate)];
      const hits = c.quote ? core.search(model.index, c.quote) : [];
      if (hits.length) locate(hits[0]);
      else go(Number(c.page) || 1);
    });
    root.querySelectorAll('[data-ai-save]').forEach(btn => btn.onclick = () => {
      const c = aiClaims[Number(btn.dataset.aiSave)];
      const hits = c.quote ? core.search(model.index, c.quote) : [];
      const hit = hits[0];
      saveDialog({
        type: 'quote',
        quote: hit?.quote || c.quote || c.summary,
        page: hit?.page || Number(c.page) || 1,
        boxes: hit?.boxes || [],
        color: c.category || 'claim',
      });
    });
    root.querySelectorAll('[data-ai-insert]').forEach(btn => btn.onclick = () => {
      const c = aiClaims[Number(btn.dataset.aiInsert)];
      const hits = c.quote ? core.search(model.index, c.quote) : [];
      const hit = hits[0];
      hooks.insertToManuscript({
        title: model.source.title, sample: !!model.source.sample,
        attachments: model.source.id ? [{ id: model.source.id }] : [],
        entry: { type: 'quote', quote: hit?.quote || c.quote || c.summary, page: hit?.page || Number(c.page) || 1, boxes: hit?.boxes || [] },
      });
    });
  }

  async function runAiExtraction({ prompt, imageBase64, statusText }) {
    const model = active;
    if (!model || !hooks.extractAi) {
      $('rw-ai-status').textContent = 'AI 服务当前不可用，请确认通过本地工作台启动。';
      return;
    }
    aiController?.abort();
    aiController = new AbortController();
    const { signal } = aiController;
    const stopBtn = $('rw-ai-stop');
    stopBtn.hidden = false;
    $('rw-ai-status').textContent = statusText;
    try {
      const raw = await hooks.extractAi({ prompt, imageBase64, signal });
      if (active !== model || signal.aborted) return;
      const data = parseAiJson(raw);
      aiSummaryNote = String(data.overview || '').trim();
      aiClaims = (Array.isArray(data.claims) ? data.claims : []).map(item => ({
        category: SEMANTICS[item?.category] ? item.category : 'claim',
        summary: String(item?.summary || '').trim(),
        quote: String(item?.quote || '').trim(),
        page: Number(item?.page) || model.page || 1,
      })).filter(c => c.summary || c.quote);
      renderAiClaims();
      $('rw-ai-status').textContent = aiClaims.length ? `已提炼 ${aiClaims.length} 条重要论据，请对照原文核对。` : '未提炼到明确论据，可尝试缩小范围或选中段落。';
    } catch (err) {
      if (signal.aborted) $('rw-ai-status').textContent = '已停止提炼。';
      else $('rw-ai-status').textContent = err?.message || '提炼失败，请稍后重试。';
    } finally {
      aiController = null;
      stopBtn.hidden = true;
    }
  }

  async function runDocExtraction() {
    const model = active;
    if (!model) return;
    const text = model.pages.map(p => `[第${p.number}页]\n${p.lines.map(l => l.text).join('\n')}`).join('\n\n').slice(0, 12000);
    if (!text.trim()) {
      $('rw-ai-status').textContent = '整篇未识别到文字层，建议在页内用「矩形框 / 椭圆圈」框出局部后点击 AI 提炼。';
      return;
    }
    const prompt = `请精读以下论文片段，为研究者提炼 4 到 6 条最重要的论据与关键信息（严格忠于原文，不得编造数据或原句）。\n文献题目：《${model.source.title}》\n正文片段：\n${text}\n\n请只输出合法 JSON：{"overview":"一句话概括本文核心贡献","claims":[{"category":"claim|method|data|question","summary":"提炼出的要点说明（中文）","quote":"对应的原文关键句","page":页码整数}]}`;
    await runAiExtraction({ prompt, statusText: '正在通读文献并提炼核心论据…' });
  }

  async function runPageOrSelectionExtraction(selectedText, pageNum) {
    const model = active;
    if (!model) return;
    const pNum = pageNum || model.page || 1;
    const pageObj = model.pages.find(p => p.number === pNum);
    const sourceText = selectedText || pageObj?.lines.map(l => l.text).join('\n').slice(0, 4500) || '';
    if (!sourceText.trim()) {
      await runRegionVisionExtraction(model, pNum, { x: 0, y: 0, w: model.view?.width || 600, h: model.view?.height || 800 });
      return;
    }
    const prompt = `请分析以下论文选段（第 ${pNum} 页），提炼其中的核心主张、研究方法、关键数据或潜在存疑点（忠于原文）。\n文献：《${model.source.title}》\n选段：\n${sourceText}\n\n请只输出合法 JSON：{"overview":"本段核心意思","claims":[{"category":"claim|method|data|question","summary":"提炼出的要点（中文）","quote":"原文中对应的依据句","page":${pNum}}]}`;
    await runAiExtraction({ prompt, statusText: `正在提炼第 ${pNum} 页${selectedText ? '选中片段' : ''}的重要论据…` });
  }

  async function runRegionVisionExtraction(model, pageNum, region) {
    try {
      const canvas = await crop(model, { page: pageNum, region });
      const base64 = canvas.toDataURL('image/png').split(',')[1];
      const prompt = `请识别这张论文截图（《${model.source.title}》第 ${pageNum} 页）中的文字、公式或图表数据，并提炼出重要论据。只输出合法 JSON：{"overview":"截图区域核心内容","claims":[{"category":"claim|method|data|question","summary":"提炼出的要点（中文）","quote":"识别出的关键原句或数据","page":${pageNum}}]}`;
      await runAiExtraction({ prompt, imageBase64: base64, statusText: `正在识图提炼第 ${pageNum} 页圈选区域…` });
    } catch (err) {
      $('rw-ai-status').textContent = err?.message || '区域截图失败，请重试。';
    }
  }

  function buildReadingReportData() {
    const model = active;
    if (!model) return null;
    const summary = $('rw-doc-summary').value.trim();
    const notes = hooks.entries().filter(item => item.key === model.key);
    const annos = getAnnotations(model.key);
    const groups = Object.fromEntries(SEMANTIC_ORDER.map(id => [id, []]));
    for (const n of notes) {
      const cat = SEMANTICS[n.color] ? n.color : (n.kind === 'question' ? 'question' : 'claim');
      groups[cat].push({ page: n.entry.page, quote: n.entry.quote || n.entry.caption || n.entry.label, note: n.note, topic: n.topic });
    }
    for (const a of annos) {
      if (a.tool === 'highlight' && notes.some(n => n.entry?.page === a.page && n.entry?.quote === a.quote)) continue;
      const cat = SEMANTICS[a.color] ? a.color : 'claim';
      groups[cat].push({ page: a.page, quote: a.quote || `[${TOOL_LABELS[a.tool] || '圈点标注'}]`, note: a.note, topic: '' });
    }
    return { title: model.source.title, summary, groups };
  }

  function exportMarkdownNotes() {
    const data = buildReadingReportData();
    if (!data) return;
    const lines = [`# 《${data.title}》精读笔记`, ''];
    if (data.summary) lines.push('## 全文阅读总结', '', data.summary, '');
    for (const id of SEMANTIC_ORDER) {
      const items = data.groups[id];
      if (!items.length) continue;
      lines.push(`## ${SEMANTICS[id].label}`, '');
      items.forEach((it, idx) => {
        lines.push(`${idx + 1}. **[第 ${it.page} 页]**${it.topic ? `（${it.topic}）` : ''} > ${it.quote}`);
        if (it.note) lines.push(`   - 批注：${it.note}`);
      });
      lines.push('');
    }
    download(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), `${safeTitle(data.title)}-精读笔记.md`);
    hooks.toast('已导出 Markdown 读书笔记');
  }

  let exportingWordNotes = false;
  async function exportWordNotes() {
    if (exportingWordNotes) return;
    const data = buildReadingReportData();
    if (!data || !hooks.exportWord) return;
    const button = $('rw-export-docx');
    exportingWordNotes = true;
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    }
    const blocks = [];
    if (data.summary) {
      blocks.push({ type: 'H2', runs: [{ text: '全文阅读总结' }] });
      blocks.push({ type: 'P', runs: [{ text: data.summary }] });
    }
    for (const id of SEMANTIC_ORDER) {
      const items = data.groups[id];
      if (!items.length) continue;
      blocks.push({ type: 'H2', runs: [{ text: SEMANTICS[id].label }] });
      for (const it of items) {
        blocks.push({ type: 'P', runs: [{ text: `[第 ${it.page} 页]${it.topic ? `（${it.topic}）` : ''} `, bold: true }, { text: it.quote }] });
        if (it.note) blocks.push({ type: 'P', runs: [{ text: '批注：', bold: true }, { text: it.note }] });
      }
    }
    if (!blocks.length) blocks.push({ type: 'P', runs: [{ text: '暂无精读笔记与标注。' }] });
    try {
      await hooks.exportWord({ title: `《${data.title}》精读笔记`, blocks, fileName: `${safeTitle(data.title)}-精读笔记.docx` });
      hooks.toast('已导出 Word 读书笔记');
    } catch (error) {
      hooks.toast(error?.message || 'Word 导出失败，请重试。');
    } finally {
      exportingWordNotes = false;
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    }
  }

  function chatContext(includePages = false) {
    if (!active) return null;
    const pageText = page => page?.lines.map(line => line.text).join('\n') || '';
    const page = active.pages.find(part => part.number === active.page);
    return {
      id: active.key || active.source.id, title: active.source.title, page: active.page, text: pageText(page),
      pages: includePages ? active.pages.map(part => ({ page: part.number, text: pageText(part) })) : [],
    };
  }
  function getVirtualStats() {
    if (!active) return null;
    const domCanvases = $('rw-pdf-page')?.querySelectorAll('.rw-page-slot canvas').length || 0;
    return {
      numPages: active.doc?.numPages || 0,
      activePage: active.page || 1,
      mountedCanvases: domCanvases,
      mountedPages: [...(active.mounted?.keys() || [])],
      cachedRasters: active.rasters?.size || 0,
      indexedPages: active.indexedPages || 0,
      indexComplete: Boolean(active.indexComplete),
    };
  }

  window.ReadingWorkbench = {
    init, open, close, locate, readArticleText, chatContext, renderAnnotations, getVirtualStats,
    getActiveSource: () => active?.source || null,
    getCurrentPage: () => active?.slotTops.length ? active.page : null,
  };
})();
