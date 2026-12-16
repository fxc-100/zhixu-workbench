/* Oleafly 风格工作台外壳（顶栏面包屑、四模式布局器、标签页、可视化/Markdown 切换、可拖拽分栏、OnlyOffice 抽屉补丁与新手引导）。
 * 通过 window.ZhixuModules.createStudioShell(deps) 注入依赖。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createStudioShell(deps) {
    const {
      $,
      escape,
      getState,
      current,
      save,
      isSettingUp,
      closeDocuments,
      closeReading,
      openLibrary,
      openLibraryStage,
      closeLibraryStage,
      openChat,
      setAssistantOpen,
      getPanel,
      getReadingUrl,
      getReadingName,
      renderReadingQuickPicker,
      getReadingQuickPicker,
      resumeReading,
      setReadingSplit,
      getSplitReadingBtn,
      getStudioSplitResizer,
      syncEditorToReading,
      toast,
      libraryStage,
    } = deps;

    // 1. OnlyOffice 风格抽屉标签与左侧导航展开/收起按钮补丁
    const findNav = $('find-panel')?.querySelector('.panel-quicknav');
    if (findNav && !$('find-drawer-tabs')) {
      const tabs = document.createElement('div');
      tabs.id = 'find-drawer-tabs';
      tabs.className = 'library-drawer-tabs';
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', '图书馆视图');
      tabs.innerHTML = '<button type="button" role="tab" aria-selected="false" data-lib-drawer-tab="sources">图书馆</button><button type="button" role="tab" aria-selected="true" data-lib-drawer-tab="search">在线检索</button>';
      findNav.after(tabs);
      tabs.querySelector('[data-lib-drawer-tab="sources"]').onclick = () => openLibrary();
    }
    const expandBtn = $('expand-nav');
    if (expandBtn && !expandBtn.querySelector('span:not(.ui-icon)')) {
      const lbl = document.createElement('span');
      lbl.textContent = '展开';
      expandBtn.append(lbl);
      expandBtn.title = '展开图标与文字导航';
    }
    const collapseBtn = $('collapse-nav');
    if (collapseBtn) collapseBtn.title = '收起为仅图标导航';

    // 2. 新手分步引导（保持 window.ZhixuGuidedTour）
    const navBottom = document.querySelector('#workspace-navigation .nav-bottom');
    let tourCard = null;
    let tourIdx = 0;
    let highlighted = null;
    const tourSteps = [
      { target: '#workspace-navigation', title: '1. 左侧抽屉与切换键', body: '文档、图书馆、精读、审阅与工作流都在左侧抽屉切换。点击顶部「« / 展开」可在仅图标与图标+文字之间自由展开。' },
      { target: '#nav-library', title: '2. 图书馆（含文献检索）', body: '个人资料收录、已保存题录与万方/OpenAlex/书籍古籍在线检索全部整合在「图书馆」抽屉内，无需多处寻找。' },
      { target: '#nav-reading', title: '3. PDF 精读独立分栏', body: '打开 PDF 精读提取原句或图表，点击「同屏分栏写」可把精读区独立列在左侧，一边看原文一边引用到正文。' },
      { target: '#manuscript-content', title: '4. 中央 Notion 式写作区', body: '主编辑区保持饱满宽敞的纯白画布，支持大纲提示、@ 引用文献、模板对照与实时保存。' },
      { target: '#ai-chat', title: '5. 右侧弹出式 AI 聊天', body: '点击右上角或左侧「AI 聊天」随时从右侧弹出助手面板，可勾选网络、图书馆或当前文档上下文协同起草。' },
      { target: '#export', title: '6. 双模型审阅与导出', body: '定稿前可用「审阅」核查逻辑与引用，确认无误后点击「导出 Word」生成规范文档。' },
    ];

    function clearTour() {
      if (highlighted) { highlighted.classList.remove('zhixu-tour-highlight'); highlighted = null; }
      if (tourCard) { tourCard.remove(); tourCard = null; }
    }

    function renderTourStep() {
      if (highlighted) { highlighted.classList.remove('zhixu-tour-highlight'); highlighted = null; }
      const item = tourSteps[tourIdx];
      if (!item) { clearTour(); return; }
      let el = document.querySelector(item.target);
      if (el && (el.hidden || !el.getClientRects().length)) el = null;
      if (el) {
        el.classList.add('zhixu-tour-highlight');
        highlighted = el;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      if (!tourCard) {
        tourCard = document.createElement('aside');
        tourCard.className = 'zhixu-tour-card';
        tourCard.setAttribute('role', 'dialog');
        tourCard.setAttribute('aria-label', '工作台使用引导');
        document.body.append(tourCard);
      }
      tourCard.innerHTML = `<div class="zhixu-tour-head"><span>功能引导 · ${tourIdx + 1} / ${tourSteps.length}</span><button type="button" class="text-button small" data-tour-close>关闭</button></div><h3>${escape(item.title)}</h3><p>${escape(item.body)}</p><div class="zhixu-tour-actions">${tourIdx > 0 ? '<button type="button" class="button small" data-tour-prev>上一步</button>' : ''}${tourIdx < tourSteps.length - 1 ? '<button type="button" class="button small primary" data-tour-next>下一步</button>' : '<button type="button" class="button small primary" data-tour-done>完成引导</button>'}</div>`;
      const rect = el ? el.getBoundingClientRect() : null;
      const cw = Math.min(340, window.innerWidth - 24);
      let left = Math.round((window.innerWidth - cw) / 2);
      let top = Math.round(window.innerHeight * 0.25);
      if (rect) {
        if (rect.right + cw + 20 < window.innerWidth) { left = rect.right + 14; top = Math.max(16, Math.min(rect.top, window.innerHeight - 230)); }
        else if (rect.left - cw - 20 > 0) { left = rect.left - cw - 14; top = Math.max(16, Math.min(rect.top, window.innerHeight - 230)); }
        else { left = Math.max(12, Math.min(rect.left, window.innerWidth - cw - 12)); top = rect.bottom + 14 + 210 < window.innerHeight ? rect.bottom + 12 : Math.max(16, rect.top - 220); }
      }
      tourCard.style.left = left + 'px';
      tourCard.style.top = top + 'px';
      tourCard.querySelector('[data-tour-close]').onclick = clearTour;
      tourCard.querySelector('[data-tour-prev]')?.addEventListener('click', () => { tourIdx--; renderTourStep(); });
      tourCard.querySelector('[data-tour-next]')?.addEventListener('click', () => { tourIdx++; renderTourStep(); });
      tourCard.querySelector('[data-tour-done]')?.addEventListener('click', () => {
        try { localStorage.setItem('zhixu-tour-done-v1', '1'); } catch (_) {}
        clearTour();
        toast('已熟悉工作台主要功能，祝写作顺利');
      });
    }

    function startGuidedTour() {
      if ($('workspace').hidden) return;
      $('workspace').classList.remove('nav-collapsed');
      closeDocuments();
      tourIdx = 0;
      renderTourStep();
    }

    if (navBottom && !$('open-guided-tour')) {
      const tourBtn = document.createElement('button');
      tourBtn.type = 'button';
      tourBtn.id = 'open-guided-tour';
      tourBtn.className = 'text-button tour-launch-button';
      tourBtn.textContent = '? 使用引导';
      navBottom.prepend(tourBtn);
      tourBtn.onclick = () => startGuidedTour();
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && tourCard) clearTour(); });
    window.ZhixuGuidedTour = { start: startGuidedTour, close: clearTour };

    // 3. Oleafly 风格顶栏、标签页条、可视化/Markdown 切换与可拖拽分栏
    const ms = document.querySelector('.manuscript');
    const docBar = ms?.querySelector('.document-bar');
    const docTitle = $('document-bar-title');
    const docActions = $('document-actions');
    const controlBar = ms?.querySelector('.editor-control-bar');
    const editorTools = controlBar?.querySelector('.editor-tools');
    const splitReadingBtn = getSplitReadingBtn();
    const studioSplitResizer = getStudioSplitResizer();
    const editor = $('editor');
    const manuscriptContent = $('manuscript-content');
    const editorSheet = ms.querySelector('.editor-sheet');
    const SCROLL_STORAGE_KEY = 'zhixu-studio-scroll-v1';
    const editorViews = new Map();
    try {
      const cachedScrolls = JSON.parse(sessionStorage.getItem(SCROLL_STORAGE_KEY) || '{}');
      if (cachedScrolls && typeof cachedScrolls === 'object') {
        for (const [pid, item] of Object.entries(cachedScrolls)) {
          if (item && typeof item === 'object' && item.scroll && typeof item.scroll === 'object') {
            editorViews.set(pid, { scroll: item.scroll, lastScroll: Number(item.lastScroll) || 0 });
          }
        }
      }
    } catch (_) {}
    const persistScrollCache = () => {
      try {
        const entries = [...editorViews.entries()].slice(-30).map(([pid, v]) => [
          pid,
          { scroll: v.scroll || {}, lastScroll: Number(v.lastScroll) || 0 },
        ]);
        sessionStorage.setItem(SCROLL_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
      } catch (_) {}
    };
    const readingViews = new Map();
    let visibleEditorView;
    let editorSelection;
    let restoreFrame = 0;
    let splitTab = 'studio-tab-pdf';

    function editorMode() {
      if ($('workspace').hidden || manuscriptContent.hidden || !libraryStage.hidden || isSettingUp()) return null;
      return ms.classList.contains('reading-split') ? 'split' : 'editor';
    }

    function editorScroller() {
      return [editorSheet, ms].find(node => /^(auto|scroll)$/.test(getComputedStyle(node).overflowY) &&
        node.scrollHeight > node.clientHeight) || document.scrollingElement;
    }

    function readEditorSelection() {
      const selection = window.getSelection();
      if (!editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) return null;
      return {anchor: selection.anchorNode, anchorOffset: selection.anchorOffset, focus: selection.focusNode, focusOffset: selection.focusOffset};
    }

    function computeTextOffset(node, offset) {
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let total = 0;
      let cur;
      if (node.nodeType === Node.TEXT_NODE) {
        const clamped = Math.max(0, Math.min(offset, node.length));
        while ((cur = walker.nextNode())) {
          if (cur === node) return total + clamped;
          total += cur.length;
        }
        return total;
      }
      const children = node.childNodes;
      const ref = offset < children.length ? children[offset] : null;
      while ((cur = walker.nextNode())) {
        if (ref) {
          const pos = ref.compareDocumentPosition(cur);
          if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
            total += cur.length;
            continue;
          }
          break;
        } else {
          if (node.contains(cur) || (node.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_PRECEDING)) {
            total += cur.length;
            continue;
          }
          break;
        }
      }
      return total;
    }

    function recordBoundary(node, offset) {
      const path = [];
      offset = Math.min(offset, node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length);
      const textOffset = computeTextOffset(node, offset);
      const name = node.nodeName;
      for (; node !== editor; node = node.parentNode) {
        path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
      }
      return {path, offset, name, textOffset};
    }

    function restoreBoundary(point) {
      let node = editor;
      for (const index of point.path) node = node?.childNodes[index];
      if (node?.nodeName === point.name && point.offset <= (node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length)) {
        return [node, point.offset];
      }
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let remaining = point.textOffset;
      while ((node = walker.nextNode())) {
        if (remaining <= node.length) return [node, remaining];
        remaining -= node.length;
      }
      return [editor, editor.childNodes.length];
    }

    document.addEventListener('selectionchange', () => {
      if (!visibleEditorView) return;
      const selection = readEditorSelection();
      if (selection) editorSelection = selection;
    });

    function rememberEditorView(reloading = false) {
      const modeNow = editorMode();
      const idNow = current()?.id;
      const fallbackView = (!reloading && !visibleEditorView && modeNow && idNow && !editorViews.has(idNow))
        ? { id: idNow, mode: modeNow }
        : null;
      const view = visibleEditorView || fallbackView;
      if (view && view.mode === modeNow) {
        const previous = editorViews.get(view.id) || {scroll: {}};
        const scrollTop = editorScroller().scrollTop;
        previous.scroll[view.mode] = scrollTop;
        previous.lastScroll = scrollTop;
        const selection = readEditorSelection() || editorSelection;
        if (selection && editor.contains(selection.anchor) && editor.contains(selection.focus)) {
          previous.anchor = recordBoundary(selection.anchor, selection.anchorOffset);
          previous.focus = recordBoundary(selection.focus, selection.focusOffset);
        }
        editorViews.set(view.id, previous);
        persistScrollCache();
      }
      if (reloading) {
        visibleEditorView = null;
        editorSelection = null;
      }
    }

    function syncEditorView() {
      const mode = editorMode();
      const id = current()?.id;
      if (visibleEditorView?.id === id && visibleEditorView?.mode === mode) return;
      visibleEditorView = null;
      editorSelection = null;
      if (restoreFrame) cancelAnimationFrame(restoreFrame);
      if (!mode || !id) { restoreFrame = 0; return; }
      restoreFrame = requestAnimationFrame(() => {
        restoreFrame = 0;
        if (mode !== editorMode() || id !== current()?.id) return;
        visibleEditorView = {id, mode};
        const saved = editorViews.get(id);
        if (!saved) return;
        const active = document.activeElement;
        if (saved.anchor) {
          window.getSelection().setBaseAndExtent(...restoreBoundary(saved.anchor), ...restoreBoundary(saved.focus));
          if (active && active !== document.body && !editor.contains(active) && active.getClientRects().length) {
            active.focus({preventScroll: true});
          }
          editorSelection = readEditorSelection();
        }
        editorScroller().scrollTop = saved.scroll[mode] ?? saved.lastScroll;
      });
    }

    function syncStudioUiState() {
      const state = getState();
      const inLib = !libraryStage.hidden;
      const inReading = !$('reading-mode').hidden;
      const inSplit = Boolean(ms?.classList.contains('reading-split'));
      const activeMode = inLib ? 'library' : inSplit ? 'split' : inReading ? 'reader' : 'editor';

      $('studio-layout-switch')?.querySelectorAll('[data-studio-mode]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.dataset.studioMode === activeMode));
      });
      const cur = current();
      if ($('studio-tab-doc-name')) $('studio-tab-doc-name').textContent = cur?.title || '文稿';
      if ($('studio-tab-pdf-name')) $('studio-tab-pdf-name').textContent = getReadingUrl() ? getReadingName() : '＋ 关联精读 PDF';
      if (!inSplit) splitTab = 'studio-tab-pdf';
      const selectedTab = inLib ? 'studio-tab-lib' : inSplit ? splitTab : inReading ? 'studio-tab-pdf' : 'studio-tab-doc';
      $('studio-tabbar')?.querySelectorAll('[role="tab"]').forEach(tab => {
        const selected = tab.id === selectedTab;
        tab.setAttribute('aria-selected', String(selected));
        if (!tab.parentElement.contains(document.activeElement)) tab.tabIndex = selected ? 0 : -1;
      });
      $('editor-sync-reading')?.setAttribute('aria-pressed', String(inSplit));
      const chatOpen = !$('workspace').classList.contains('assistant-collapsed') && getPanel() === 'assistant';
      $('topbar-chat')?.setAttribute('aria-pressed', String(chatOpen));
      $('topbar-theme')?.setAttribute('data-paper-active', state.preferences?.paper || 'white');
      syncEditorView();
    }

    function selectStudioMode(mode) {
      const settingUpNow = isSettingUp();
      if (mode === 'library') { openLibraryStage('all'); return; }
      if (mode === 'editor') {
        if (!libraryStage.hidden) closeLibraryStage(true);
        if (!$('reading-mode').hidden) closeReading();
        if (settingUpNow) { $('setup-screen').hidden = false; manuscriptContent.hidden = true; }
        else if (current()) { $('setup-screen').hidden = true; manuscriptContent.hidden = false; }
        syncStudioUiState();
        return;
      }
      if (mode === 'split') {
        if (settingUpNow || !current()) { toast('请先创建或打开一篇文稿，再开启写作与精读分栏'); return; }
        setReadingSplit(true);
        return;
      }
      if (mode !== 'reader') return;
      rememberEditorView();
      if (!libraryStage.hidden) closeLibraryStage(false);
      if ($('reading-mode').hidden) {
        $('setup-screen').hidden = true;
        $('reading-mode').hidden = false;
        if (!getReadingUrl()) {
          $('reading-title').textContent = '选择精读文献';
          $('reading-file-name').textContent = '未打开 PDF · 可从下方快速选取';
          $('reading-frame').hidden = true;
          $('reading-tools').hidden = true;
          $('reading-native').disabled = true;
          renderReadingQuickPicker();
          const picker = getReadingQuickPicker();
          if (picker) picker.hidden = false;
        }
      }
      ms.classList.remove('reading-split');
      if (splitReadingBtn) {
        splitReadingBtn.setAttribute('aria-pressed', 'false');
        splitReadingBtn.textContent = '同屏分栏写';
      }
      manuscriptContent.hidden = true;
      syncStudioUiState();
      resumeReading();
    }

    if (docBar && docTitle && docActions && !$('studio-layout-switch')) {
      const crumb = document.createElement('span');
      crumb.className = 'topbar-crumb';
      crumb.setAttribute('aria-hidden', 'true');
      crumb.innerHTML = '知序<b>›</b>';
      docTitle.before(crumb);
      docTitle.title = '点击可重命名文稿';
      docTitle.addEventListener('click', () => { if (current() && !isSettingUp()) $('rename-project')?.click(); });

      const switcher = document.createElement('div');
      switcher.id = 'studio-layout-switch';
      switcher.className = 'studio-layout-switch';
      switcher.setAttribute('role', 'group');
      switcher.setAttribute('aria-label', '视图布局切换');
      switcher.innerHTML = `
        <button type="button" data-studio-mode="editor" aria-pressed="true" title="仅显示中央写作编辑器">
          <svg viewBox="0 0 18 18" aria-hidden="true"><rect x="3" y="2.5" width="12" height="13" rx="2"/><path d="M6 6.5h6M6 9.5h6M6 12.5h4"/></svg>
        </button>
        <button type="button" data-studio-mode="split" aria-pressed="false" title="左写作 + 右文献精读双栏对照">
          <svg viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="2.5" width="13" height="13" rx="2"/><path d="M9 2.5v13M5 6.5h2M5 9.5h2M11 6.5h2.5M11 9.5h2.5"/></svg>
        </button>
        <button type="button" data-studio-mode="reader" aria-pressed="false" title="全屏文献精读">
          <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4.2A1.7 1.7 0 0 1 4.7 2.5H8.5c.6 0 1 .4 1 1v12c0-.6-.4-1-1-1H4.7A1.7 1.7 0 0 0 3 15.5V4.2Z"/><path d="M15 4.2A1.7 1.7 0 0 0 13.3 2.5H9.5c-.6 0-1 .4-1 1v12c0-.6.4-1 1-1h3.8a1.7 1.7 0 0 1 1.7 1.7V4.2Z"/></svg>
        </button>
        <button type="button" data-studio-mode="library" aria-pressed="false" title="打开书架图书馆">
          <svg viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="3" width="3.5" height="12" rx="1"/><rect x="7.2" y="3" width="3.5" height="12" rx="1"/><path d="M12.2 3.5l3-.6 1.5 11.4-3 .6z"/></svg>
        </button>`;
      docActions.before(switcher);

      switcher.querySelectorAll('[data-studio-mode]').forEach(btn => {
        btn.onclick = () => selectStudioMode(btn.dataset.studioMode);
      });

      const micro = document.createElement('div');
      micro.className = 'topbar-micro-tools';
      micro.innerHTML = `
        <button type="button" class="topbar-icon-btn" id="topbar-history" title="版本历史" aria-label="版本历史"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9a6 6 0 1 0 1.7-4.2L3 6.5"/><path d="M3 3.2v3.3h3.3M9 5.8v3.5l2.3 1.4"/></svg></button>
        <button type="button" class="topbar-icon-btn" id="topbar-template" title="模板对照与目录结构" aria-label="模板对照"><svg viewBox="0 0 18 18" aria-hidden="true"><rect x="3" y="2.8" width="12" height="12.4" rx="2"/><path d="M7.5 2.8v12.4M3 7.2h12"/></svg></button>
        <button type="button" class="topbar-icon-btn" id="topbar-review" title="AI 审阅全文" aria-label="论文审阅"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2.5l5 2v4.3c0 3.2-2.1 5.6-5 6.7-2.9-1.1-5-3.5-5-6.7V4.5l5-2z"/><path d="M6.8 9.2l1.6 1.6 3-3.2"/></svg></button>
        <button type="button" class="topbar-icon-btn" id="topbar-theme" title="切换纸张背景（白 / 暖纸 / 深色）" aria-label="切换纸张背景"><svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="3.2"/><path d="M9 2.2v1.6M9 14.2v1.6M2.2 9h1.6M14.2 9h1.6M4.2 4.2l1.1 1.1M12.7 12.7l1.1 1.1M13.8 4.2l-1.1 1.1M5.3 12.7l-1.1 1.1"/></svg></button>
        <button type="button" class="topbar-icon-btn" id="topbar-chat" title="展开 / 收起右侧 AI 聊天" aria-label="AI 聊天"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3.5 4.2A1.7 1.7 0 0 1 5.2 2.5h7.6a1.7 1.7 0 0 1 1.7 1.7v6.6a1.7 1.7 0 0 1-1.7 1.7H7.3l-3.3 2.7v-2.7H5.2a1.7 1.7 0 0 1-1.7-1.7V4.2z"/></svg></button>`;
      const docMenu = docActions.querySelector('.document-menu');
      if (docMenu) docMenu.before(micro);
      else docActions.append(micro);

      $('topbar-history').onclick = () => $('menu-history')?.click();
      $('topbar-template').onclick = () => $('open-manuscript-template')?.click();
      $('topbar-review').onclick = () => $('review')?.click();
      $('topbar-theme').onclick = () => {
        const state = getState();
        const order = ['white', 'warm', 'dark'];
        const labels = { white: '纯净白纸', warm: '护眼暖纸', dark: '深色夜读' };
        const cur = state.preferences?.paper || 'white';
        const next = order[(order.indexOf(cur) + 1) % order.length];
        const prev = state.preferences;
        state.preferences = { ...(state.preferences || {}), paper: next };
        if (!save()) {
          state.preferences = prev;
          toast('未能保存主题设置');
          return;
        }
        window.workbenchSettings.applyPreferences(state.preferences);
        syncStudioUiState();
        toast('纸张背景已切为：' + labels[next]);
      };
      $('topbar-chat').onclick = () => {
        const open = !$('workspace').classList.contains('assistant-collapsed') && getPanel() === 'assistant';
        if (open) setAssistantOpen(false);
        else openChat();
      };
    }

    if (controlBar && editorTools && !$('studio-tabbar')) {
      const tabbar = document.createElement('div');
      tabbar.id = 'studio-tabbar';
      tabbar.className = 'studio-tabbar';
      tabbar.setAttribute('role', 'tablist');
      tabbar.setAttribute('aria-label', '工作区标签页');
      tabbar.innerHTML = `
        <button type="button" id="studio-tab-doc" role="tab" aria-selected="true" aria-controls="manuscript-content"><span class="tab-dot"></span><span id="studio-tab-doc-name">文稿</span></button>
        <button type="button" id="studio-tab-pdf" role="tab" aria-selected="false" aria-controls="reading-mode" tabindex="-1"><span id="studio-tab-pdf-name">＋ 关联精读 PDF</span></button>
        <button type="button" id="studio-tab-lib" role="tab" aria-selected="false" aria-controls="library-stage" tabindex="-1"><span>图书馆</span></button>`;
      editorTools.before(tabbar);

      const tabs = [...tabbar.querySelectorAll('[role="tab"]')];
      const setTabStop = tab => tabs.forEach(button => { button.tabIndex = button === tab ? 0 : -1; });
      for (const tab of tabs) {
        const panel = $(tab.getAttribute('aria-controls'));
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
      }
      tabbar.addEventListener('keydown', event => {
        const index = tabs.indexOf(event.target);
        if (index < 0 || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        let next;
        if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
        else if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        else return;
        event.preventDefault();
        setTabStop(tabs[next]);
        tabs[next].focus();
      });
      tabbar.addEventListener('focusin', event => { if (tabs.includes(event.target)) setTabStop(event.target); });
      tabbar.addEventListener('focusout', event => {
        if (!tabbar.contains(event.relatedTarget)) setTabStop(tabbar.querySelector('[aria-selected="true"]'));
      });

      $('studio-tab-doc').onclick = event => {
        if (ms.classList.contains('reading-split')) {
          splitTab = 'studio-tab-doc';
          syncStudioUiState();
        } else selectStudioMode('editor');
        if (event.detail) editor.focus({preventScroll: true});
      };
      $('studio-tab-pdf').onclick = () => {
        splitTab = 'studio-tab-pdf';
        selectStudioMode('split');
      };
      $('studio-tab-lib').onclick = () => {
        selectStudioMode('library');
        $('studio-layout-switch')?.querySelector('[data-studio-mode="library"]')?.focus({preventScroll: true});
      };

      const pill = document.createElement('div');
      pill.className = 'editor-mode-pill';
      pill.setAttribute('role', 'group');
      pill.setAttribute('aria-label', '编辑视图');
      pill.innerHTML = '<button type="button" id="editor-mode-visual" aria-pressed="true">可视化</button><button type="button" id="editor-mode-source" aria-pressed="false">Markdown</button>';
      editorTools.prepend(pill);

      $('editor-mode-visual').onclick = () => {
        if ($('markdown-dialog')?.open) $('markdown-cancel')?.click();
        $('editor')?.focus({ preventScroll: true });
      };
      $('editor-mode-source').onclick = () => $('open-markdown')?.click();
      if ($('markdown-dialog')) {
        new MutationObserver(() => {
          const open = Boolean($('markdown-dialog').open);
          $('editor-mode-visual')?.setAttribute('aria-pressed', String(!open));
          $('editor-mode-source')?.setAttribute('aria-pressed', String(open));
        }).observe($('markdown-dialog'), { attributes: true, attributeFilter: ['open'] });
      }

      const syncBtn = document.createElement('button');
      syncBtn.type = 'button';
      syncBtn.id = 'editor-sync-reading';
      syncBtn.className = 'format-button editor-sync-reading';
      syncBtn.textContent = '精读联动 →';
      syncBtn.title = '在右侧同步打开或跳转到当前引用文献的精读位置';
      editorTools.append(syncBtn);
      syncBtn.onclick = syncEditorToReading;
    }

    if (studioSplitResizer && ms) {
      let dragging = null;
      const splitRatio = () => Number.parseFloat(ms.style.getPropertyValue('--studio-split-left')) || 50;
      const splitLimits = width => {
        const min = Math.max(32, Math.min(45, width ? (260 / width) * 100 : 32));
        const max = Math.min(100 - min, width ? Math.max(50, (width - 266) / width * 100) : 68);
        return {min, max};
      };
      const syncSplitValue = (value, {min, max}) => {
        studioSplitResizer.setAttribute('aria-valuemin', min.toFixed(2));
        studioSplitResizer.setAttribute('aria-valuemax', max.toFixed(2));
        studioSplitResizer.setAttribute('aria-valuenow', Math.max(min, Math.min(max, value)).toFixed(2));
      };
      const setSplitRatio = (value, limits) => {
        const ratio = Math.max(limits.min, Math.min(limits.max, value));
        ms.style.setProperty('--studio-split-left', `${ratio.toFixed(2)}%`);
        syncSplitValue(ratio, limits);
      };
      studioSplitResizer.tabIndex = 0;
      studioSplitResizer.setAttribute('aria-controls', manuscriptContent.id);
      syncSplitValue(50, splitLimits(0));
      new ResizeObserver(([entry]) => {
        const value = splitRatio();
        const limits = splitLimits(entry.contentRect.width);
        if (ms.classList.contains('reading-split') && (value < limits.min || value > limits.max)) {
          setSplitRatio(value, limits);
        } else syncSplitValue(value, limits);
      }).observe(ms);
      studioSplitResizer.addEventListener('keydown', event => {
        if (!ms.classList.contains('reading-split') || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        const limits = splitLimits(ms.clientWidth);
        const value = Math.max(limits.min, Math.min(limits.max, splitRatio()));
        let next;
        if (event.key === 'ArrowLeft') next = value - 2;
        else if (event.key === 'ArrowRight') next = value + 2;
        else if (event.key === 'Home') next = limits.min;
        else if (event.key === 'End') next = limits.max;
        else return;
        event.preventDefault();
        setSplitRatio(next, limits);
      });
      studioSplitResizer.addEventListener('pointerdown', e => {
        if (e.button !== 0 || !ms.classList.contains('reading-split')) return;
        e.preventDefault();
        const rect = ms.getBoundingClientRect();
        dragging = { left: rect.left, width: rect.width, limits: splitLimits(rect.width) };
        studioSplitResizer.setPointerCapture(e.pointerId);
        ms.classList.add('is-resizing-split');
      });
      studioSplitResizer.addEventListener('pointermove', e => {
        if (!dragging || !dragging.width) return;
        setSplitRatio(((e.clientX - dragging.left) / dragging.width) * 100, dragging.limits);
      });
      const stopDrag = () => {
        if (!dragging) return;
        dragging = null;
        ms.classList.remove('is-resizing-split');
      };
      studioSplitResizer.addEventListener('pointerup', stopDrag);
      studioSplitResizer.addEventListener('pointercancel', stopDrag);
      studioSplitResizer.addEventListener('lostpointercapture', stopDrag);
    }

    function restoreSavedRange(projectId = current()?.id) {
      const saved = projectId ? editorViews.get(projectId) : null;
      if (!saved?.anchor) return null;
      try {
        const [aNode, aOffset] = restoreBoundary(saved.anchor);
        const [fNode, fOffset] = saved.focus ? restoreBoundary(saved.focus) : [aNode, aOffset];
        const range = document.createRange();
        range.setStart(aNode, aOffset);
        range.setEnd(fNode, fOffset);
        range.collapse(false);
        return range;
      } catch {
        return null;
      }
    }

    function commitEditorView() {
      if (restoreFrame) {
        cancelAnimationFrame(restoreFrame);
        restoreFrame = 0;
      }
      const mode = editorMode();
      const id = current()?.id;
      if (!mode || !id) return;
      visibleEditorView = { id, mode };
      editorSelection = readEditorSelection();
      rememberEditorView();
    }

    syncStudioUiState();

    return {
      syncStudioUiState,
      rememberEditorView,
      restoreSavedRange,
      commitEditorView,
      getReadingView: id => readingViews.get(id),
      rememberReadingView: view => readingViews.set(view.projectId, view),
      startGuidedTour,
      closeGuidedTour: clearTour,
    };
  }

  window.ZhixuModules.createProjectSwitcher = ({getState,storage,flush,dirty,activate,toast})=>{
    let busy=false;
    return async target=>{
      const source=getState().current;
      if(busy || !target)return false;
      busy=true;
      try{
        if(!flush())throw Error('save');
        await storage.flushIdbWrites();
        if(!await storage.ensureProjectHydrated(target,getState())){
          toast('文稿读取失败，请重试');
          return false;
        }
        if(source!==getState().current || dirty())return false;
        await storage.persistWorkspace({...getState(),current:target});
        if(source!==getState().current || dirty() || storage.hasPendingWrites())return false;
        activate(target);
        return true;
      }catch{
        toast('保存失败，请先导出 Word 并重试保存');
        return false;
      }finally{busy=false}
    };
  };

  window.ZhixuModules.createStudioShell = createStudioShell;
})();
