/* 本地/万方在线检索、全文获取、题录详情与编辑、查重合并模块。
 * 通过 window.ZhixuModules.createCatalogSearch(deps) 注入依赖。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createCatalogSearch(deps) {
    const {
      $,
      uid,
      escape,
      normalizeTitle,
      storageKey,
      getState,
      current,
      save,
      toast,
      dialog,
      samples,
      refTypes,
      FileStore,
      isRemoteOrigin,
      originLabel,
      recordAvailability,
      availClass,
      originalAction,
      isPdfAttachment,
      matchingSource,
      normalizeLibraryRecord,
      sourceLink,
      reference,
      updateDocument,
      renderRecords,
      renderSideSources,
      getPanel,
      showPanel,
      getView,
      saveToLibrary,
      addToLibrary,
      readRecord,
      openAttachment,
      showReadingPdf,
      originalDialog,
      openImportDialog,
      openLibrary,
      openCitation,
    } = deps;

    const WF = { mode: 'demo', configured: false, remote: [], total: 0, start: 0, pageSize: 10, hasMore: false, loading: false, timer: null, controller: null, error: null };
    const pendingOriginals = new Map();
    const activeFileActions = new Set();
    const unsavedOriginals = new Map();
    const temporaryOriginalLinks = new Map();

    function yearOptions(live) {
      if (live) {
        const now = new Date().getFullYear();
        return Array.from({ length: now - 1989 }, (_, i) => String(now - i)).map(y => `<option value="${y}">${y}</option>`).join('');
      }
      return [...new Set(samples.map(r => r.year).filter(Boolean))].sort().reverse().map(y => `<option value="${escape(y)}">${escape(y)}</option>`).join('');
    }

    function initCatalogFilters(live) {
      const types = Object.entries(refTypes).map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
      ['find-type', 'catalog-type'].forEach(id => {
        const el = $(id);
        if (el && !el.dataset.ready) { el.insertAdjacentHTML('beforeend', types); el.dataset.ready = '1'; }
      });
      const yearMode = live ? 'live' : 'demo';
      ['find-year', 'catalog-year'].forEach(id => {
        const el = $(id);
        if (!el || el.dataset.yearMode === yearMode) return;
        el.innerHTML = '<option value="">全部年份</option>' + yearOptions(live);
        el.dataset.yearMode = yearMode;
      });
    }

    function catalogPool(query) {
      return WF.mode === 'live' && String(query || '').trim() ? WF.remote : samples;
    }

    function findCatalogItem(id) {
      return samples.find(x => x.id === id) || WF.remote.find(x => x.id === id) || null;
    }

    function filterSamples(q, type, year) {
      const kw = String(q || '').trim().toLowerCase();
      const pool = catalogPool(q);
      if (WF.mode === 'live' && kw) return pool;
      return pool.filter(r => {
        if (type && r.type !== type) return false;
        if (year && r.year !== year) return false;
        if (!kw) return true;
        return [r.title, r.author, r.source, r.abstract, (r.keywords || []).join(' ')].join(' ').toLowerCase().includes(kw);
      });
    }

    function catalogItemHtml(r, scope) {
      const state = getState();
      const saved = matchingSource(state.library, r);
      if (saved?.attachments?.length) r = { ...r, attachments: saved.attachments };
      const fulltextBtn = r.hasFulltext && r.docId ? `<button class="button small" data-sample-fulltext="${scope}:${escape(r.id)}">导出原文</button>` : '';
      return `<article class="catalog-item"><h3>${escape(r.title)}</h3><p class="meta">${escape(r.author || '作者待补充')} · ${escape(r.year || '年份待补充')} · ${escape(r.source || '来源待补充')}</p><div class="record-status"><span class="badge">${escape(refTypes[r.type] || '期刊[J]')}</span><span class="badge ${recordAvailability(r) === '全文状态待确认' ? 'citation-only' : availClass(r.availability)}">${recordAvailability(r)}</span></div>${r.abstract ? `<p class="abstract">${escape(r.abstract.slice(0, 110))}${r.abstract.length > 110 ? '…' : ''}</p>` : ''}<div class="record-actions"><button class="button small" data-sample-read="${scope}:${escape(r.id)}">${originalAction(r)}</button><button class="button small" data-sample-detail="${scope}:${r.id}">详情</button><button class="button small primary" data-sample-save="${scope}:${r.id}">存入项目</button><button class="button small" data-sample-library="${scope}:${r.id}">加入图书馆</button>${fulltextBtn}</div></article>`;
    }

    function bindCatalogItems(container, rerender) {
      container.querySelectorAll('[data-sample-read]').forEach(button => button.onclick = () => {
        const record = findCatalogItem(button.dataset.sampleRead.split(':')[1]);
        if (record) readRecord(record);
      });
      container.querySelectorAll('[data-sample-detail]').forEach(b => b.onclick = () => showSampleDetail(b.dataset.sampleDetail.split(':')[1], rerender));
      container.querySelectorAll('[data-sample-save]').forEach(b => b.onclick = () => saveSample(b.dataset.sampleSave.split(':')[1], rerender));
      container.querySelectorAll('[data-sample-library]').forEach(b => b.onclick = () => saveToLibrary(b.dataset.sampleLibrary.split(':')[1], rerender));
      container.querySelectorAll('[data-sample-fulltext]').forEach(b => b.onclick = () => {
        const item = findCatalogItem(b.dataset.sampleFulltext.split(':')[1]);
        if (item) openFulltext(item.docId, item.title, 'download', undefined, undefined, item);
      });
    }

    function exportOriginal(blob, name) {
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    async function acquireOriginal(record, signal) {
      const state = getState();
      const docId = record.docId;
      const saved = matchingSource(state.library, record);
      let shared;
      try {
        const latest = JSON.parse(localStorage.getItem(storageKey));
        shared = latest?.library?.find(item => item.docId === docId);
      } catch {}
      const attachments = [...(shared?.attachments || []), ...(saved?.attachments || []), ...(record.attachments || [])];
      for (const attachment of attachments.filter(a => isPdfAttachment(a) || a.originalFormat === 'html')) {
        const file = await FileStore.get(attachment.id);
        if (file?.blob) {
          if (shared && shared.attachments?.some(item => item.id === attachment.id)) {
            if (!saved) state.library.unshift(normalizeLibraryRecord(shared));
            else if (!saved.attachments.some(item => item.id === attachment.id)) saved.attachments.push(attachment);
          }
          return { blob: file.blob, attachment, record: saved || shared || record };
        }
      }
      if (temporaryOriginalLinks.has(docId)) return { url: temporaryOriginalLinks.get(docId) };
      let blob = unsavedOriginals.get(docId);
      if (!blob) {
        signal?.throwIfAborted();
        const query = '?docId=' + encodeURIComponent(docId);
        const statusResponse = await fetch('/api/wf/fulltext/status' + query);
        const status = await statusResponse.json();
        if (!statusResponse.ok || !status.ok || !status.available) throw Error(status.error?.message || '暂时无法取得万方全文。');
        signal?.throwIfAborted();
        const price = status.priceYuan != null && Number.isFinite(Number(status.priceYuan)) ? '参考费用 ¥' + Number(status.priceYuan).toFixed(2) : '费用以平台实际计费为准';
        if (!confirm('获取《' + record.title + '》全文并保存到本机图书馆（' + price + '），是否继续？')) return;
        const response = await fetch('/api/wf/fulltext' + query);
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw Error(data.error?.message || '全文下载未完成。');
        }
        if ((response.headers.get('content-type') || '').includes('application/json')) {
          const data = await response.json();
          const url = sourceLink(data.url || data.downloadUrl || data.uri || data.resource_link?.uri);
          if (!url) throw Error('服务没有返回可打开的原文链接。');
          temporaryOriginalLinks.set(docId, url);
          return { url };
        }
        blob = await response.blob();
        if (blob.type.split(';')[0] !== 'text/html' && await blob.slice(0, 5).text() !== '%PDF-') throw Error('服务返回了无法识别的文件格式。');
        unsavedOriginals.set(docId, blob);
      }
      const stored = await window.workbenchChatReferences.saveOriginal(record, blob, blob.type.split(';')[0] === 'text/html' ? 'html' : 'pdf');
      unsavedOriginals.delete(docId);
      return { ...stored, blob };
    }

    async function openFulltext(docId, title, action = 'download', signal, onBack, source) {
      const state = getState();
      if (!docId) { toast('该题录没有可用的全文标识'); return; }
      const record = { ...(source || [...state.library, ...WF.remote].find(item => item.docId === docId)), docId, title, provider: 'wanfang', hasFulltext: true };
      const actionKey = docId + '|' + action;
      if (action !== 'chat-reader' && activeFileActions.has(actionKey)) return;
      if (action !== 'chat-reader') activeFileActions.add(actionKey);
      let task = pendingOriginals.get(docId);
      if (!task) {
        const acquire = () => acquireOriginal(record, signal);
        const job = navigator.locks ? navigator.locks.request('zhixu-wanfang:' + docId, acquire) : acquire();
        task = job.finally(() => pendingOriginals.delete(docId));
        pendingOriginals.set(docId, task);
      }
      try {
        const result = await task;
        if (signal?.aborted || !result) return;
        if (action === 'chat-reader') return result;
        if (result.url) { originalDialog(record, onBack, result.url); return; }
        if (action === 'read' && result.attachment.originalFormat === 'html') await openAttachment(result.attachment.id, false, onBack);
        else if (action === 'read') showReadingPdf(result.blob, title, result.attachment.name, { id: result.attachment.id }, undefined, onBack);
        else exportOriginal(result.blob, result.attachment.name);
        toast('原文已收录到本机图书馆');
      } catch (error) {
        if (action === 'chat-reader') throw error;
        const retained = unsavedOriginals.get(docId);
        dialog(`<h2>${retained ? '原文已取得，尚未保存' : '暂时无法获取原文'}</h2><p>${escape(error.message)}</p><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button>${retained ? '<button type="button" class="button" id="original-export">另存原文件</button>' : ''}<button type="button" class="button primary" id="fulltext-retry">${retained ? '重试本地保存' : '重试'}</button></div>`);
        if (retained) $('original-export').onclick = () => exportOriginal(retained, title + (retained.type.startsWith('text/html') ? '.html' : '.pdf'));
        else {
          const attach = document.createElement('button');
          attach.type = 'button'; attach.className = 'button'; attach.textContent = '添加已有 PDF';
          attach.onclick = () => originalDialog(record, onBack, sourceLink(record.url));
          $('fulltext-retry').before(attach);
        }
        $('fulltext-retry').onclick = () => {
          $('dialog').close();
          openFulltext(docId, title, action, signal, onBack, record);
        };
      } finally {
        activeFileActions.delete(actionKey);
      }
    }

    async function detectWanfang() {
      let d = {};
      try { const r = await fetch('/api/wf/status', { cache: 'no-store' }); d = await r.json(); } catch (_) {}
      WF.configured = Boolean(d.ok && d.configured);
      WF.mode = WF.configured ? 'live' : 'demo';
      initCatalogFilters(WF.mode === 'live');
      const note = WF.mode === 'live'
        ? '在线检索已配置，输入关键词以验证连接 · 引用前请核对原文'
        : '在线检索暂不可用，当前使用内置示例题录 · 结果同样可加入图书馆，也可「＋ 我的文献」收录自己的资料';
      ['find-source-note', 'catalog-source-note'].forEach(id => { const el = $(id); if (el) el.textContent = note; });
      if (WF.mode === 'live') { renderFind(); if (getView() === 'catalog') renderCatalogInto('record-list'); }
    }

    function resetRemote() {
      WF.remote = []; WF.total = 0; WF.start = 0; WF.hasMore = false; WF.loading = false; WF.error = null;
    }

    function classifySearchError(e, resp) {
      if (e && e.name === 'AbortError') return null;
      if (resp && (resp.status === 401 || resp.status === 403)) return { kind: 'auth', text: '检索服务授权未通过，请检查订阅或联系管理员。' };
      if (resp && resp.status === 452) return { kind: 'balance', text: '检索服务账户余额不足，请检查订阅用量。' };
      if (resp && resp.status === 429) return { kind: 'rate', text: '检索过于频繁，请稍后再试。' };
      if (resp && resp.status === 504) return { kind: 'timeout', text: '检索超时，请检查网络后重试。' };
      if (resp && resp.status >= 500) return { kind: 'server', text: '检索服务暂时不可用，请稍后重试。' };
      if (e && /timeout|超时|aborted/i.test(e.message || '')) return { kind: 'timeout', text: '检索超时，请检查网络后重试。' };
      if (e && /failed to fetch|network/i.test(e.message || '')) return { kind: 'offline', text: '无法连接检索服务，请检查网络。' };
      return { kind: 'other', text: '检索未成功：' + (e && e.message ? e.message : '未知原因') };
    }

    async function fetchRemote(kind, { append = false } = {}) {
      const q = kind === 'find' ? $('find-query').value : $('catalog-query').value;
      const type = kind === 'find' ? $('find-type').value : $('catalog-type').value;
      const year = kind === 'find' ? $('find-year').value : $('catalog-year').value;
      if (!String(q || '').trim()) {
        resetRemote();
        if (kind === 'find') renderFind(); else renderCatalogInto('record-list');
        return;
      }
      if (WF.controller) WF.controller.abort();
      const controller = new AbortController();
      WF.controller = controller; WF.kind = kind; WF.loading = true;
      const start = append ? WF.start + WF.pageSize : 0;
      const body = { q, rows: WF.pageSize, start };
      if (type) body.type = type;
      if (year) { body.yearFrom = year; body.yearTo = year; }
      WF.error = null;
      if (kind === 'find') renderFind(); else renderCatalogInto('record-list');
      try {
        const r = await fetch('/api/wf/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.ok) {
          const err = new Error((data.error && data.error.message) || '检索失败');
          const cls = classifySearchError(err, r);
          WF.error = cls || { kind: 'other', text: err.message };
          throw err;
        }
        WF.remote = append ? WF.remote.concat(data.records || []) : (data.records || []);
        WF.total = data.total || 0;
        WF.start = start;
        WF.hasMore = Boolean(data.hasMore);
      } catch (e) {
        if (e.name === 'AbortError') return;
        WF.error = WF.error || classifySearchError(e) || { kind: 'other', text: e.message || '检索失败' };
        WF.remote = []; WF.total = 0; WF.start = 0; WF.hasMore = false;
        toast('检索失败：' + (WF.error.text || e.message));
      } finally {
        if (WF.controller === controller) WF.loading = false;
      }
      if (WF.kind !== kind) return;
      if (kind === 'find') renderFind(); else renderCatalogInto('record-list');
    }

    function scheduleRemote(kind) {
      clearTimeout(WF.timer);
      WF.timer = setTimeout(() => fetchRemote(kind, { append: false }), 400);
    }

    function loadMoreRemote(kind) {
      if (!WF.hasMore || WF.loading) return;
      fetchRemote(kind, { append: true });
    }

    function renderPagination(kind) {
      const bar = $(kind === 'find' ? 'find-pagination' : 'catalog-pagination');
      if (!bar) return;
      const q = $(kind === 'find' ? 'find-query' : 'catalog-query').value;
      const live = WF.mode === 'live' && String(q || '').trim();
      bar.hidden = !live;
      if (!live) return;
      const btn = $(kind === 'find' ? 'find-more' : 'catalog-more');
      const label = $(kind === 'find' ? 'find-progress' : 'catalog-progress');
      if (label) label.textContent = `已显示 ${WF.remote.length} / ${WF.total} 条`;
      if (btn) { btn.hidden = !WF.hasMore; btn.disabled = WF.loading; btn.textContent = WF.loading ? '加载中…' : '加载更多'; }
    }

    function emptyResultHtml(kind) {
      const live = WF.mode === 'live';
      let title = '没有匹配的示例题录', hint = '换个关键词，或用下面的方式继续。';
      if (WF.error) { title = WF.error.text; hint = '你的文档和已保存题录不受影响，可点击重试，或用下面的方式补充资料。'; }
      else if (live) { title = '没有命中相关文献'; hint = '换个关键词，或「＋ 我的文献」收录自己的资料。'; }
      return `<div class="search-empty-state"><strong>${escape(title)}</strong><p>${escape(hint)}</p><div class="record-actions">${WF.error ? '<button type="button" class="button small" data-fallback="retry">重新检索</button>' : ''}<button type="button" class="button small" data-fallback="manual">手动录入题录</button><button type="button" class="button small" data-fallback="import">导入题录文件</button>${kind === 'find' ? '<button type="button" class="button small" data-fallback="library">去图书馆</button>' : ''}</div></div>`;
    }

    function bindFallbacks(el, kind = 'find') {
      el.querySelectorAll('[data-fallback]').forEach(b => b.onclick = () => {
        const f = b.dataset.fallback;
        if (f === 'retry') fetchRemote(kind, { append: false });
        else if (f === 'manual') $('add-record').click();
        else if (f === 'import') openImportDialog();
        else if (f === 'library') openLibrary();
      });
    }

    function renderFind() {
      const q = $('find-query').value;
      const list = filterSamples(q, $('find-type').value, $('find-year').value);
      $('find-count').textContent = WF.mode === 'live' && String(q || '').trim() ? `检索命中 ${WF.total} 条 · 已显示 ${list.length} 条` : `示例库 ${samples.length} 条 · 命中 ${list.length} 条`;
      $('find-results').innerHTML = list.length ? list.map(r => catalogItemHtml(r, 'find')).join('') : emptyResultHtml('find');
      if (list.length) bindCatalogItems($('find-results'), renderFind); else bindFallbacks($('find-results'), 'find');
      renderPagination('find');
    }

    function renderCatalogInto(id) {
      const q = $('catalog-query').value;
      const list = filterSamples(q, $('catalog-type').value, $('catalog-year').value);
      $('catalog-count').textContent = WF.mode === 'live' && String(q || '').trim() ? `检索命中 ${WF.total} 条 · 已显示 ${list.length} 条` : `命中 ${list.length} / ${samples.length} 条示例题录`;
      const el = $(id);
      el.innerHTML = list.length ? list.map(r => catalogItemHtml(r, 'cat')).join('') : emptyResultHtml('catalog');
      if (list.length) bindCatalogItems(el, () => renderCatalogInto(id)); else bindFallbacks(el, 'catalog');
      renderPagination('catalog');
    }

    function saveSample(id, rerender) {
      const p = current();
      if (!p) { saveToLibrary(id, rerender); return; }
      const s = findCatalogItem(id);
      if (!s) return;
      const rec = { ...s, id: uid(), origin: isRemoteOrigin(s.origin) ? '在线检索' : (s.origin || '示例库'), savedAt: Date.now() };
      if (matchingSource(p.records, rec)) { toast('项目中已有这条题录'); return; }
      p.records.push(rec);
      addToLibrary(rec, isRemoteOrigin(s.origin) ? 'catalog' : 'sample');
      save();
      renderRecords();
      renderSideSources();
      showPanel(getPanel());
      updateDocument();
      toast('已存入项目，并同步到文献库，可编辑或插入引用');
      if (rerender) rerender();
    }

    async function showSampleDetail(id, rerender) {
      const s = findCatalogItem(id);
      if (!s) return;
      const live = isRemoteOrigin(s.origin);
      let detail = s;
      if (live && s.sourceId) {
        try {
          const r = await fetch('/api/wf/detail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: s.sourceId, collection: s.collection }) });
          const d = await r.json();
          if (!d.ok) throw new Error((d.error && d.error.message) || '详情获取失败');
          detail = { ...s, ...d.record, id: s.id, origin: '在线检索', savedAt: s.savedAt, collection: s.collection };
        } catch (e) { toast('详情接口暂不可用，先显示检索摘要'); }
      }
      const meta = [];
      if (detail.doi) meta.push(`DOI：${escape(detail.doi)}`);
      if (detail.issue) meta.push(`期号：${escape(detail.issue)}`);
      if (detail.page) meta.push(`页码：${escape(detail.page)}`);
      if (detail.organization) meta.push(`机构：${escape(detail.organization)}`);
      if (detail.fund) meta.push(`基金：${escape(detail.fund)}`);
      if (detail.issn) meta.push(`ISSN：${escape(detail.issn)}`);
      if (detail.language) meta.push(`语种：${escape(detail.language)}`);
      if (detail.citedCount) meta.push(`被引：${escape(detail.citedCount)}`);
      dialog(`<h2>${escape(detail.title)}</h2><p>${escape(reference(detail))}</p>${meta.length ? `<div class="detail-section"><h3>著录信息</h3><p>${meta.join(' · ')}</p></div>` : ''}<div class="detail-section"><h3>摘要${live ? '（在线检索）' : '（示例）'}</h3><p>${escape(detail.abstract || '无')}</p></div><div class="detail-section"><h3>关键词</h3><p>${escape((detail.keywords || []).join('、') || '无')}</p></div><p class="muted">${live ? '数据来自在线检索服务，题录与论点对应关系仍需核对原文。' : '示例题录，仅供离线演示；请对照原文核对后再用于论文。'}</p><div class="dialog-actions"><button class="button" data-close>关闭</button>${detail.hasFulltext && detail.docId ? '<button class="button" id="detail-fulltext">下载全文</button>' : ''}<button class="button primary" id="sample-save-detail">存入项目</button></div>`);
      if ($('detail-fulltext')) $('detail-fulltext').onclick = () => openFulltext(detail.docId, detail.title, 'download', undefined, undefined, detail);
      $('sample-save-detail').onclick = () => { $('dialog').close(); saveSample(id, rerender); };
    }

    function showRecordDetail(id) {
      const p = current();
      const r = p.records.find(x => x.id === id);
      if (!r) return;
      dialog(`<h2>${escape(r.title)}</h2><p>${escape(reference(r))}</p>${r.abstract ? `<div class="detail-section"><h3>摘要</h3><p>${escape(r.abstract)}</p></div>` : ''}<div class="detail-section"><h3>全文状态</h3><p><span class="badge ${recordAvailability(r) === '全文状态待确认' ? 'citation-only' : availClass(r.availability)}">${recordAvailability(r)}</span> · <button class="text-button" id="cycle-avail">切换状态</button></p></div><p class="muted">${r.origin ? escape(originLabel(r.origin)) + ' · ' : ''}请对照原文核对。</p><div class="dialog-actions"><button class="button" data-close>关闭</button><button class="button" id="record-read">阅读原文</button>${r.docId && r.hasFulltext ? '<button class="button" id="record-fulltext">下载全文</button>' : ''}<button class="button" id="detail-delete">删除题录</button><button class="button primary" id="detail-edit">编辑题录</button></div>`);
      $('record-read').onclick = () => readRecord(r);
      $('cycle-avail').onclick = () => { const order = ['citation', 'abstract', 'fulltext']; r.availability = order[(order.indexOf(r.availability) + 1) % 3]; r.availabilityConfirmed = true; save(); $('dialog').close(); renderRecords(); renderSideSources(); showRecordDetail(id); };
      if ($('record-fulltext')) $('record-fulltext').onclick = () => openFulltext(r.docId, r.title, 'download', undefined, undefined, r);
      $('detail-delete').onclick = () => { if (!confirm('确定删除这条题录？正文中的引用会失去对应题录。')) return; const oldRecords = p.records, oldHtml = p.html, oldEditor = $('editor').innerHTML; p.records = p.records.filter(x => x.id !== id); updateDocument(); p.html = $('editor').innerHTML; if (!save()) { p.records = oldRecords; p.html = oldHtml; $('editor').innerHTML = oldEditor; updateDocument(); toast('保存失败，未删除题录'); return; } $('dialog').close(); renderRecords(); renderSideSources(); showPanel(getPanel()); toast('题录已删除，相关引用需重新核对'); };
      $('detail-edit').onclick = () => { $('dialog').close(); editRecord(id); };
    }

    function editRecord(id, cite = null) {
      const project = current(), index = project?.records.findIndex(item => item.id === id) ?? -1;
      if (index < 0) return;
      const record = project.records[index], editor = $('editor');
      const fields = [
        ['author', '作者'], ['year', '年份'], ['source', '期刊或出版来源'],
        ['volume', '卷'], ['issue', '期'], ['pages', '文章起止页'],
        ['issn', 'ISSN'], ['cn', '国内刊号 CN'], ['doi', 'DOI'], ['url', '原文链接'],
      ];
      const citeIndex = cite ? [...editor.querySelectorAll('[data-cite]')].indexOf(cite) : -1;
      dialog(`<h2>${cite ? '编辑引用' : '编辑题录'}</h2><form id="edit-record-form" class="form-stack">
        <label>题名（必填）<input name="title" value="${escape(record.title)}" required></label>
        <label>文献类型<select name="type">${Object.entries(refTypes).map(([value, label]) => `<option value="${value}" ${record.type === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <div class="citation-edit-fields">${fields.map(([key, label]) => `<label>${label}<input name="${key}" value="${escape(record[key] || (key === 'cn' ? record.cnNumber : key === 'pages' ? record.page : '') || '')}"></label>`).join('')}</div>
        <label>全文状态<select name="availability">${record.availability === 'unconfirmed' ? '<option value="unconfirmed" selected>全文状态待确认</option>' : ''}<option value="citation" ${record.availability === 'citation' ? 'selected' : ''}>仅题录</option><option value="abstract" ${record.availability === 'abstract' ? 'selected' : ''}>有摘要</option><option value="fulltext" ${record.availability === 'fulltext' ? 'selected' : ''}>有全文</option></select></label>
        <label>摘要<textarea name="abstract" rows="3">${escape(record.abstract || '')}</textarea></label>
        ${cite ? `<label>本处原文位置<input name="locator" maxlength="500" placeholder="例如 PDF 第 5 页、3.2 节" value="${escape(cite.dataset.citeLocator ?? cite.dataset.evidenceLocation ?? '')}"></label>` : ''}
        <p id="edit-record-status" role="status"></p>
        <div class="dialog-actions"><button class="button" type="button" data-close>取消</button><button class="button primary">保存修改</button></div>
      </form>`);
      if (cite?.dataset.evidenceAttachment) $('edit-record-form').elements.locator.readOnly = true;
      $('edit-record-form').onsubmit = event => {
        event.preventDefault();
        if (current() !== project || project.records[index] !== record) return;
        const form = new FormData(event.target), read = key => String(form.get(key) || '').trim();
        const status = $('edit-record-status'), next = { ...record };
        for (const key of ['title', 'type', 'abstract', 'availability', ...fields.map(([key]) => key)]) next[key] = read(key);
        if (!next.title) { status.textContent = '题名不能为空。'; return; }
        if (next.url && next.url !== record.url && !sourceLink(next.url)) { status.textContent = '请输入有效的 HTTP 或 HTTPS 原文链接。'; return; }
        next.availability ||= 'citation';
        next.availabilityConfirmed = true;
        const changed = ['title', 'type', 'author', 'year', 'source', 'volume', 'issue', 'pages', 'issn', 'cn', 'doi', 'url', 'abstract']
          .some(key => String(record[key] || (key === 'cn' ? record.cnNumber : key === 'pages' ? record.page : '') || '').trim() !== next[key]);
        const locator = cite ? read('locator') : '';
        const locatorChanged = cite && locator !== (cite.dataset.citeLocator ?? cite.dataset.evidenceLocation ?? '');
        const oldHtml = editor.innerHTML, oldStored = project.html;
        project.records[index] = next;
        if (cite && locatorChanged) cite.dataset.citeLocator = locator;
        if (changed || locatorChanged) {
          for (const anchor of editor.querySelectorAll('[data-cite]')) {
            if (anchor.dataset.cite !== id || (!changed && anchor !== cite)) continue;
            anchor.dataset.verify = 'exists';
            if (anchor.dataset.evidenceQuote) anchor.dataset.evidenceStale = '1';
            if (anchor.dataset.aiReview) anchor.dataset.aiReviewStale = '1';
          }
        }
        updateDocument();
        project.html = editor.innerHTML;
        if (!save()) {
          project.records[index] = record; project.html = oldStored; editor.innerHTML = oldHtml; updateDocument();
          if (citeIndex >= 0) cite = editor.querySelectorAll('[data-cite]')[citeIndex];
          status.textContent = '保存失败，修改未写入。';
          return;
        }
        $('dialog').close();
        renderRecords();
        renderSideSources();
        toast(changed || locatorChanged ? '引用已更新，相关证据需重新核对' : '引用已更新');
        if (citeIndex >= 0 && cite?.isConnected) openCitation(cite);
      };
    }

    function checkDuplicates() {
      const p = current();
      const groups = [];
      const normDoi = r => String(r.doi || '').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '');
      p.records.forEach(r => {
        const title = normalizeTitle(r.title), doi = normDoi(r);
        if (!title && !doi) return;
        const group = groups.find(g => {
          const dois = g.map(normDoi).filter(Boolean);
          return (!doi || !dois.some(x => x !== doi)) && g.some(x => (doi && normDoi(x) === doi) || (title && normalizeTitle(x.title) === title));
        });
        if (group) group.push(r);
        else groups.push([r]);
      });
      const dup = groups.filter(g => g.length > 1);
      if (!dup.length) { toast('未发现重复题录'); return; }
      dialog(`<h2>重复题录检查</h2><p class="muted">发现 ${dup.length} 组重复（按题名或 DOI 判定）。选择每组保留的一条，其余将合并删除。</p><div class="import-preview">${dup.map((g, gi) => `<div class="history-item"><strong>${escape(g[0].title)}</strong>${g.map((r, ri) => `<label><input type="radio" name="dup-${gi}" value="${escape(r.id)}" ${ri === 0 ? 'checked' : ''}><span>${escape(r.author || '作者待补充')} · ${escape(r.year || '年份待补充')}<small>${escape(r.source || '来源待补充')}</small></span></label>`).join('')}</div>`).join('')}</div><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button primary" id="merge-dups">合并所选</button></div>`);
      $('merge-dups').onclick = () => {
        const oldRecords = JSON.parse(JSON.stringify(p.records)), oldSources = JSON.parse(JSON.stringify(p.assistantSources || [])), oldHtml = $('editor').innerHTML, oldStoredHtml = p.html;
        const remap = new Map();
        dup.forEach((g, gi) => {
          const sel = $('dialog-content').querySelector(`input[name="dup-${gi}"]:checked`), keep = g.find(r => r.id === (sel ? sel.value : g[0].id));
          for (const r of g) {
            if (r === keep) continue;
            remap.set(r.id, keep.id);
            for (const field of ['author', 'year', 'source', 'volume', 'issue', 'pages', 'doi', 'abstract', 'note']) if (!keep[field] && r[field]) keep[field] = r[field];
            if (Array.isArray(r.attachments)) { keep.attachments ||= []; for (const a of r.attachments) if (a?.id && !keep.attachments.some(x => x.id === a.id)) keep.attachments.push(a); }
          }
        });
        if (!remap.size) { $('dialog').close(); return; }
        p.records = p.records.filter(r => !remap.has(r.id));
        if (Array.isArray(p.assistantSources)) p.assistantSources = [...new Set(p.assistantSources.map(id => remap.get(id) || id))];
        for (const anchor of $('editor').querySelectorAll('[data-cite]')) {
          const nextId = remap.get(anchor.dataset.cite);
          if (nextId) { anchor.dataset.cite = nextId; anchor.dataset.verify = 'exists'; if (anchor.dataset.evidenceQuote) anchor.dataset.evidenceStale = '1'; }
        }
        p.html = $('editor').innerHTML;
        if (!save()) {
          p.records = oldRecords; p.assistantSources = oldSources; $('editor').innerHTML = oldHtml; p.html = oldStoredHtml;
          toast('合并失败，请检查存储空间');
          return;
        }
        $('dialog').close();
        renderRecords();
        renderSideSources();
        showPanel(getPanel());
        updateDocument();
        toast(`已合并 ${remap.size} 条重复题录，转移的引用需重新核对`);
      };
    }

    return {
      WF,
      temporaryOriginalLinks,
      initCatalogFilters,
      findCatalogItem,
      filterSamples,
      exportOriginal,
      acquireOriginal,
      openFulltext,
      detectWanfang,
      resetRemote,
      fetchRemote,
      scheduleRemote,
      loadMoreRemote,
      renderFind,
      renderCatalogInto,
      saveSample,
      showSampleDetail,
      showRecordDetail,
      editRecord,
      checkDuplicates,
    };
  }

  window.ZhixuModules.createCatalogSearch = createCatalogSearch;
})();
