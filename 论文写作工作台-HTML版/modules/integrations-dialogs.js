/* Zotero、在线/补充文献检索、文献接入指引、连接与存储设置对话框模块。
 * 通过 window.ZhixuModules.createIntegrationsDialogs(deps) 注入依赖。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createIntegrationsDialogs(deps) {
    const {
      $,
      escape,
      getState,
      current,
      save,
      toast,
      dialog,
      formatTime,
      fileSize,
      uid,
      isDuplicate,
      normalizeLibraryRecord,
      matchingSource,
      withWanfangMetadata,
      withSourceMetadata,
      searchableRecord,
      conflictingDoi,
      makeDoiConflictNote,
      sourceLink,
      originalAction,
      readRecord,
      originalDialog,
      renderSideSources,
      renderPersonalDocs,
      renderRecords,
      renderReferenceFollowups,
      openPersonalDialog,
      openRealLibrary,
      openRealSearch,
      openChat,
      openManuscriptTemplate,
      templatesOf,
      openBackupDialog,
      openHistory,
      openTrash,
      backupRefs,
      getSaveFailed,
      getLastSavedAt,
      LibraryBackend,
      getPanel,
      setView,
      showPanel,
      updateDocument,
      collectFiles,
      materialOptions,
      storageKey = 'zhixu-workspace-v1',
      chatHistoryKey = 'zhixu-ai-chat-history-v1',
      reviewHistoryKey = 'zhixu-review-history-v1',
    } = deps;

    function openZoteroDialog() {
      const state = getState();
      window.workbenchIntegrations.openZotero(dialog, escape, records => {
        if (!records.length) return { message: '请先勾选要导入的文献。' };
        const before = state.library.slice();
        let added = 0;
        let duplicate = 0;
        for (const record of records) {
          if (isDuplicate(state.library, record)) { duplicate++; continue; }
          const item = {
            ...record,
            id: uid(),
            origin: 'Zotero 导入',
            sourceType: 'personal',
            categories: ['uncategorized'],
            attachments: [],
            availability: record.abstract ? 'abstract' : 'citation',
            addedAt: Date.now(),
          };
          state.library.unshift(normalizeLibraryRecord(item));
          added++;
        }
        if (added && !save()) {
          state.library = before;
          return { message: '保存失败，请检查浏览器存储空间。' };
        }
        renderSideSources();
        renderPersonalDocs();
        return { message: `已加入 ${added} 条，跳过 ${duplicate} 条重复文献。`, done: true };
      });
    }

    function openLiteratureGuide() {
      dialog(`<h2 tabindex="-1">文献接入指引</h2>
        <section class="connection-guide" aria-labelledby="guide-zotero-title">
          <h3 id="guide-zotero-title">从 Zotero 导入题录</h3>
          <ol><li>在 Zotero 中同步个人文献库。</li><li>在 Zotero 网页设置创建 API 密钥，开启个人文献库读取权限。</li><li>回到工作台验证并连接，勾选需要的题录，再点「加入图书馆」。</li></ol>
          <button type="button" class="button small" id="guide-open-zotero">选择 Zotero 文献</button>
        </section>
        <section class="connection-guide" aria-labelledby="guide-personal-title">
          <h3 id="guide-personal-title">收录自己的资料</h3>
          <p>可以填写题名和作者，附上 PDF、Word 或扫描件。已有 BibTeX、RIS 或 CSV 题录时，在收录窗口选择「从文件导入」。</p>
          <button type="button" class="button small" id="guide-add-material">收录文献</button>
        </section>
        <div class="dialog-actions"><button type="button" class="button" data-close>关闭</button></div>`);
      $('guide-open-zotero').onclick = openZoteroDialog;
      $('guide-add-material').onclick = openPersonalDialog;
      $('dialog-title').focus({ preventScroll: true });
    }

    const literatureScopes = '<option value="general">综合检索</option><option value="medical">医学检索</option>';
    const providerNames = {
      'google-books': 'Google Books',
      wanfang: '万方',
      pubmed: 'PubMed',
      europepmc: 'Europe PMC',
      sinomed: 'SinoMed',
      doaj: 'DOAJ',
      doab: 'DOAB',
      openlibrary: 'Open Library',
      openalex: 'OpenAlex',
      crossref: 'Crossref',
      ncpssd: '国家哲学社会科学文献中心',
      cnki: '知网',
      cqvip: '维普',
    };
    const literatureSourceName = record => (record.sourceRefs || [{ provider: record.provider }])
      .map(item => providerNames[item.provider])
      .filter(Boolean)
      .filter((name, index, names) => names.indexOf(name) === index)
      .join(' / ');
    const domesticProviders = [['cnki', '知网'], ['cqvip', '维普'], ['ncpssd', '国家哲学社会科学文献中心']];
    const domesticTools = `<details class="detail-section" data-domestic-tools><summary>导入已有中文题录</summary>
      <p class="search-note">已有本地导出的中文题录或 PDF 时，可直接在此收录到图书馆。</p>
      <div class="toolbar-row"><label>来源标注<select data-domestic-provider>${domesticProviders.map(([provider, label]) =>
        `<option value="${provider}">${label}</option>`).join('')}</select></label><button class="button small" type="button" data-domestic-import>导入题录 / 收录文件</button></div></details>`;

    function bindDomesticImport(root, onImported) {
      const tools = root.querySelector('[data-domestic-tools]');
      if (!tools) return;
      tools.querySelector('[data-domestic-import]').onclick = () => openImportDialog({
        target: 'library',
        provider: tools.querySelector('[data-domestic-provider]').value,
        onImported,
      });
    }

    async function searchLiterature(q, scope, { page = 1, yearFrom = '', yearTo = '', extra = false, liveOnly = false, includeBooks = false, signal } = {}) {
      const jobs = [];
      const readResponse = async (url, options = {}) => {
        const response = await fetch(url, { ...options, signal });
        const data = await response.json();
        if (!response.ok || !data.ok) throw Error(data.error?.message || '检索暂不可用。');
        if (liveOnly && data.mode === 'demo') throw Error('在线检索未启用。');
        return data;
      };
      const wanfang = () => {
        jobs.push({
          name: '万方',
          promise: readResponse('/api/wf/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q, start: (page - 1) * 12, rows: 12, yearFrom, yearTo }),
          }),
        });
      };
      const supplement = (source, name) => {
        jobs.push({
          name,
          promise: readResponse('/api/literature/search?' + new URLSearchParams({
            q,
            source,
            page: String(page),
            yearFrom,
            yearTo,
            ...(includeBooks ? { includeBooks: '1' } : {}),
          })),
        });
      };
      if (scope === 'general' || scope === 'medical') {
        if (scope === 'general' || extra) wanfang();
        if (scope === 'medical') supplement('medical', 'PubMed');
        if (scope === 'general' && extra) supplement('papers', /^\s*(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\//i.test(q) ? 'Crossref' : 'OpenAlex');
      } else {
        supplement(scope, { books: 'DOAB', openlibrary: 'Open Library', papers: 'OpenAlex / Crossref', doaj: 'DOAJ' }[scope]);
      }
      const outcomes = await Promise.allSettled(jobs.map(job => job.promise));
      if (signal?.aborted) throw signal.reason;
      const data = { records: [], total: 0, hasMore: false, sources: [] };
      outcomes.forEach((outcome, index) => {
        const name = jobs[index].name;
        if (outcome.status === 'rejected') {
          data.sources.push({ name, error: outcome.reason instanceof SyntaxError ? '请通过工作台启动器打开。' : outcome.reason.message });
          return;
        }
        const result = outcome.value;
        data.sources.push(...(result.sources || [{ name }]));
        data.total += Number(result.total) || 0;
        data.hasMore ||= Boolean(result.hasMore);
        if (result.catalog) data.catalog = result.catalog;
        for (const record of result.records || []) {
          const existing = matchingSource(data.records, record);
          if (existing) data.records[data.records.indexOf(existing)] = withWanfangMetadata(withSourceMetadata(existing, record), record);
          else data.records.push(record);
        }
      });
      return data;
    }

    const literatureStatus = data => data.sources.map(({ name, error }) => error ? `${name}：${error}` : name).join(' · ');
    const literatureExtraLabel = scope => scope === 'medical' ? '同时查万方' : '同时查外文论文';

    function openSupplement(query = '', scope = 'books', resume) {
      const state = getState();
      dialog(`<h2>检索图书与论文</h2>
        <form id="supplement-form" class="form-stack">
          <div class="catalog-filters">
            <label>检索范围<select id="supplement-source">${literatureScopes}<option value="doaj">DOAJ 开放期刊（在线）</option><option value="books">开放图书与章节（本地）</option><option value="zlibrary">Z-Library 补充书目（本地）</option><option value="openlibrary">Open Library 馆藏（在线）</option><option value="papers">学术论文与 DOI（在线）</option></select></label>
            <label id="supplement-label">书名、作者或 ISBN<input id="supplement-query" type="search" maxlength="250" required autocomplete="off" value="${escape(query)}"></label>
          </div>
          <label class="check-line" id="supplement-extra-options" hidden><input type="checkbox" id="supplement-extra"><span></span></label>
          <div class="toolbar-row" id="supplement-medical-tools" hidden><button type="button" class="button small" id="supplement-sinomed-import">导入已有 SinoMed 题录</button></div>
          ${domesticTools}
          <div class="toolbar-row">
            <button type="submit" class="button small primary">检索</button>
            <button type="button" class="button small" id="supplement-import">导入我的书目</button>
          </div>
        </form>
        <p id="supplement-status" class="search-result-count" role="status"></p>
        <div id="supplement-results" class="catalog-results"></div>
        <div id="supplement-pages" class="dialog-actions" hidden><button id="supplement-prev" type="button" class="button small">上一页</button><button id="supplement-next" type="button" class="button small">下一页</button></div>
        <div class="dialog-actions"><button type="button" class="button" data-close>关闭</button></div>`);
      const form = $('supplement-form');
      const input = $('supplement-query');
      const source = $('supplement-source');
      const status = $('supplement-status');
      const list = $('supplement-results');
      const pages = $('supplement-pages');
      const previous = $('supplement-prev');
      const next = $('supplement-next');
      let controller;
      let activeQuery = '';
      let activeSource = '';
      let page = 1;
      const prompts = {
        general: '题名、关键词或 DOI',
        medical: '医学主题、题名、PMID 或 DOI',
        doaj: '期刊文章题名、关键词或 DOI',
        books: '书名、作者或 ISBN',
        zlibrary: '书名、作者或 ISBN',
        openlibrary: '书名、作者或 ISBN',
        papers: '论文题名、主题或 DOI',
      };
      source.value = scope;
      const importButton = $('supplement-import');

      function updateScope() {
        $('supplement-label').firstChild.nodeValue = prompts[source.value] || prompts.papers;
        const localBooks = source.value === 'zlibrary';
        $('supplement-extra-options').hidden = !['general', 'medical'].includes(source.value);
        $('supplement-extra-options').lastElementChild.textContent = literatureExtraLabel(source.value);
        $('supplement-extra').checked = false;
        $('supplement-medical-tools').hidden = source.value !== 'medical';
        form.querySelector('[data-domestic-tools]').hidden = source.value !== 'general';
        importButton.textContent = localBooks ? '导入 Z-Library 书目' : '导入我的书目';
        status.textContent = localBooks
          ? (state.library.some(record => record.catalogHint === 'zlibrary') ? '检索已导入的书目。' : '尚未导入书目。点击「导入 Z-Library 书目」添加。')
          : source.value === 'medical' ? '查 PubMed 与 Europe PMC 题录及开放原文。'
          : source.value === 'doaj' ? '检索 DOAJ 同行评审开放获取期刊文章。'
          : source.value === 'general' ? '查万方，可同时查 OpenAlex 或按 DOI 查 Crossref。' : '';
      }

      updateScope();
      if (resume) $('supplement-extra').checked = resume.extra;

      function reset() {
        controller?.abort();
        controller = undefined;
        activeQuery = '';
        list.replaceChildren();
        pages.hidden = true;
        status.textContent = '';
      }

      async function search(target) {
        const request = new AbortController();
        controller?.abort();
        controller = request;
        list.replaceChildren();
        pages.hidden = true;
        status.textContent = '正在检索…';
        try {
          let data;
          if (activeSource === 'zlibrary') {
            const matches = state.library.filter(record => record.catalogHint === 'zlibrary' && searchableRecord(record, activeQuery.toLocaleLowerCase()));
            const end = target * 12;
            data = { records: matches.slice(end - 12, end), total: matches.length, hasMore: end < matches.length };
          } else {
            data = await searchLiterature(activeQuery, activeSource, { page: target, extra: $('supplement-extra').checked, signal: request.signal });
          }
          if (request.signal.aborted || !form.isConnected || !$('dialog').open) return;
          page = target;
          const grouped = ['general', 'medical'].includes(activeSource);
          const result = data.records.length
            ? (grouped ? `第 ${page} 页 · 显示 ${data.records.length} 条题录` : `共 ${data.total} 条 · 第 ${page} 页`)
            : data.hasMore ? '本页没有匹配的记录，可继续查看下一页。'
            : activeSource === 'zlibrary' ? '本地补充书目中没有匹配的记录。' : '没有匹配的记录。';
          const sourceStatus = data.sources?.length ? literatureStatus(data) : '';
          status.textContent = [
            sourceStatus,
            data.sources?.every(item => item.error) ? '' : result,
            data.catalog?.partial ? `本地收录 ${data.catalog.size.toLocaleString('zh-CN')} 条，可到 DOAB 完整目录查漏` : '',
          ].filter(Boolean).join(' · ');
          previous.disabled = page === 1;
          next.disabled = !data.hasMore;
          pages.hidden = page === 1 && !data.hasMore;
          for (const record of data.records) {
            const card = document.createElement('article');
            card.className = 'record';
            const title = document.createElement('h3');
            const meta = document.createElement('p');
            const actions = document.createElement('div');
            title.textContent = record.title;
            meta.className = 'meta';
            const existing = matchingSource(state.library, record);
            meta.textContent = [
              record.kind === 'chapter' ? '章节' : record.kind === 'book' ? '图书' : '',
              record.author || record.editor,
              record.year || (record.firstPublishedYear && `首版 ${record.firstPublishedYear}`),
              record.containerTitle,
              record.source,
              record.edition,
              record.isbn && 'ISBN ' + record.isbn,
              record.pmid && 'PMID ' + record.pmid,
              literatureSourceName(record),
              record.pmid && recordAvailability(existing || record),
            ].filter(Boolean).join(' · ');
            const conflicts = conflictingDoi([...data.records, ...state.library], record);
            actions.className = 'record-actions';
            const saveButton = document.createElement('button');
            saveButton.type = 'button';
            saveButton.className = 'button small';
            saveButton.disabled = Boolean(existing && withWanfangMetadata(withSourceMetadata(existing, record), record) === existing);
            saveButton.textContent = saveButton.disabled ? '已在图书馆' : '加入图书馆';
            saveButton.onclick = async () => {
              const item = { ...record, origin: record.provider === 'doab' ? '本地开放书目' : '在线补充检索' };
              if (window.workbenchChatReferences.saveLibrary(item) === 'failed') {
                status.textContent = '题录保存失败，请检查浏览器存储空间。';
                return;
              }
              saveButton.textContent = '已在图书馆';
              saveButton.disabled = true;
              renderSideSources();
              renderRecords();
              if (current()) renderReferenceFollowups(current());
              const canAutoFetch = (item.hasOpenPdf && item.provider === 'openalex') || (item.medicalXml && item.pmcid);
              if (canAutoFetch && LibraryBackend) {
                status.textContent = '已保存题录，正在后台自动收录开放全文…';
                const savedRec = matchingSource(state.library, item) || item;
                const fetched = await LibraryBackend.fetchOriginal(savedRec);
                if (fetched?.record) {
                  const target = matchingSource(state.library, item);
                  if (target) { target.attachments = fetched.record.attachments; save(); }
                  renderSideSources();
                  if (getPanel?.() === 'library') renderRecords();
                  status.textContent = '题录与开放全文均已持久化收录到图书馆。';
                } else {
                  status.textContent = '已保存题录，可在图书馆查看或补充上传 PDF。';
                }
              } else {
                status.textContent = '已保存题录，可在图书馆查看。';
              }
            };
            if (activeSource !== 'zlibrary') actions.append(saveButton);
            const url = sourceLink(record.url);
            if (url) {
              const link = document.createElement('a');
              link.className = 'button small';
              link.href = url;
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
              link.textContent = record.provider === 'doab' ? '打开图书原文页面' : record.provider === 'openlibrary' ? '查看馆藏与借阅选项' : '打开来源';
              actions.append(link);
            }
            const readButton = document.createElement('button');
            readButton.type = 'button';
            readButton.className = 'button small';
            const currentScope = activeSource;
            const queryAtRender = activeQuery;
            const activeExtra = $('supplement-extra').checked;
            const back = ['zlibrary', 'medical', 'general'].includes(currentScope) ? () => openSupplement(queryAtRender, currentScope, { page: target, extra: activeExtra }) : undefined;
            const action = originalAction(record);
            readButton.textContent = ['general', 'medical'].includes(currentScope) || action.startsWith('读本地') ? action : '收录已有 PDF';
            readButton.onclick = () => (['general', 'medical'].includes(currentScope) || action.startsWith('读本地'))
              ? readRecord(record, back, '返回书目检索')
              : originalDialog(record, back, url, '返回书目检索');
            actions.append(readButton);
            card.append(title, meta);
            if (conflicts.length) card.append(makeDoiConflictNote(record, conflicts));
            if (record.abstract) {
              const details = document.createElement('details');
              const summary = document.createElement('summary');
              const abstract = document.createElement('p');
              summary.textContent = '查看摘要';
              abstract.textContent = record.abstract;
              details.append(summary, abstract);
              card.append(details);
            }
            card.append(actions);
            list.append(card);
          }
        } catch (error) {
          if (!request.signal.aborted && form.isConnected && $('dialog').open) {
            status.textContent = error instanceof SyntaxError ? '请通过工作台启动器打开，再使用补充检索。' : error.message;
            pages.hidden = page === 1;
            next.disabled = true;
          }
        }
      }

      form.onsubmit = event => {
        event.preventDefault();
        activeQuery = input.value.trim();
        if (!activeQuery) { status.textContent = '请输入检索词。'; return; }
        activeSource = source.value;
        page = 1;
        search(1);
      };
      input.oninput = () => { reset(); };
      $('supplement-extra').onchange = reset;
      source.onchange = () => { reset(); updateScope(); input.focus(); };
      previous.onclick = () => search(page - 1);
      next.onclick = () => search(page + 1);
      importButton.onclick = () => {
        reset();
        if (source.value === 'zlibrary') {
          const q = input.value;
          openImportDialog({ target: 'library', bookCatalog: true, onImported: () => openSupplement(q, 'zlibrary') });
        } else {
          openImportDialog({ target: 'library' });
        }
      };
      $('supplement-sinomed-import').onclick = () => {
        reset();
        const q = input.value;
        openImportDialog({ target: 'library', provider: 'sinomed', onImported: () => openSupplement(q, 'medical') });
      };
      bindDomesticImport(form, () => openSupplement(input.value, 'general'));
      $('dialog').addEventListener('close', () => controller?.abort(), { once: true });
      input.focus();
      if ((scope === 'zlibrary' || resume) && query.trim()) {
        activeQuery = query.trim();
        activeSource = scope;
        search(resume?.page || 1);
      }
    }

    function bindSetupLiterature(section, draft) {
      const state = getState();
      section.insertAdjacentHTML('beforeend', `<div class="setup-reference-options">
        <strong>资料与检索</strong><p>勾选题录后会加入新项目。</p>
        <label>检索范围<select id="setup-literature-scope">${literatureScopes}</select></label>
        <label class="check-line"><input type="checkbox" id="setup-literature-extra"><span id="setup-literature-extra-label"></span></label>
        <div class="toolbar-row" id="setup-medical-tools" hidden><button type="button" class="button small" id="setup-sinomed-import">导入已有 SinoMed 题录</button></div>
        ${domesticTools}
        <label>检索词<input id="setup-search-query" placeholder="输入关键词或题名" maxlength="250"></label>
        <label>发表年份<select id="setup-year"><option value="">全部年份</option><option value="5">最近 5 年</option><option value="custom">自定义</option></select></label>
        <div id="setup-year-range" hidden><label>起始年份<input id="setup-year-from" type="number" min="1000" max="9999"></label><label>结束年份<input id="setup-year-to" type="number" min="1000" max="9999"></label></div>
        <button type="button" class="button small" id="setup-search">在线检索</button><p id="setup-search-status" role="status"></p>
        <div id="setup-library-list"></div><div id="setup-online-list"></div></div>`);
      draft.materials ||= [];
      const scope = $('setup-literature-scope');
      const extra = $('setup-literature-extra');
      const query = $('setup-search-query');
      const status = $('setup-search-status');
      scope.value = draft.literatureScope || 'general';
      query.value = draft.literatureQuery || '';
      let controller;
      let libraryShown = [];
      let onlineShown = [];

      function list(id, label, items) {
        const el = $(id);
        if (!el) return;
        el.innerHTML = `<strong>${escape(label)}</strong>` + (items.length ? items.map((record, index) => {
          const fields = [
            record.year || '年份未知',
            record.author || '作者未知',
            literatureSourceName(record),
            record.pmid && `PMID ${record.pmid}`,
            record.pmid && recordAvailability(record),
          ].filter(Boolean);
          if (conflictingDoi([...items, ...state.library], record).length) fields.push('DOI 有差异，引用前核对');
          return `<div class="setup-material-row"><label class="source-choice"><input type="checkbox" data-material-index="${index}" ${matchingSource(draft.materials, record) ? 'checked' : ''}><span>${escape(record.title || '未命名')} <small>${escape(fields.join(' · '))}</small></span></label><button type="button" class="text-button" data-material-read="${index}">${originalAction(record)}</button></div>`;
        }).join('') : '<p class="muted">暂无题录</p>');
        el.querySelectorAll('[data-material-read]').forEach(button => {
          button.onclick = () => {
            const record = items[Number(button.dataset.materialRead)];
            readRecord(record, () => {
              if (!button.isConnected) return;
              $('setup-screen').hidden = false;
              $('manuscript-content').hidden = true;
              button.textContent = originalAction(record);
              button.focus({ preventScroll: true });
            });
          };
        });
        el.querySelectorAll('[data-material-index]').forEach(input => {
          input.onchange = () => {
            const record = items[Number(input.dataset.materialIndex)];
            const selected = matchingSource(draft.materials, record);
            if (input.checked && !selected) draft.materials.push(record);
            if (!input.checked && selected) draft.materials = draft.materials.filter(item => item !== selected);
            for (const checkbox of section.querySelectorAll('input[data-material-index]')) {
              const visible = (checkbox.closest('#setup-library-list') ? libraryShown : onlineShown)[Number(checkbox.dataset.materialIndex)];
              checkbox.checked = Boolean(visible && matchingSource(draft.materials, visible));
            }
          };
        });
      }

      function showLibrary() {
        const selected = state.library.filter(record => matchingSource(draft.materials, record));
        libraryShown = [...selected, ...state.library.filter(record => !selected.includes(record))].slice(0, 30);
        list('setup-library-list', '图书馆资料', libraryShown);
      }

      function showOnline(records = []) {
        const selected = draft.materials.filter(record => !matchingSource(libraryShown, record));
        onlineShown = [...selected, ...records.filter(record => !matchingSource(selected, record))];
        list('setup-online-list', '在线检索结果及已选题录', onlineShown);
      }

      function reset() {
        controller?.abort();
        showLibrary();
        showOnline();
        status.textContent = scope.value === 'medical' ? '查 PubMed 与 Europe PMC 题录及开放原文。' : '查万方，可同时查外文论文。';
      }

      function updateScope() {
        draft.literatureScope = scope.value;
        extra.checked = false;
        $('setup-literature-extra-label').textContent = literatureExtraLabel(scope.value);
        $('setup-medical-tools').hidden = scope.value !== 'medical';
        section.querySelector('[data-domestic-tools]').hidden = scope.value !== 'general';
        query.placeholder = scope.value === 'medical' ? '输入医学主题、题名、PMID 或 DOI' : '输入关键词、题名或 DOI';
        reset();
      }

      updateScope();
      scope.onchange = updateScope;
      extra.onchange = reset;
      query.oninput = () => { draft.literatureQuery = query.value; reset(); };
      $('setup-year').onchange = () => { $('setup-year-range').hidden = $('setup-year').value !== 'custom'; reset(); };
      $('setup-year-from').oninput = $('setup-year-to').oninput = reset;
      $('setup-sinomed-import').onclick = () => openImportDialog({ target: 'library', provider: 'sinomed', onImported: showLibrary });
      bindDomesticImport(section, showLibrary);

      const search = async () => {
        const q = query.value.trim() || draft.prompt;
        if (!q) { status.textContent = '请输入检索词。'; return; }
        const mode = $('setup-year').value;
        let yearFrom = '';
        let yearTo = '';
        if (mode === '5') {
          yearTo = String(new Date().getFullYear());
          yearFrom = String(Number(yearTo) - 4);
        }
        if (mode === 'custom') {
          yearFrom = $('setup-year-from').value.trim();
          yearTo = $('setup-year-to').value.trim();
          if (!/^[1-9]\d{3}$/.test(yearFrom) || !/^[1-9]\d{3}$/.test(yearTo) || yearFrom > yearTo) {
            status.textContent = '请输入有效的起止年份。';
            return;
          }
        }
        controller?.abort();
        const request = new AbortController();
        controller = request;
        status.textContent = '正在检索…';
        try {
          const data = await searchLiterature(q, scope.value, { yearFrom, yearTo, extra: extra.checked, signal: request.signal });
          if (request.signal.aborted || !section.isConnected) return;
          showOnline(data.records);
          status.textContent = [literatureStatus(data), data.sources.every(item => item.error) ? '' : `本次返回 ${data.records.length} 条题录`].filter(Boolean).join(' · ');
        } catch (error) {
          if (!request.signal.aborted && section.isConnected) status.textContent = error.message || '检索失败，请重试。';
        }
      };

      $('setup-search').onclick = search;
      query.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); search(); } };
    }

    function openConnectionSettings(initial = 'backup') {
      const state = getState();
      const sectionId = typeof initial === 'string' && initial ? initial : 'backup';
      const templates = templatesOf(state.profile.role).filter(template => template.headings?.length);
      const closeAnd = action => () => { $('dialog').close(); action(); };
      window.workbenchSettings.open({
        escape,
        formatTime,
        fileSize,
        dialog,
        project: current,
        summary() {
          const curState = getState();
          const refs = [...new Map(backupRefs(curState).map(attachment => [attachment.id, attachment])).values()];
          let textBytes = 0;
          try {
            textBytes = new Blob([
              localStorage.getItem(storageKey) || '',
              localStorage.getItem(chatHistoryKey) || '',
              localStorage.getItem(reviewHistoryKey) || '',
            ]).size;
          } catch (_) {}
          const lastSavedAt = getLastSavedAt();
          return {
            projects: curState.projects.length,
            library: curState.library.length,
            attachments: refs.length,
            textBytes,
            attachmentBytes: refs.reduce((total, item) => total + (Number(item.size) || 0), 0),
            missingAttachments: refs.some(item => typeof item.size !== 'number'),
            versions: Object.values(curState.snapshots).reduce((total, list) => total + (Array.isArray(list) ? list.length : 0), 0),
            trash: curState.trash.length,
            location: location.protocol === 'file:' ? '直接打开的 HTML 文件' : location.origin,
            saveStatus: getSaveFailed() ? '保存失败' : lastSavedAt ? '已保存 · ' + formatTime(lastSavedAt) : 'IndexedDB + 本机存储',
          };
        },
        backup: openBackupDialog,
        history: openHistory,
        trash: openTrash,
        zotero: openZoteroDialog,
        library: closeAnd(() => openRealLibrary('libraryAll', false)),
        search: closeAnd(openRealSearch),
        chat: closeAnd(openChat),
        guide: openLiteratureGuide,
        format: () => $('rename-project').click(),
        replayTour: closeAnd(() => window.ZhixuGuidedTour?.start()),
        preferences: () => getState().preferences || {},
        setPreferences(value) {
          const curState = getState();
          const previous = curState.preferences;
          curState.preferences = value;
          if (!save()) { curState.preferences = previous; return false; }
          window.workbenchSettings.applyPreferences(value);
          return true;
        },
        terms: scope => {
          const curState = getState();
          const items = scope === 'global' ? curState.terms : current()?.terms;
          return Array.isArray(items) ? items : [];
        },
        setTerms(scope, items) {
          const curState = getState();
          const owner = scope === 'global' ? curState : current();
          if (!owner) return false;
          const previous = owner.terms;
          owner.terms = items;
          if (save()) return true;
          owner.terms = previous;
          return false;
        },
        documentText: () => $('setup-screen').hidden ? $('editor').textContent : (current()?.html ? new DOMParser().parseFromString(current().html, 'text/html').body.textContent : ''),
        templates: () => templates,
        useTemplate(index) {
          const template = templates[index];
          const status = $('settings-template-status');
          if (!template) return;
          const error = openManuscriptTemplate(template.id);
          if (error) status.textContent = error;
        },
      }, sectionId);
    }

    function bookSourceNote(record) {
      if (record.provider === 'doaj') return 'DOAJ 同行评审开放获取期刊。';
      if (record.bookLookup && !(record.attachments || []).some(a => /\.pdf$/i.test(a.name || '') || a.type === 'application/pdf')) return '仅书目，全文需手动上传 PDF。';
      return '';
    }

    function openBookSearch() {
      const state = getState();
      dialog(`<h2>图书馆在线检索</h2><form id="book-lookup-form"><p><label>检索来源 <select id="book-lookup-source"><option value="wanfang">万方期刊</option><option value="modern">现代书籍</option><option value="doaj">DOAJ 开放期刊</option></select></label></p><p><label>检索词 <input type="search" id="book-lookup-query" maxlength="160" autocomplete="off"></label></p><label class="check-line" id="book-title-choice" hidden><input type="checkbox" id="book-lookup-title">仅书名</label><p><button class="button primary" type="submit">检索</button></p><p id="book-lookup-status" class="search-note" role="status"></p><div id="book-lookup-results" class="catalog-results"></div><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button><button type="button" class="button primary" id="book-lookup-add" disabled>将勾选项加入图书馆</button></div></form>`);
      const form = $('book-lookup-form');
      const source = $('book-lookup-source');
      const query = $('book-lookup-query');
      const title = $('book-lookup-title');
      const results = $('book-lookup-results');
      const status = $('book-lookup-status');
      const add = $('book-lookup-add');
      let rows = [];
      let controller;
      let importing = false;
      const alive = () => $('dialog').open && form.isConnected;
      const reset = () => {
        controller?.abort();
        rows = [];
        results.replaceChildren();
        add.disabled = true;
        $('book-title-choice').hidden = source.value !== 'modern';
        status.textContent = source.value === 'modern'
          ? 'Google Books 优先，失败或无命中时使用 Crossref。'
          : source.value === 'doaj' ? '检索 DOAJ 同行评审开放获取期刊文章。' : '打开现有万方检索，保留原有检索与入馆方式。';
      };
      source.onchange = query.oninput = title.onchange = reset;
      reset();
      form.onsubmit = async event => {
        event.preventDefault();
        if (importing) return;
        const q = query.value.trim();
        const mode = source.value;
        if (mode === 'wanfang') {
          $('dialog').close();
          openRealSearch();
          $('find-query').value = q;
          $('find-query').dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }
        reset();
        if (!q) { status.textContent = '请输入检索词。'; return; }
        const request = controller = new AbortController();
        status.textContent = '正在检索…';
        try {
          const endpoint = mode === 'doaj'
            ? '/api/literature/search?' + new URLSearchParams({ q, source: 'doaj', page: '1' })
            : '/api/books/' + mode + '?' + new URLSearchParams({ q, titleOnly: title.checked ? '1' : '0' });
          const response = await fetch(endpoint, { signal: request.signal });
          const data = await response.json().catch(() => null);
          if (!response.ok || !data?.ok) throw Error(data?.error?.message || data?.message || '检索服务不可用，请检查工作台服务是否已重启。');
          if (request.signal.aborted || !alive()) return;
          const label = mode === 'doaj' ? 'DOAJ 开放期刊' : data.provider === 'crossref' ? 'Crossref（备用来源）' : 'Google Books';
          status.textContent = data.records.length ? `${label} · ${data.records.length} 条` : `${label} · 无匹配结果`;
          rows = data.records.map(record => {
            const item = mode === 'doaj' ? { ...record, origin: 'DOAJ 开放期刊检索' } : { ...record, bookLookup: true, origin: '现代书籍检索' };
            const card = document.createElement('article');
            const choice = document.createElement('label');
            const check = document.createElement('input');
            const meta = document.createElement('p');
            card.className = 'record';
            check.type = 'checkbox';
            check.onchange = () => { add.disabled = !rows.some(row => row.check.checked); };
            choice.append(check, ' ' + item.title);
            meta.className = 'meta';
            meta.textContent = [item.author, item.source || item.publisher, item.year, item.doi && 'DOI ' + item.doi, item.isbn && 'ISBN ' + item.isbn].filter(Boolean).join(' · ');
            const note = document.createElement('p');
            note.className = 'search-note';
            note.textContent = bookSourceNote(item);
            card.append(choice, meta, note);
            results.append(card);
            return { item, check, note, card };
          });
        } catch (e) {
          if (!request.signal.aborted && alive()) status.textContent = e.message || '检索失败，请稍后重试。';
        }
      };
      add.onclick = async () => {
        if (importing) return;
        const selected = rows.filter(row => row.check.checked);
        const controls = [...form.querySelectorAll('button,input,select')];
        const before = controls.map(control => control.disabled);
        importing = true;
        controls.forEach(control => { control.disabled = true; });
        const preventCancel = e => e.preventDefault();
        $('dialog').addEventListener('cancel', preventCancel);
        let saved = 0;
        let failed = 0;
        try {
          for (const [i, row] of selected.entries()) {
            const { item, note, check, card } = row;
            if (!alive()) break;
            status.textContent = `正在入馆 ${i + 1} / ${selected.length}…`;
            try {
              const refs = window.workbenchChatReferences;
              if (refs.saveLibrary(item) === 'failed') throw Error('题录保存失败，请检查浏览器存储。');
              card.querySelector('button')?.remove();
              saved++;
              check.checked = false;
              note.textContent = '题录已入馆。' + bookSourceNote(refs.findLibrary(item) || item);
            } catch (e) {
              failed++;
              note.textContent = e.message || '入馆失败。';
            }
          }
        } finally {
          importing = false;
          $('dialog').removeEventListener('cancel', preventCancel);
          controls.forEach((control, i) => { control.disabled = before[i]; });
          add.disabled = !rows.some(row => row.check.checked);
          status.textContent = `已入馆 ${saved} 条${failed ? `；${failed} 条保存失败` : ''}。`;
          if (getPanel?.() === 'library') renderRecords();
        }
      };
    }

    function openImportDialog(opts = {}) {
      const state = getState();
      const toLibrary = opts.target === 'library';
      const bookCatalog = toLibrary && opts.bookCatalog;
      const importProvider = toLibrary && Object.hasOwn(providerNames, opts.provider) ? opts.provider : '';
      const sourceImport = Boolean(importProvider);
      const heading = sourceImport ? `导入 ${providerNames[importProvider]} 题录` : bookCatalog ? '导入 Z-Library 补充书目' : toLibrary ? '导入题录 / 收录我的文献' : '导入题录文件';
      const description = bookCatalog
        ? '上传或粘贴 BibTeX、RIS 或 CSV 格式的书目。核对版次后确认导入，再从检索结果挂接 PDF。'
        : sourceImport
          ? (importProvider === 'sinomed' ? '在 SinoMed 查询后选择「结果输出 → EndNote」。' : '请先在来源网站导出题录。') + '可导入 EndNote、RIS、BibTeX 或 CSV 题录。'
          : '每次选择一份 BibTeX(.bib)、RIS(.ris)、CSV(.csv)、PDF(.pdf) 文件，或粘贴文献信息。' + (toLibrary ? '解析出的题录进入「我的文献」，也可把原始文件一并存进本地文件库。' : '') + '解析后请核对，自动提取不替代原文。';
      const category = toLibrary ? '<label>归入分类<select id="import-category"><option value="uncategorized">未分类</option>' + state.categories.filter(c => c.id !== 'uncategorized').map(c => `<option value="${escape(c.id)}">${escape(c.name)}</option>`).join('') + '</select></label>' : '';
      const keepFile = toLibrary && !bookCatalog && !sourceImport ? '<label class="check-line"><input type="checkbox" id="import-keep-file"> 同时把所选文件原样存成一条「文件资料」</label><label>资料性质<select id="import-material">' + materialOptions('dataset') + '</select></label>' : '';
      dialog(`<h2>${heading}</h2><p class="muted">${description}</p><div class="form-stack">
        <label>选择文件<input type="file" id="import-file" accept="${sourceImport ? '.enw,.txt,.bib,.ris,.csv' : bookCatalog ? '.bib,.ris,.csv' : '.bib,.ris,.csv,.txt,.pdf,.md'}"></label>
        <label>或粘贴内容<textarea id="import-text" rows="4" placeholder="${bookCatalog ? '书名,作者,出版社,年份,ISBN,版次' : '@article{...} 或直接粘贴题名、作者、年份、DOI 等任意文本'}"></textarea></label>
        ${category}${keepFile}<div id="import-status" class="form-error" role="status"></div><div id="import-result" class="import-preview"></div></div>
        <div class="dialog-actions"><button class="button" data-close>取消</button><button class="button" id="import-preview-btn">解析预览</button><button class="button primary" id="import-confirm" disabled>确认导入</button></div>`);
      const importInput = $('import-file');
      if (bookCatalog) $('dialog-content').querySelector('[data-close]').onclick = opts.onImported;
      let parsed = [];
      let previewGeneration = 0;
      const clearImportPreview = () => {
        previewGeneration++;
        parsed = [];
        $('import-confirm').disabled = true;
        $('import-result').innerHTML = '';
        $('import-status').textContent = '内容已更改，请重新解析预览。';
      };
      $('import-file').onchange = clearImportPreview;
      $('import-text').oninput = clearImportPreview;
      if (keepFile) $('import-keep-file').onchange = clearImportPreview;
      $('import-preview-btn').onclick = async () => {
        const generation = ++previewGeneration;
        parsed = [];
        $('import-confirm').disabled = true;
        $('import-result').innerHTML = '';
        const file = $('import-file').files[0];
        let text = $('import-text').value.trim();
        let fromPdf = false;
        if (file) {
          try {
            if (bookCatalog && !/\.(bib|ris|csv)$/i.test(file.name)) {
              $('import-status').textContent = '请选择 BibTeX、RIS 或 CSV 书目文件。';
              return;
            }
            if (sourceImport) {
              const bytes = await file.arrayBuffer();
              const marker = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2));
              const encoding = marker[0] === 255 && marker[1] === 254 ? 'utf-16le' : marker[0] === 254 && marker[1] === 255 ? 'utf-16be' : 'utf-8';
              try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
              catch { text = new TextDecoder('gb18030').decode(bytes); }
            } else if (/\.pdf$/i.test(file.name)) {
              const imp = window.ZHIXU_IMPORT || {};
              const { text: t, rawDoi } = await imp.extractPdfText(await file.arrayBuffer());
              if (generation !== previewGeneration) return;
              if (!t || t.replace(/\s/g, '').length < 20) {
                const keep = toLibrary && $('import-keep-file').checked;
                $('import-status').textContent = keep ? '未识别出题录，可先保存原始文件，稍后补充题录。' : '未识别出题录。可勾选保存原始文件，或手动录入题录。';
                $('import-confirm').disabled = !keep;
                return;
              }
              text = t + (rawDoi && !t.includes(rawDoi) ? '\nDOI: ' + rawDoi : '');
              fromPdf = true;
            } else {
              text = await file.text();
            }
            if (generation !== previewGeneration || !importInput.isConnected) return;
          } catch (e) {
            if (importInput.isConnected) $('import-status').textContent = '读取文件失败：' + e.message;
            return;
          }
        }
        if (!text) { $('import-status').textContent = '请选择文件或粘贴内容'; return; }
        try {
          const imp = window.ZHIXU_IMPORT || {};
          parsed = sourceImport ? imp.parseProviderExport(text, importProvider) : bookCatalog ? imp.parseBookCatalog(text) : imp.parseRecords(text);
          if (!bookCatalog && !sourceImport && !parsed.length && imp.parseFreeText) { parsed = imp.parseFreeText(text) || []; }
        } catch (e) {
          $('import-status').textContent = '解析失败：' + e.message;
          return;
        }
        if (!parsed.length) {
          const keep = keepFile && file && $('import-keep-file').checked;
          $('import-status').textContent = bookCatalog ? '未找到图书或章节。CSV 需要「书名」或 title 列。' : keep ? '未识别出题录，可先保存原始文件，稍后补充题录。' : '未能提取出题录，请核对文件或粘贴含题名的文献信息。';
          $('import-confirm').disabled = !keep;
          return;
        }
        if (fromPdf) parsed.forEach(r => { r.availability = 'citation'; r.origin = 'PDF文本提取（需核对）'; });
        if (toLibrary) parsed.forEach(r => { r.sourceType = sourceImport ? 'catalog' : 'personal'; r.origin = sourceImport ? providerNames[importProvider] + ' 文件导入' : '个人提供 · ' + (r.origin || '文件导入'); r.addedAt = Date.now(); });
        const targetRecords = toLibrary ? state.library : (current().records || []);
        const existingRecord = r => toLibrary ? matchingSource(targetRecords, r) : null;
        const duplicate = r => {
          const existing = existingRecord(r);
          if (bookCatalog) return existing?.catalogHint === 'zlibrary';
          if (sourceImport) return existing && withSourceMetadata(existing, r) === existing;
          return toLibrary ? existing : isDuplicate(targetRecords, r);
        };
        const dupCount = parsed.filter(duplicate).length;
        $('import-status').textContent = `解析出 ${parsed.length} 条，其中 ${dupCount} 条与${toLibrary ? '文献库' : '项目现有题录'}重复（将跳过）`;
        $('import-result').innerHTML = parsed.map((r, i) => {
          const exists = duplicate(r);
          const details = (bookCatalog || sourceImport) && existingRecord(r) ? ['复用馆藏', r.source, r.edition, r.isbn] : [r.source, r.edition, r.isbn];
          return `<label><input type="checkbox" data-import-idx="${i}" ${exists ? 'disabled' : 'checked'}><span>${escape(r.title)}<small>${escape(r.author || r.editor || '作者待补充')} · ${escape(r.year || '年份待补充')} · ${exists ? '重复，将跳过' : escape(details.filter(Boolean).join(' · '))}</small></span></label>`;
        }).join('');
        $('import-confirm').disabled = false;
      };
      $('import-confirm').onclick = async () => {
        const chosen = [...$('dialog-content').querySelectorAll('[data-import-idx]:checked')].map(x => parsed[+x.dataset.importIdx]);
        if (toLibrary) {
          const cat = $('import-category')?.value || 'uncategorized';
          if (sourceImport) {
            const before = state.library;
            state.library = [...before];
            let added = 0;
            let reused = 0;
            for (const record of chosen) {
              const existing = matchingSource(state.library, record);
              if (existing) {
                const updated = withSourceMetadata(existing, record);
                if (updated !== existing) { state.library[state.library.indexOf(existing)] = updated; reused++; }
              } else {
                state.library.unshift(normalizeLibraryRecord({ ...record, categories: [cat] }));
                added++;
              }
            }
            if (!save()) { state.library = before; $('import-status').textContent = '保存题录失败，请检查浏览器存储空间。'; return; }
            $('dialog').close();
            renderRecords();
            renderSideSources();
            opts.onImported?.();
            toast(`已导入 ${added} 条 ${providerNames[importProvider]} 题录，复用馆藏 ${reused} 条`);
            return;
          }
          if (bookCatalog) {
            const before = state.library;
            state.library = [...before];
            let added = 0;
            let reused = 0;
            for (const record of chosen) {
              const existing = matchingSource(state.library, record);
              if (existing?.catalogHint === 'zlibrary') continue;
              if (existing) {
                state.library[state.library.indexOf(existing)] = { ...existing, catalogHint: 'zlibrary' };
                reused++;
              } else {
                state.library.unshift(normalizeLibraryRecord({ ...record, origin: '个人提供', categories: [cat] }));
                added++;
              }
            }
            if (!save()) { state.library = before; $('import-status').textContent = '书目保存失败，请检查浏览器存储空间后重试。'; return; }
            renderRecords();
            renderSideSources();
            renderPersonalDocs();
            opts.onImported();
            $('supplement-status').textContent = `已导入 ${added} 条书目，复用馆藏 ${reused} 条。`;
            return;
          }
          let added = 0;
          chosen.forEach(r => { if (!matchingSource(state.library, r)) { state.library.unshift(normalizeLibraryRecord({ ...r, categories: [cat], origin: '个人提供', sourceType: 'personal' })); added++; } });
          let files = 0;
          if ($('import-keep-file')?.checked) {
            const input = $('import-file');
            const picked = [...(input?.files || [])];
            if (picked.length) {
              const name = picked[0].name.replace(/\.[^.]+$/, '') || '收录的文件资料';
              const rec = { id: uid(), title: name, type: 'Z', material: $('import-material')?.value || 'other', author: '', year: '', source: '', abstract: `由 ${picked.length} 个原始文件组成的资料条目`, note: '', origin: '个人提供', sourceType: 'personal', categories: [cat], attachments: [], addedAt: Date.now(), savedAt: Date.now(), availability: 'citation', availabilityConfirmed: true };
              if (!isDuplicate(state.library, rec)) {
                try { files = await collectFiles(input, rec); }
                catch (err) { save(); $('import-status').textContent = '原始文件保存失败：' + err.message + '。已成功导入的题录已保留。'; return; }
                state.library.unshift(rec);
                added++;
              }
            }
          }
          save();
          $('dialog').close();
          setView?.(files ? 'myLibrary' : 'libraryAll');
          renderRecords();
          renderSideSources();
          renderPersonalDocs();
          toast(`已导入 ${added} 条到图书馆` + (files ? `，含 ${files} 个原始文件` : ''));
          return;
        }
        const p = current();
        let added = 0;
        chosen.forEach(r => { if (!isDuplicate(p.records, r)) { p.records.push(r); added++; } });
        save();
        $('dialog').close();
        renderRecords();
        renderSideSources();
        showPanel?.(getPanel?.());
        updateDocument?.();
        toast(`已导入 ${added} 条题录`);
      };
    }

    return {
      providerNames,
      literatureScopes,
      literatureSourceName,
      searchLiterature,
      openZoteroDialog,
      openLiteratureGuide,
      openSupplement,
      bindSetupLiterature,
      openConnectionSettings,
      bookSourceNote,
      openBookSearch,
      openImportDialog,
    };
  }

  window.ZhixuModules.createIntegrationsDialogs = createIntegrationsDialogs;
})();
