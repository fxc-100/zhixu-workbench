/* 书架图书馆大舞台模块（分区架位、书架/列表切换、IME 保护搜索、AI 预填批量收录与批量导出/删除）。
 * 通过 window.ZhixuModules.createLibraryStage(deps) 注入依赖。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createLibraryStage(deps) {
    const {
      $,
      uid,
      escape,
      getState,
      current,
      saveAndWait,
      commitRemoval,
      toast,
      dialog,
      isSettingUp,
      refTypes,
      materialTypes,
      materialLabel,
      materialOptions,
      categoryCheckboxes,
      selectedCategories,
      isDuplicate,
      normalizeLibraryRecord,
      collectFiles,
      FileStore,
      backupRefs,
      sourceInfo,
      recordAvailability,
      availClass,
      categoryNames,
      searchableRecord,
      originalAction,
      isPdfAttachment,
      openImportDialog,
      openBookSearch,
      openLibrarySettings,
      readRecord,
      openSplitReadingForRecord,
      showRecordDetail,
      showLibraryDetail,
      editLibraryRecord,
      addLibraryToProject,
      insertFromLibrary,
      editRecord,
      insertCitation,
      renderRecords,
      renderSideSources,
      renderPersonalDocs,
      setView,
      reference,
      updateDocument,
      closeReading,
      closeDocuments,
      updateContext,
      getSyncStudioUiState,
    } = deps;

    const libraryStage = (() => {
      const sec = document.createElement('section');
      sec.id = 'library-stage';
      sec.className = 'library-stage';
      sec.setAttribute('aria-labelledby', 'library-stage-title');
      sec.hidden = true;
      const rm = $('reading-mode');
      if (rm?.parentNode) rm.after(sec);
      return sec;
    })();

    let libraryStageTab = 'all';
    let libraryStageLayout = 'shelf';
    let libraryStageQuery = '';
    let libraryStageSource = '';
    let libraryStageMaterial = '';
    let libraryStageCategory = '';
    let libraryStageComposing = false;
    let batchMode = false;
    let selectedIds = new Set();
    let batchExportFormat = 'bib';

    const fmtBytes = window.ZhixuUtils?.fileSize || (n => `${n || 0} B`);
    const hasLibraryOriginalFile = r => (r.attachments || []).some(a => isPdfAttachment(a) || ['html', 'xml'].includes(a.originalFormat));

    function bookKindOf(r) {
      if (r?.material === 'ancient') return { kind: 'ancient', label: '古籍文献', short: '古籍' };
      if (r?.sourceType === 'personal') return { kind: 'personal', label: materialLabel(r) || '我上传的', short: '上传' };
      if (r?.type === 'M') return { kind: 'book', label: '专著书籍', short: '书籍' };
      if (r?.type === 'D') return { kind: 'thesis', label: '学位论文', short: '学位' };
      if (r?.type === 'C') return { kind: 'journal', label: '会议论文', short: '会议' };
      if (r?.type === 'J') return { kind: 'journal', label: '期刊论文', short: '期刊' };
      return { kind: 'other', label: materialLabel(r) || '参考资料', short: '文献' };
    }

    function groupLibraryShelf(list, tab) {
      if (!list.length) return [];
      if (tab === 'all') {
        const buckets = [
          { kind: 'personal', title: '我上传的文献与资料', desc: '本地收集的 PDF、手稿与自建记录', items: [] },
          { kind: 'journal', title: '期刊与会议论文', desc: '检索或导入的学术论文', items: [] },
          { kind: 'book', title: '书籍、专著与古籍', desc: '专著书目、古籍文献与参考图书', items: [] },
          { kind: 'thesis', title: '学位论文与其他资料', desc: '硕博学位论文及补充材料', items: [] },
        ];
        for (const r of list) {
          if (r.sourceType === 'personal') buckets[0].items.push(r);
          else if (r.type === 'J' || r.type === 'C') buckets[1].items.push(r);
          else if (r.type === 'M' || r.material === 'ancient') buckets[2].items.push(r);
          else buckets[3].items.push(r);
        }
        return buckets.filter(b => b.items.length);
      }
      const byCat = new Map();
      for (const r of list) {
        const cat = categoryNames(r)[0] || '未分类';
        if (!byCat.has(cat)) byCat.set(cat, { kind: bookKindOf(r).kind, title: cat, desc: '按图书馆分类架位整理', items: [] });
        byCat.get(cat).items.push(r);
      }
      if (byCat.size > 1) return [...byCat.values()];
      const byType = new Map();
      for (const r of list) {
        const bk = bookKindOf(r);
        if (!byType.has(bk.label)) byType.set(bk.label, { kind: bk.kind, title: bk.label, desc: '按文献类型标注分区', items: [] });
        byType.get(bk.label).items.push(r);
      }
      return [...byType.values()];
    }

    function hasManuscriptBody() {
      if (isSettingUp()) return false;
      const p = current();
      const ed = $('editor');
      if (!p || !ed) return false;
      return ed.textContent.replace(/[\s\u200B-\u200D\uFEFF]/g, '').length > 0 || Boolean(ed.querySelector('img,table'));
    }

    function closeLibraryStage(restore = true) {
      refreshStages=null;
      if (libraryStage.hidden && !restore) return;
      libraryStage.hidden = true;
      $('nav-library')?.removeAttribute('aria-current');
      if (restore) {
        if (isSettingUp()) {
          $('setup-screen').hidden = false;
          $('manuscript-content').hidden = true;
        } else if (current()) {
          $('setup-screen').hidden = true;
          $('manuscript-content').hidden = false;
          updateContext();
        }
      }
      getSyncStudioUiState()?.();
    }

    function getLibraryStageDataset(tab) {
      const state = getState();
      const p = current();
      const q = libraryStageQuery.trim().toLocaleLowerCase();
      let baseList = [];
      if (tab === 'project' && p) baseList = p.records || [];
      else if (tab === 'personal') baseList = state.library.filter(r => r.sourceType === 'personal');
      else if (tab === 'originals') baseList = state.library.filter(hasLibraryOriginalFile);
      else baseList = state.library;

      const list = baseList.filter(r => {
        if (tab === 'all' && libraryStageSource && r.sourceType !== libraryStageSource) return false;
        if (tab === 'personal' && libraryStageMaterial && r.material !== libraryStageMaterial) return false;
        if (tab !== 'project' && libraryStageCategory && !(r.categories || []).includes(libraryStageCategory)) return false;
        if (!q) return true;
        return searchableRecord(r, q);
      });
      return { p, q, baseList, list };
    }

    // ---------- 批量导出序列化 ----------
    function recordsToBibtex(records) {
      const typeMap = { J: 'article', D: 'phdthesis', M: 'book', C: 'inproceedings', R: 'techreport', S: 'misc', P: 'misc', N: 'article', EB: 'misc', Z: 'misc' };
      const cleanBib = v => String(v ?? '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
      return records.map((r, i) => {
        const kind = typeMap[r.type] || 'misc';
        const key = `zhixu_${(r.year || 'nd')}_${i + 1}`;
        const pairs = [
          ['title', cleanBib(r.title)],
          ['author', cleanBib((r.author || '').replace(/[,，;；]+/g, ' and '))],
          ['year', cleanBib(r.year)],
          [kind === 'inproceedings' ? 'booktitle' : kind === 'book' ? 'publisher' : 'journal', cleanBib(r.source)],
          ['volume', cleanBib(r.volume)],
          ['number', cleanBib(r.issue)],
          ['pages', cleanBib(r.pages)],
          ['doi', cleanBib(r.doi)],
          ['abstract', cleanBib(r.abstract)],
          ['keywords', Array.isArray(r.keywords) ? cleanBib(r.keywords.join(', ')) : ''],
        ].filter(([, v]) => Boolean(v));
        return `@${kind}{${key},\n${pairs.map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`;
      }).join('\n\n');
    }

    function recordsToRis(records) {
      const typeMap = { J: 'JOUR', D: 'THES', M: 'BOOK', C: 'CONF', R: 'RPRT', S: 'STAND', P: 'PAT', N: 'NEWS', EB: 'ELEC', Z: 'GEN' };
      return records.map(r => {
        const lines = [`TY  - ${typeMap[r.type] || 'GEN'}`];
        if (r.title) lines.push(`TI  - ${r.title}`);
        String(r.author || '').split(/[,，;；]+/).map(s => s.trim()).filter(Boolean).forEach(au => lines.push(`AU  - ${au}`));
        if (r.year) lines.push(`PY  - ${r.year}`);
        if (r.source) lines.push(`JO  - ${r.source}`);
        if (r.volume) lines.push(`VL  - ${r.volume}`);
        if (r.issue) lines.push(`IS  - ${r.issue}`);
        if (r.pages) lines.push(`SP  - ${r.pages}`);
        if (r.doi) lines.push(`DO  - ${r.doi}`);
        if (r.abstract) lines.push(`AB  - ${r.abstract}`);
        if (r.note) lines.push(`N1  - ${r.note.replace(/\s+/g, ' ')}`);
        lines.push('ER  - ');
        return lines.join('\n');
      }).join('\n\n');
    }

    function recordsToCsv(records) {
      const cols = ['title', 'author', 'year', 'source', 'type', 'volume', 'issue', 'pages', 'doi', 'abstract'];
      const escCell = v => {
        const s = String(v ?? '').replace(/\r?\n/g, ' ');
        return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const rows = [cols.join(',')].concat(records.map(r => cols.map(k => escCell(r[k])).join(',')));
      return '\uFEFF' + rows.join('\r\n');
    }

    function recordsToText(records) {
      return records.map((r, i) => `[${i + 1}] ${reference(r)}`).join('\n');
    }

    function recordsToJson(records) {
      const sanitized = records.map(({ attachments, ...rest }) => ({
        ...rest,
        attachmentNames: (attachments || []).map(a => a.name).filter(Boolean),
      }));
      return JSON.stringify(sanitized, null, 2);
    }

    function exportLibraryRecords(records, format = batchExportFormat) {
      if (!records.length) {
        toast('没有可导出的文献');
        return;
      }
      const spec = {
        bib: { fn: recordsToBibtex, ext: 'bib', mime: 'application/x-bibtex;charset=utf-8' },
        ris: { fn: recordsToRis, ext: 'ris', mime: 'application/x-research-info-systems;charset=utf-8' },
        csv: { fn: recordsToCsv, ext: 'csv', mime: 'text/csv;charset=utf-8' },
        txt: { fn: recordsToText, ext: 'txt', mime: 'text/plain;charset=utf-8' },
        json: { fn: recordsToJson, ext: 'json', mime: 'application/json;charset=utf-8' },
      }[format] || { fn: recordsToBibtex, ext: 'bib', mime: 'text/plain;charset=utf-8' };

      const content = spec.fn(records);
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `知序图书馆-${records.length}条-${stamp}.${spec.ext}`;
      const blob = new Blob([content], { type: spec.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`已导出 ${records.length} 条文献（${spec.ext.toUpperCase()}）`);
    }

    // ---------- 批量删除 ----------
    function citedIdsInEditor() {
      const ed = $('editor');
      if (!ed) return new Set();
      return new Set([...ed.querySelectorAll('[data-cite]')].map(n => n.dataset.cite).filter(Boolean));
    }

    function confirmBatchDelete(records) {
      if (!records.length) return;
      const inProjectTab = libraryStageTab === 'project';
      const cited = inProjectTab ? citedIdsInEditor() : new Set();
      const removable = inProjectTab ? records.filter(r => !cited.has(r.id)) : records;
      const skippedCited = records.length - removable.length;
      const preview = records.slice(0, 5).map(r => `<li>${escape(r.title)}</li>`).join('') +
        (records.length > 5 ? `<li class="muted">… 等共 ${records.length} 条</li>` : '');
      const warningText = inProjectTab
        ? (skippedCited
          ? `其中 ${skippedCited} 条已在当前正文引用中出现，将自动跳过以保护引文；其余 ${removable.length} 条仅从当前项目移除（仍保留在总图书馆）。`
          : `将从当前项目中移除这 ${removable.length} 条题录，总图书馆和本地原始文件不受影响。`)
        : `将从图书馆永久移除这 ${records.length} 条文献，并清理不再被任何文档或快照引用的本地原始文件。`;

      dialog(`<h2>确认批量移除文献</h2>
        <p>${escape(warningText)}</p>
        <ul class="batch-delete-preview">${preview}</ul>
        <div class="dialog-actions">
          <button type="button" class="button" data-close>取消</button>
          <button type="button" class="button danger" id="batch-delete-confirm" ${removable.length ? '' : 'disabled'}>确认移除（${removable.length} 条）</button>
        </div>`);

      const btn = $('batch-delete-confirm');
      if (!btn) return;
      btn.onclick = async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        const state = getState();
        const removeSet = new Set(removable.map(r => r.id));
        if (inProjectTab) {
          const p = current();
          if (!p) return;
          const before = p.records;
          p.records = (p.records || []).filter(r => !removeSet.has(r.id));
          if (!await commitRemoval(() => { p.records = before; })) {
            btn.disabled = false;
            toast('保存失败，未移除项目文献');
            return;
          }
          updateDocument();
        } else {
          const before = state.library;
          const removedAtts = [];
          state.library.forEach(r => { if (removeSet.has(r.id)) (r.attachments || []).forEach(a => removedAtts.push(a.id)); });
          state.library = state.library.filter(r => !removeSet.has(r.id));
          if (!await commitRemoval(() => { state.library = before; }, removeSet)) {
            btn.disabled = false;
            toast('保存失败，未从图书馆移除');
            return;
          }
          const stillReferenced = new Set(backupRefs(state).map(a => a.id));
          removedAtts.forEach(attId => {
            if (!stillReferenced.has(attId)) FileStore.del(attId).catch(() => {});
          });
        }
        removeSet.forEach(id => selectedIds.delete(id));
        $('dialog').close();
        renderLibraryStage(libraryStageTab);
        renderRecords();
        renderSideSources();
        renderPersonalDocs();
        toast(skippedCited ? `已移除 ${removable.length} 条（跳过 ${skippedCited} 条正文中已引用文献）` : `已移除 ${removable.length} 条文献`);
      };
    }

    function syncBatchBar(currentList) {
      const list = currentList || getLibraryStageDataset(libraryStageTab).list;
      const bar = $('library-stage-batch-bar');
      const toggleBtn = $('library-stage-batch-toggle');
      if (toggleBtn) {
        toggleBtn.setAttribute('aria-pressed', String(batchMode));
        toggleBtn.textContent = batchMode ? '退出批量' : '批量管理';
      }
      if (!bar) return;
      const listIds = new Set(list.map(r => r.id));
      const selectedInList = [...selectedIds].filter(id => listIds.has(id));
      bar.hidden = !batchMode && selectedInList.length === 0;
      const countEl = $('library-batch-count');
      if (countEl) countEl.textContent = `已选 ${selectedInList.length} / ${list.length} 条`;
      const allBtn = $('library-batch-select-all');
      if (allBtn) {
        const allSelected = list.length > 0 && selectedInList.length === list.length;
        allBtn.textContent = allSelected ? '取消全选' : `全选当前(${list.length})`;
        allBtn.disabled = list.length === 0;
      }
      const delBtn = $('library-batch-delete');
      if (delBtn) delBtn.disabled = selectedInList.length === 0;
      const expBtn = $('library-batch-export');
      if (expBtn) {
        expBtn.disabled = list.length === 0;
        expBtn.textContent = selectedInList.length ? `导出已选(${selectedInList.length})` : `导出当前(${list.length})`;
      }
      const addProjBtn = $('library-batch-add-project');
      if (addProjBtn) {
        addProjBtn.hidden = !current() || libraryStageTab === 'project';
        addProjBtn.disabled = selectedInList.length === 0;
      }
      const fmtSel = $('library-batch-export-format');
      if (fmtSel && fmtSel.value !== batchExportFormat) fmtSel.value = batchExportFormat;
    }

    let refreshStages;
    for(const event of ['zhixu-indexed','zhixu-file-changed','zhixu-verified']){
      window.addEventListener(event,()=>{if(!libraryStage.hidden)refreshStages?.()});
    }
    function renderLibraryStageResults(tab = libraryStageTab) {
      const { p, q, baseList, list } = getLibraryStageDataset(tab);
      const settingUpNow = isSettingUp();
      const renderBookCard = r => {
        const attCount = (r.attachments || []).length;
        const snippet = r.note || r.abstract || '';
        const bk = bookKindOf(r);
        const checked = selectedIds.has(r.id);
        const selCls = checked ? ' is-selected' : '';
        const checkHtml = batchMode
          ? `<label class="library-card-check" title="勾选以批量导出或移除"><input type="checkbox" data-stage-select="${escape(r.id)}" ${checked ? 'checked' : ''} aria-label="选择文献 ${escape(r.title)}"><span>选择</span></label>`
          : '';
        const canSplitRead = Boolean(p && !settingUpNow && hasLibraryOriginalFile(r));
        const actions = tab === 'project'
          ? `<button type="button" class="button small" data-stage-read="${escape(r.id)}">${originalAction(r)}</button>${canSplitRead ? `<button type="button" class="button small" data-stage-split-read="${escape(r.id)}">分栏精读</button>` : ''}<button type="button" class="button small" data-stage-proj-insert="${escape(r.id)}">插入引用</button><button type="button" class="button small" data-stage-proj-detail="${escape(r.id)}">查看题录</button><button type="button" class="button small" data-stage-proj-edit="${escape(r.id)}">编辑</button>`
          : `<button type="button" class="button small" data-stage-read="${escape(r.id)}">${attCount ? '阅读原文' : '打开查看'}</button>${canSplitRead ? `<button type="button" class="button small" data-stage-split-read="${escape(r.id)}">分栏精读</button>` : ''}<button type="button" class="button small" data-stage-detail="${escape(r.id)}">查看详情</button><button type="button" class="button small" data-stage-edit="${escape(r.id)}">编辑</button>${p ? `<button type="button" class="button small" data-stage-project="${escape(r.id)}">加入项目</button>${!settingUpNow ? `<button type="button" class="button small" data-stage-insert="${escape(r.id)}">插入引用</button>` : ''}` : ''}`;

        if (libraryStageLayout === 'list') {
          return `<article class="library-stage-card${selCls}" data-stage-card="${escape(r.id)}" data-book-kind="${bk.kind}">
            ${checkHtml ? `<div class="library-card-top">${checkHtml}</div>` : ''}
            <h3>${escape(r.title)}</h3>
            <p class="library-stage-meta">${escape(r.author || '作者待补充')} · ${escape(r.year || '年份待补充')}${r.source ? ' · ' + escape(r.source) : ''}</p>
            <div class="record-status"><span class="badge" data-evidence-stage>已收录</span><span class="badge ${sourceInfo(r).cls}">来源：${sourceInfo(r).label}</span><span class="badge ${recordAvailability(r) === '全文状态待确认' ? 'citation-only' : availClass(r.availability)}">${recordAvailability(r)}</span>${materialLabel(r) ? `<span class="badge material">${escape(materialLabel(r))}</span>` : ''}${attCount ? `<span class="badge attachment">${attCount} 个原始文件</span>` : ''}${categoryNames(r).map(n => `<span class="badge category">${escape(n)}</span>`).join('')}</div>
            ${snippet ? `<p class="library-stage-snippet">${escape(snippet.slice(0, 120))}${snippet.length > 120 ? '…' : ''}</p>` : ''}
            <div class="record-actions">${actions}</div>
          </article>`;
        }
        return `<article class="library-stage-card library-book-card${selCls}" data-stage-card="${escape(r.id)}" data-book-kind="${bk.kind}">
          <div class="book-spine" aria-hidden="true"><span>${escape(bk.short)}</span></div>
          <div class="book-cover">
            ${attCount ? '<span class="book-ribbon" data-evidence-stage>已收录</span>' : ''}
            <div class="book-kicker">${checkHtml}<span class="book-kind-label">${escape(bk.label)}</span>${r.year ? `<span class="book-year">${escape(r.year)}</span>` : ''}</div>
            <h3 title="${escape(r.title)}">${escape(r.title)}</h3>
            <p class="library-stage-meta">${escape(r.author || '作者待补充')}${r.source ? ' · ' + escape(r.source) : ''}</p>
            <div class="record-status">${attCount ? '' : '<span class="badge" data-evidence-stage>已收录</span>'}<span class="badge ${sourceInfo(r).cls}">${sourceInfo(r).label}</span><span class="badge ${recordAvailability(r) === '全文状态待确认' ? 'citation-only' : availClass(r.availability)}">${recordAvailability(r)}</span>${attCount ? `<span class="badge attachment">${attCount} 附件</span>` : ''}${categoryNames(r).slice(0, 2).map(n => `<span class="badge category">${escape(n)}</span>`).join('')}</div>
            ${snippet ? `<p class="library-stage-snippet">${escape(snippet.slice(0, 95))}${snippet.length > 95 ? '…' : ''}</p>` : ''}
            <div class="record-actions">${actions}</div>
          </div>
        </article>`;
      };

      const emptyHtml = `<div class="library-stage-empty"><strong>${q ? '没有找到匹配的文献' : '书架上还没有收录文献'}</strong><p>${tab === 'personal' ? '点击右上角「＋ 上传 / 批量收录」，可将自己电脑上的 PDF、Word、古籍扫描件或手稿摆上书架。' : '可通过右上角批量上传本地文献，或使用在线检索图书与论文充实图书馆书架。'}</p></div>`;

      let bodyHtml = emptyHtml;
      if (list.length) {
        if (libraryStageLayout === 'shelf') {
          const sections = groupLibraryShelf(list, tab);
          bodyHtml = sections.map(sec => `<section class="library-shelf-section" data-shelf-kind="${sec.kind}">
            <div class="library-shelf-head"><span class="shelf-dot" aria-hidden="true"></span><h2>${escape(sec.title)}</h2><span class="shelf-count">${sec.items.length} 本/篇</span><small>${escape(sec.desc)}</small></div>
            <div class="library-shelf-grid">${sec.items.map(renderBookCard).join('')}</div>
            <div class="library-shelf-ledge" aria-hidden="true"></div>
          </section>`).join('');
        } else {
          bodyHtml = `<div class="library-stage-grid">${list.map(renderBookCard).join('')}</div>`;
        }
      }
      const countEl = libraryStage.querySelector('.library-stage-count');
      const bodyEl = libraryStage.querySelector('.library-stage-body');
      if (countEl) countEl.textContent = `当前显示 ${list.length} / ${baseList.length} 条文献`;
      if (bodyEl) {
        bodyEl.innerHTML = bodyHtml;
        const cards=bodyEl.querySelectorAll('[data-stage-card]');
        const records=new Map(list.map(r=>[r.id,r]));
        const refresh=async()=>{
          if(!cards[0]?.isConnected)return;
          const checked=new Set([...$('editor').querySelectorAll('[data-evidence-hash]')].filter(window.ZhixuModules.isCheckedCitation).map(c=>c.dataset.evidenceAttachment));
          const indexed=await window.ZhixuStore.WorkspaceStore.indexedFiles();
          for(const card of cards){
            const ids=records.get(card.dataset.stageCard)?.attachments?.map(a=>a.id)||[];
            const badge=card.querySelector('[data-evidence-stage]');
            const label=ids.some(id=>checked.has(id))?'已核对证据':ids.some(id=>indexed.has(id))?'已提取全文':'已收录';
            if(badge && badge.textContent!==label)badge.textContent=label;
          }
        };
        refreshStages=()=>refresh().catch(()=>{}); // unavailable derived index leaves records unverified
        if(list.some(r=>r.attachments?.length))refreshStages();
      }
      syncBatchBar(list);
    }

    // ---------- 收录我的文献：本地提取 + AI 初步扫描预填 + 批量收录 ----------
    function inferMaterialAndType(ext, text = '') {
      const low = String(ext || '').toLowerCase();
      if (/^(xlsx|xls|csv|tsv|sav|dta|json)$/.test(low)) return { material: 'dataset', type: 'Z' };
      if (/^(png|jpg|jpeg|webp|tif|tiff|bmp|gif)$/.test(low)) return { material: 'ancient', type: 'Z' };
      if (/古籍|抄本|释文|唱词|手稿|档案/.test(text)) return { material: 'ancient', type: 'Z' };
      if (/学位论文|硕士学位论文|博士学位论文|thesis|dissertation/i.test(text)) return { material: 'thesis', type: 'D' };
      if (/^(pdf|doc|docx|md|txt|rtf)$/.test(low)) return { material: 'article', type: 'J' };
      return { material: 'other', type: 'Z' };
    }

    function parseFilenameMeta(fileName) {
      const name = String(fileName || '').trim();
      const dot = name.lastIndexOf('.');
      const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
      const rawBase = dot > 0 ? name.slice(0, dot) : name;
      const cleaned = rawBase.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
      const yearM = cleaned.match(/\b(19|20)\d{2}\b/);
      const year = yearM ? yearM[0] : '';
      let author = '';
      let title = cleaned;
      const splitM = cleaned.match(/^([^\-—–]{2,18})\s*[-—–]\s*(.{4,})$/);
      if (splitM && !/^(19|20)\d{2}$/.test(splitM[1].trim())) {
        author = splitM[1].trim();
        title = splitM[2].trim();
      }
      const generic = /^(scan|doc|img|file|document|paper|untitled|新建文档|未命名|扫描件|资料|文档|图片)?[\s_-]*\d*$/i.test(title);
      const { material, type } = inferMaterialAndType(ext, cleaned);
      return {
        ext,
        year,
        author,
        title: generic ? '' : title,
        material,
        type,
        titleFromFilename: !generic && Boolean(title),
      };
    }

    async function extractFileSample(file) {
      const name = String(file?.name || '');
      const ext = (name.split('.').pop() || '').toLowerCase();
      const imp = window.ZHIXU_IMPORT || {};
      let textSnippet = '';
      let parsedRecord = null;
      let rawDoi = '';
      try {
        if (/^(bib|ris|csv|enw)$/i.test(ext) && imp.parseRecords) {
          const text = await file.slice(0, 128 * 1024).text();
          const parsed = imp.parseRecords(text) || [];
          if (parsed.length === 1) parsedRecord = parsed[0];
          textSnippet = text.replace(/\s+/g, ' ').trim().slice(0, 1500);
        } else if (ext === 'pdf' && file.size <= 20 * 1024 * 1024 && imp.extractPdfText) {
          const res = await imp.extractPdfText(await file.arrayBuffer());
          const t = String(res?.text || '');
          rawDoi = String(res?.rawDoi || '');
          textSnippet = t.replace(/\s+/g, ' ').trim().slice(0, 1500);
          if (t.replace(/\s+/g, '').length >= 20 && imp.parseFreeText) {
            const parsed = imp.parseFreeText(t.slice(0, 4000) + (rawDoi ? `\nDOI: ${rawDoi}` : '')) || [];
            if (parsed.length) parsedRecord = parsed[0];
          }
        } else if (ext === 'docx' && file.size <= 20 * 1024 * 1024 && imp.readDocx) {
          const res = await imp.readDocx(file);
          const doc = new DOMParser().parseFromString(res?.html || '', 'text/html');
          const plain = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
          textSnippet = plain.slice(0, 1500);
          if (plain.length >= 16 && imp.parseFreeText) {
            const parsed = imp.parseFreeText(plain.slice(0, 3000)) || [];
            if (parsed.length) parsedRecord = parsed[0];
          }
        } else if (/^(txt|md|markdown)$/i.test(ext)) {
          const text = await file.slice(0, 65536).text();
          textSnippet = text.replace(/\s+/g, ' ').trim().slice(0, 1500);
          if (text.replace(/\s+/g, '').length >= 16 && imp.parseFreeText) {
            const parsed = imp.parseFreeText(text.slice(0, 3000)) || [];
            if (parsed.length) parsedRecord = parsed[0];
          }
        }
      } catch {}
      return { textSnippet, parsedRecord, rawDoi };
    }

    async function scanSingleFileLocally(file, idx) {
      const fn = parseFilenameMeta(file.name);
      const { textSnippet, parsedRecord, rawDoi } = await extractFileSample(file);
      const inferred = inferMaterialAndType(fn.ext, `${file.name} ${textSnippet}`);
      const structured = Boolean(parsedRecord && parsedRecord.origin === '文件导入');
      const title = structured
        ? (parsedRecord.title || fn.title)
        : (parsedRecord?.title && parsedRecord.title.length >= 6 && parsedRecord.title.length <= 120 ? parsedRecord.title : fn.title);
      return {
        idx,
        file,
        ext: fn.ext,
        textSnippet,
        title: title || '',
        author: parsedRecord?.author || fn.author || '',
        year: parsedRecord?.year || fn.year || '',
        source: parsedRecord?.source || '',
        volume: parsedRecord?.volume || '',
        issue: parsedRecord?.issue || '',
        pages: parsedRecord?.pages || '',
        doi: parsedRecord?.doi || rawDoi || '',
        abstract: structured ? (parsedRecord?.abstract || '') : '',
        note: '',
        type: (parsedRecord?.type && refTypes[parsedRecord.type]) ? parsedRecord.type : inferred.type,
        material: inferred.material,
        selected: true,
        duplicate: false,
        titleFromFilename: !structured,
        scanSource: structured ? 'parsed' : 'local',
        aiDone: false,
        editedFields: new Set(),
      };
    }

    async function aiScanFilesBatch(items, signal) {
      if (!window.ZhixuAIBridge?.streamChat || !items.length) return { ok: false, reason: 'unavailable' };
      const payload = items.map(it => ({
        idx: it.idx,
        fileName: it.file.name,
        ext: it.ext,
        textSnippet: it.textSnippet || '',
        localGuess: { title: it.title, author: it.author, year: it.year, source: it.source, doi: it.doi },
      }));
      const messages = [
        {
          role: 'system',
          content: [
            '你是学术文献题录提取助手。请根据文件名与提取文本片段识别文献元数据，返回纯 JSON 数组（不要其他说明）。',
            '每个元素字段：{"idx":数字,"title":"","author":"","year":"","source":"","type":"J|D|M|C|R|S|P|N|EB|Z","material":"article|thesis|book|ancient|dataset|ownPaper|manuscript|other","doi":"","volume":"","issue":"","pages":"","abstract":""}。',
            '严禁编造或臆测：看不出来的字段必须留空 ""；文件名仅是无意义编号且无文本时 title 留空 ""；abstract 仅在原文明确给出摘要或说明时简述（<=120字），否则留空 ""。',
          ].join('\n'),
        },
        { role: 'user', content: JSON.stringify(payload) },
      ];
      let text = '';
      const res = await window.ZhixuAIBridge.streamChat({
        messages,
        signal,
        extra: { harness: 'pi' },
      });
      text = res?.text || '';
      const cleaned = text.replace(/```json|```/gi, '').trim();
      const s = cleaned.indexOf('[');
      const e = cleaned.lastIndexOf(']');
      if (s === -1 || e <= s) throw new Error('AI 返回格式非 JSON 数组');
      const arr = JSON.parse(cleaned.slice(s, e + 1));
      if (!Array.isArray(arr)) throw new Error('AI 返回结构无效');
      return { ok: true, items: arr };
    }

    function applyAiResultToItem(item, aiRow) {
      if (!aiRow || typeof aiRow !== 'object') return;
      const fields = ['title', 'author', 'year', 'source', 'volume', 'issue', 'pages', 'doi', 'abstract'];
      for (const f of fields) {
        if (item.editedFields?.has(f)) continue;
        const val = String(aiRow[f] ?? '').trim();
        if (!val) continue;
        if (f === 'year') {
          const ym = val.match(/\b(19|20)\d{2}\b/);
          if (ym && !item.year) item.year = ym[0];
          else if (ym) item.year = ym[0];
          continue;
        }
        if (f === 'title') {
          if (!item.title || item.titleFromFilename) {
            item.title = val;
            item.titleFromFilename = false;
          }
          continue;
        }
        if (!item[f]) item[f] = val;
      }
      if (!item.editedFields?.has('type') && aiRow.type && refTypes[aiRow.type]) item.type = aiRow.type;
      if (!item.editedFields?.has('material') && aiRow.material && materialTypes[aiRow.material]) item.material = aiRow.material;
      item.aiDone = true;
      item.scanSource = 'ai';
    }

    function buildPersonalRecord(data, categories) {
      const abs = String(data.abstract || '').trim();
      const note = String(data.note || '').trim();
      return {
        id: uid(),
        title: String(data.title || '').trim(),
        type: refTypes[data.type] ? data.type : 'Z',
        material: materialTypes[data.material] ? data.material : 'other',
        author: String(data.author || '').trim(),
        year: String(data.year || '').trim(),
        source: String(data.source || '').trim(),
        volume: String(data.volume || '').trim(),
        issue: String(data.issue || '').trim(),
        pages: String(data.pages || '').trim(),
        doi: String(data.doi || '').trim(),
        abstract: abs,
        note,
        origin: '个人提供',
        sourceType: 'personal',
        categories: categories.length ? [...categories] : ['uncategorized'],
        attachments: [],
        availability: abs ? 'abstract' : 'citation',
        availabilityConfirmed: true,
        addedAt: Date.now(),
        savedAt: Date.now(),
      };
    }

    function openPersonalDialog(rawOpts) {
      const opts = (rawOpts && typeof rawOpts === 'object' && !(rawOpts instanceof Event)) ? rawOpts : {};
      const { onReturn, onSaved } = opts;

      dialog(`<h2>收录我的文献</h2>
        <p class="muted">多选文件默认逐条收录，也可合并为一条。选文件后，自动预填会将文件名、题录和文字片段发给当前 AI 服务。保存时会在浏览器存储原件，网页版还会尝试上传到工作台服务器。</p>
        <form id="personal-record-form" class="form-stack" novalidate>
          <div class="personal-scan-box">
            <label>原始文件（可多选：PDF、Word、图片、数据表、扫描件等）<input type="file" id="personal-files" multiple></label>
            <div class="personal-scan-bar">
              <button type="button" class="button small" id="personal-rescan-btn" hidden>AI 重新扫描</button>
              <button type="button" class="button small" id="personal-skip-ai" hidden>跳过 AI</button>
              <span id="personal-scan-status" class="search-note" role="status">选好文件后将自动初步扫描并预填已有元数据。</span>
            </div>
            <div id="personal-intake-mode-row" class="personal-intake-mode" hidden>
              <label>多文件收录方式
                <select id="personal-intake-mode">
                  <option value="batch">按文件逐条批量收录（每个文件建 1 条独立文献）</option>
                  <option value="single">合并为同一条资料的多份附件</option>
                </select>
              </label>
            </div>
          </div>

          <div id="personal-single-fields" class="form-stack">
            <div id="personal-missing-summary" class="personal-missing-summary" hidden></div>
            <label>题名 / 资料名称（必填）<input name="title" placeholder="如：凉州贤孝唱词整理稿"></label>
            <div class="form-row">
              <label>资料性质<select name="material">${materialOptions('ancient')}</select></label>
              <label>引用类型<select name="type">${Object.entries(refTypes).map(([v, t]) => `<option value="${v}" ${v === 'Z' ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
            </div>
            <label>作者 / 整理者<input name="author"></label>
            <div class="form-row"><label>年份<input name="year"></label><label>来源 / 出处<input name="source"></label></div>
            <div class="form-row"><label>卷<input name="volume"></label><label>期<input name="issue"></label><label>页码<input name="pages"></label></div>
            <label>DOI / 编号<input name="doi"></label>
            <label>摘要或说明<textarea name="abstract" rows="3" placeholder="这份资料的背景、内容与可用性"></textarea></label>
            <label>全文内容 / 阅读笔记<textarea name="note" rows="3" placeholder="可粘贴古籍释文、数据说明、自己论文的正文或摘录"></textarea></label>
          </div>

          <div id="personal-batch-panel" class="personal-batch-panel" hidden>
            <div class="personal-batch-toolbar">
              <span id="personal-batch-summary" class="search-note"></span>
              <div class="personal-batch-actions">
                <label class="check-line"><input type="checkbox" id="personal-batch-only-missing"> 仅看缺项/待确认</label>
                <button type="button" class="button small" id="personal-batch-toggle-all">全选 / 反选</button>
              </div>
            </div>
            <div id="personal-batch-list" class="personal-batch-list"></div>
          </div>

          <label>归入分类</label>
          <div class="category-checks">${categoryCheckboxes(['uncategorized'])}</div>
          <div class="dialog-actions">
            <button class="button" type="button" id="personal-import">从文件导入题录</button>
            <button class="button" type="button" data-close>取消</button>
            <button class="button primary" id="personal-submit-btn">保存到我的文献</button>
          </div>
        </form>`);

      const form = $('personal-record-form');
      const fileInput = $('personal-files');
      const rescanBtn = $('personal-rescan-btn');
      const skipAiBtn = $('personal-skip-ai');
      const scanStatus = $('personal-scan-status');
      const modeRow = $('personal-intake-mode-row');
      const modeSel = $('personal-intake-mode');
      const singlePanel = $('personal-single-fields');
      const missingSummary = $('personal-missing-summary');
      const batchPanel = $('personal-batch-panel');
      const batchListEl = $('personal-batch-list');
      const batchSummaryEl = $('personal-batch-summary');
      const onlyMissingEl = $('personal-batch-only-missing');
      const toggleAllEl = $('personal-batch-toggle-all');
      const submitBtn = $('personal-submit-btn');

      let intakeMode = 'single';
      let scannedItems = [];
      const userEditedSingle = new Set();
      let scanAbort = null;
      let scanSeq = 0;

      $('personal-import').onclick = () => { $('dialog').close(); openImportDialog({ target: 'library' }); };
      if (onReturn) {
        $('personal-import').hidden = true;
        const back = form.querySelector('[data-close]');
        back.textContent = '返回本节';
        back.onclick = () => onReturn();
        $('dialog').addEventListener('close', () => {
          scanAbort?.abort();
          if (form.isConnected) onReturn();
        }, { once: true });
      } else {
        $('dialog').addEventListener('close', () => { scanAbort?.abort(); }, { once: true });
      }

      const checkDupAgainstLibrary = item => {
        const state = getState();
        const candidate = { title: item.title, doi: item.doi };
        if (!String(candidate.title || '').trim() && !String(candidate.doi || '').trim()) return false;
        return isDuplicate(state.library, candidate);
      };

      function updateSingleMissingHighlight() {
        const tInput = form.querySelector('[name="title"]');
        const aInput = form.querySelector('[name="author"]');
        const yInput = form.querySelector('[name="year"]');
        const titleVal = (tInput?.value || '').trim();
        const authorVal = (aInput?.value || '').trim();
        const yearVal = (yInput?.value || '').trim();
        tInput?.classList.toggle('is-missing', scannedItems.length > 0 && !titleVal);
        aInput?.classList.toggle('is-suggested-missing', scannedItems.length > 0 && !authorVal);
        yInput?.classList.toggle('is-suggested-missing', scannedItems.length > 0 && !yearVal);

        if (!scannedItems.length || intakeMode !== 'single') {
          missingSummary.hidden = true;
          return;
        }
        const filled = ['title', 'author', 'year', 'source', 'doi'].filter(k => (form.querySelector(`[name="${k}"]`)?.value || '').trim());
        const missing = [];
        if (!titleVal) missing.push('题名（必填）');
        if (!authorVal) missing.push('作者');
        if (!yearVal) missing.push('年份');
        missingSummary.hidden = false;
        missingSummary.innerHTML = `<span>已填/识别 ${filled.length} 项</span>` +
          (missing.length ? ` · <strong class="missing-warn">待补充：${escape(missing.join('、'))}</strong>` : ' · <span class="missing-ok">核心字段已完整</span>');
      }

      function applySingleFromItem(item) {
        if (!item) return;
        for (const f of ['title', 'author', 'year', 'source', 'volume', 'issue', 'pages', 'doi', 'abstract', 'material', 'type']) {
          if (userEditedSingle.has(f)) continue;
          const el = form.querySelector(`[name="${f}"]`);
          if (el) el.value = item[f] || '';
        }
        updateSingleMissingHighlight();
      }

      function syncBatchStats() {
        const selected = scannedItems.filter(it => it.selected);
        const missingTitle = selected.filter(it => !String(it.title || '').trim()).length;
        const missingMeta = selected.filter(it => !String(it.author || '').trim() || !String(it.year || '').trim()).length;
        const dupCount = scannedItems.filter(it => it.duplicate).length;
        if (batchSummaryEl) {
          batchSummaryEl.textContent = `共 ${scannedItems.length} 个文件 · 已勾选 ${selected.length} 条 · 缺题名 ${missingTitle} 条 · 待补作者/年份 ${missingMeta} 条` +
            (dupCount ? ` · 疑似重复 ${dupCount} 条` : '');
        }
        if (intakeMode === 'batch') {
          submitBtn.textContent = `批量保存到我的文献（${selected.length} 条）`;
        } else {
          submitBtn.textContent = '保存到我的文献';
        }
      }

      function statusBadgeFor(it) {
        if (it.duplicate) return '<span class="badge warn">疑似重复</span>';
        if (!it.title.trim()) return '<span class="badge danger">待补题名</span>';
        if (it.aiDone) return '<span class="badge ok">' +
          (!it.author.trim() || !it.year.trim() ? 'AI 已预填 · 可补作者/年份' : 'AI 已识别') + '</span>';
        return '<span class="badge">' + (it.scanSource === 'parsed' ? '题录解析' : '本地预填') + '</span>';
      }

      function updateBatchRow(item) {
        const row = batchListEl.querySelector('[data-batch-row="' + item.idx + '"]');
        if (!row) return;
        row.classList.toggle('is-checked', item.selected);
        row.classList.toggle('has-missing', !item.title.trim());
        row.querySelector('[data-batch-check]').checked = item.selected;
        row.querySelector('.badge').outerHTML = statusBadgeFor(item);
        for (const input of row.querySelectorAll('[data-batch-field]')) {
          const field = input.dataset.batchField;
          if (!item.editedFields.has(field)) input.value = item[field];
          if (field === 'title') input.classList.toggle('is-missing', !input.value.trim());
          if (field === 'author' || field === 'year') input.classList.toggle('is-suggested-missing', !input.value.trim());
        }
      }

      function renderBatchList() {
        const onlyMissing = Boolean(onlyMissingEl?.checked);
        const visible = scannedItems.filter(it => !onlyMissing || !String(it.title || '').trim() || !String(it.author || '').trim() || !String(it.year || '').trim());
        if (!visible.length) {
          batchListEl.innerHTML = `<p class="muted" style="padding:12px;">${onlyMissing ? '没有缺项条目，所有文件元数据已基本完整。' : '尚未选择文件。'}</p>`;
          syncBatchStats();
          return;
        }
        batchListEl.innerHTML = visible.map(it => {
          const missingTitle = !String(it.title || '').trim();
          const statusBadge = statusBadgeFor(it);
          return `<article class="personal-batch-row${it.selected ? ' is-checked' : ''}${missingTitle ? ' has-missing' : ''}" data-batch-row="${it.idx}">
            <div class="personal-batch-head">
              <label class="personal-batch-check">
                <input type="checkbox" data-batch-check="${it.idx}" ${it.selected ? 'checked' : ''}>
                <strong title="${escape(it.file.name)}">${escape(it.file.name)}</strong>
              </label>
              <span class="muted">${escape(fmtBytes(it.file.size))}</span>
              ${statusBadge}
            </div>
            <div class="personal-batch-fields">
              <label>题名（必填）<input type="text" data-batch-idx="${it.idx}" data-batch-field="title" value="${escape(it.title)}" class="${missingTitle ? 'is-missing' : ''}" placeholder="请填写文献题名"></label>
              <label>作者<input type="text" data-batch-idx="${it.idx}" data-batch-field="author" value="${escape(it.author)}" class="${!it.author ? 'is-suggested-missing' : ''}" placeholder="待补充"></label>
              <label>年份<input type="text" data-batch-idx="${it.idx}" data-batch-field="year" value="${escape(it.year)}" class="${!it.year ? 'is-suggested-missing' : ''}" placeholder="YYYY"></label>
              <label>来源/出处<input type="text" data-batch-idx="${it.idx}" data-batch-field="source" value="${escape(it.source)}" placeholder="期刊/出版社"></label>
              <label>资料性质<select data-batch-idx="${it.idx}" data-batch-field="material">${materialOptions(it.material)}</select></label>
              <label>引用类型<select data-batch-idx="${it.idx}" data-batch-field="type">${Object.entries(refTypes).map(([v, t]) => `<option value="${v}" ${it.type === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
            </div>
          </article>`;
        }).join('');
        syncBatchStats();
      }

      function syncModeUI() {
        const multi = scannedItems.length >= 2;
        modeRow.hidden = !multi;
        rescanBtn.hidden = scannedItems.length === 0;
        if (!multi) intakeMode = 'single';
        if (modeSel) modeSel.value = intakeMode;
        singlePanel.hidden = intakeMode === 'batch';
        batchPanel.hidden = intakeMode !== 'batch';
        if (intakeMode === 'batch') renderBatchList();
        else {
          updateSingleMissingHighlight();
          syncBatchStats();
        }
      }

      async function runScanWorkflow(rescan = false) {
        const files = [...(fileInput.files || [])];
        scanAbort?.abort();
        const controller = new AbortController();
        scanAbort = controller;
        const { signal } = controller;
        const seq = ++scanSeq;
        skipAiBtn.hidden = true;
        if (!rescan) {
          scannedItems = [];
          batchListEl.replaceChildren();
          onlyMissingEl.checked = false;
          for (const field of singlePanel.querySelectorAll('[name]')) {
            if (userEditedSingle.has(field.name)) continue;
            if (field.tagName === 'SELECT') field.value = field.querySelector('[selected]')?.value || field.options[0].value;
            else field.value = '';
          }
          syncModeUI();
        }
        if (!files.length) {
          scanStatus.textContent = '选好文件后将自动初步扫描并预填已有元数据。';
          submitBtn.disabled = false;
          return;
        }
        if (!rescan) {
          // A manually titled single attachment can be saved without waiting for PDF extraction.
          submitBtn.disabled = files.length > 1 || !singlePanel.querySelector('[name="title"]').value.trim();
          const items = [];
          // Limit simultaneous PDF/Word decoding and discard late results after reselection.
          for (let start = 0; start < files.length; start += 3) {
            scanStatus.textContent = `正在本地提取文件（${start + 1}–${Math.min(start + 3, files.length)} / ${files.length}）…`;
            const chunk = await Promise.all(files.slice(start, start + 3).map((file, i) => scanSingleFileLocally(file, start + i)));
            if (signal.aborted || !form.isConnected) return;
            items.push(...chunk);
          }
          scannedItems = items;
          intakeMode = files.length >= 2 ? 'batch' : 'single';
          scannedItems.forEach(it => {
            it.duplicate = checkDupAgainstLibrary(it);
            it.selected = !it.duplicate;
          });
          if (intakeMode === 'single') applySingleFromItem(scannedItems[0]);
          syncModeUI();
          submitBtn.disabled = false;
        }

        if (!window.ZhixuAIBridge?.streamChat) {
          scanStatus.textContent = `已完成 ${files.length} 个文件的本地规则预填，请核对高亮待补项。`;
          skipAiBtn.hidden = true;
          return;
        }

        skipAiBtn.hidden = false;
        const total = scannedItems.length;
        const BATCH_SIZE = 6;
        let aiUpdated = 0;
        let aiFailed = false;
        for (let start = 0; start < total; start += BATCH_SIZE) {
          if (signal.aborted || !form.isConnected) break;
          const slice = scannedItems.slice(start, start + BATCH_SIZE);
          scanStatus.textContent = `正在 AI 初步扫描识别（${start + 1}–${Math.min(start + BATCH_SIZE, total)} / ${total}）…`;
          try {
            const res = await aiScanFilesBatch(slice, signal);
            if (signal.aborted || !form.isConnected) break;
            if (!res.ok) { aiFailed = true; break; }
            for (const row of res.items) {
              const target = slice.find(it => it.idx === Number(row?.idx));
              if (target) {
                applyAiResultToItem(target, row);
                target.duplicate = checkDupAgainstLibrary(target);
                if (!target.selectionEdited) target.selected = !target.duplicate;
                if (intakeMode === 'batch') updateBatchRow(target);
                aiUpdated++;
              }
            }
            if (intakeMode === 'single') applySingleFromItem(scannedItems[0]);
            else syncBatchStats();
          } catch (err) {
            if (signal.aborted) break;
            aiFailed = true;
            break;
          }
        }
        if (seq !== scanSeq || !form.isConnected) return;
        skipAiBtn.hidden = true;
        if (signal.aborted) {
          scanStatus.textContent = '已跳过 AI 扫描，保留本地规则预填结果，可直接补充或保存。';
        } else if (aiFailed) {
          scanStatus.textContent = '已完成本地规则预填（未连接 AI 服务，请核对高亮待补字段）。';
        } else {
          scanStatus.textContent = `AI 初步扫描完成：已识别 ${aiUpdated} / ${total} 个文件，请核对或补充剩余标黄字段。`;
        }
      }

      fileInput.addEventListener('change', () => { runScanWorkflow(); });
      rescanBtn.addEventListener('click', () => { runScanWorkflow(true); });
      skipAiBtn.addEventListener('click', () => { scanAbort?.abort(); });
      modeSel?.addEventListener('change', () => {
        intakeMode = modeSel.value === 'single' ? 'single' : 'batch';
        if (intakeMode === 'single' && scannedItems[0]) applySingleFromItem(scannedItems[0]);
        syncModeUI();
      });
      onlyMissingEl?.addEventListener('change', renderBatchList);
      toggleAllEl?.addEventListener('click', () => {
        const allChecked = scannedItems.length > 0 && scannedItems.every(it => it.selected);
        scannedItems.forEach(it => { it.selected = !allChecked; it.selectionEdited = true; });
        renderBatchList();
      });

      const handleSingleEdit = e => {
        const name = e.target?.getAttribute?.('name');
        if (name) {
          userEditedSingle.add(name);
          updateSingleMissingHighlight();
        }
      };
      singlePanel.addEventListener('compositionstart', handleSingleEdit);
      singlePanel.addEventListener('input', handleSingleEdit);
      singlePanel.addEventListener('change', handleSingleEdit);

      const handleBatchEdit = e => {
        const el = e.target;
        if (el.dataset?.batchCheck !== undefined) {
          const item = scannedItems.find(it => it.idx === Number(el.dataset.batchCheck));
          if (item) {
            item.selected = el.checked;
            item.selectionEdited = true;
            el.closest('.personal-batch-row')?.classList.toggle('is-checked', el.checked);
            syncBatchStats();
          }
          return;
        }
        if (el.dataset?.batchIdx !== undefined && el.dataset?.batchField) {
          const item = scannedItems.find(it => it.idx === Number(el.dataset.batchIdx));
          const field = el.dataset.batchField;
          if (!item) return;
          item[field] = el.value;
          item.editedFields.add(field);
          if (field === 'title') {
            item.titleFromFilename = false;
            const trimmed = el.value.trim();
            el.classList.toggle('is-missing', !trimmed);
            el.closest('.personal-batch-row')?.classList.toggle('has-missing', !trimmed);
            item.duplicate = checkDupAgainstLibrary(item);
          } else if (field === 'author' || field === 'year') {
            el.classList.toggle('is-suggested-missing', !el.value.trim());
          }
          el.closest('.personal-batch-row').querySelector('.badge').outerHTML = statusBadgeFor(item);
          syncBatchStats();
        }
      };
      batchListEl.addEventListener('compositionstart', handleBatchEdit);
      batchListEl.addEventListener('input', handleBatchEdit);
      batchListEl.addEventListener('change', handleBatchEdit);

      function setSaving(saving) {
        if (saving) {
          ++scanSeq;
          scanAbort?.abort();
          skipAiBtn.hidden = true;
          scanStatus.textContent = '正在保存，请稍候…';
        } else {
          scanStatus.textContent = '资料未能收录，请检查本机存储后重试。';
        }
        submitBtn.disabled = saving;
        fileInput.disabled = saving;
        rescanBtn.disabled = saving;
        modeSel.disabled = saving;
        batchPanel.inert = singlePanel.inert = saving;
      }

      form.onsubmit = async e => {
        e.preventDefault();
        if (submitBtn.disabled) return;
        const state = getState();
        const cats = selectedCategories(form);

        if (intakeMode === 'batch' && scannedItems.length >= 2) {
          const chosen = scannedItems.filter(it => it.selected);
          if (!chosen.length) { toast('请至少勾选 1 条要收录的文献'); return; }
          const missing = chosen.find(it => !String(it.title || '').trim());
          if (missing) {
            if (onlyMissingEl) onlyMissingEl.checked = false;
            const inputEl = batchListEl.querySelector(`[data-batch-idx="${missing.idx}"][data-batch-field="title"]`);
            inputEl?.scrollIntoView({ block: 'center' });
            inputEl?.focus();
            toast('请先补充已勾选项的题名（红色高亮输入框）');
            return;
          }
          const created = [];
          const createdAttIds = [];
          const pending = [];
          let skippedDup = 0;
          const toSave = [];
          for (const it of chosen) {
            const rec = buildPersonalRecord(it, cats);
            if (isDuplicate(state.library, rec) || isDuplicate(pending, rec)) {
              skippedDup++;
              continue;
            }
            pending.push(rec);
            toSave.push({ item: it, rec });
          }
          if (!toSave.length) {
            toast('所选文献均已存在于图书馆');
            return;
          }
          setSaving(true);
          try {
            for (const { item, rec } of toSave) {
              const attId = uid();
              await FileStore.put(attId, item.file, { workId: rec.id, storageScope: 'user_private', fileName: item.file.name });
              createdAttIds.push(attId);
              rec.attachments.push({
                id: attId,
                name: item.file.name,
                type: item.file.type || '',
                size: item.file.size,
                storageScope: 'user_private',
                addedAt: Date.now(),
              });
              created.push(rec);
            }
          } catch (err) {
            for (const id of createdAttIds) await FileStore.del(id).catch(() => {});
            setSaving(false);
            scanStatus.textContent = '原始文件保存失败，本批未收录。请检查存储空间和服务连接后重试。';
            toast('原始文件保存失败：' + err.message);
            return;
          }
          const beforeLen = state.library.length;
          state.library.unshift(...created);
          if (!await saveAndWait()) {
            state.library.splice(0, state.library.length - beforeLen);
            for (const id of createdAttIds) await FileStore.del(id).catch(() => {});
            setSaving(false);
            toast('资料未能收录，请检查本机存储后重试');
            return;
          }
          setView('myLibrary');
          renderRecords();
          renderSideSources();
          renderPersonalDocs();
          if (!libraryStage.hidden) renderLibraryStage('personal');
          if (onSaved) onSaved(created[0]);
          else $('dialog').close();
          toast(skippedDup
            ? `已批量收录 ${created.length} 条文献（跳过 ${skippedDup} 条重复）`
            : `已批量收录 ${created.length} 条文献与原始文件`);
          return;
        }

        // 单条模式（兼容全部既有测试与手动录入）
        const f = new FormData(form);
        const title = String(f.get('title') || '').trim();
        if (!title) {
          form.querySelector('[name="title"]')?.classList.add('is-missing');
          form.querySelector('[name="title"]')?.focus();
          toast('题名 / 资料名称不能为空');
          return;
        }
        const rec = buildPersonalRecord({
          title,
          type: f.get('type'),
          material: f.get('material'),
          author: f.get('author'),
          year: f.get('year'),
          source: f.get('source'),
          volume: f.get('volume'),
          issue: f.get('issue'),
          pages: f.get('pages'),
          doi: f.get('doi'),
          abstract: f.get('abstract'),
          note: f.get('note'),
        }, cats);
        if (isDuplicate(state.library, rec)) { toast('图书馆中已有同题名或同 DOI 的资料'); return; }
        setSaving(true);
        let n = 0;
        try { n = await collectFiles(fileInput, rec); } catch (err) {
          for (const attachment of rec.attachments) await FileStore.del(attachment.id).catch(() => {});
          setSaving(false);
          scanStatus.textContent = '原始文件保存失败，请检查存储空间和服务连接后重试。';
          toast('原始文件保存失败：' + err.message);
          return;
        }
        state.library.unshift(rec);
        if (!await saveAndWait()) {
          state.library.shift();
          for (const attachment of rec.attachments) await FileStore.del(attachment.id).catch(() => {});
          setSaving(false);
          toast('资料未能收录，请检查本机存储后重试');
          return;
        }
        setView('myLibrary');
        renderRecords();
        renderSideSources();
        renderPersonalDocs();
        if (!libraryStage.hidden) renderLibraryStage('personal');
        if (onSaved) onSaved(rec);
        else $('dialog').close();
        toast(n ? `已收录到我的文献，含 ${n} 个原始文件` : '已收录到我的文献');
      };
    }

    function bindLibraryStageEvents() {
      if (libraryStage.dataset.delegated) return;
      libraryStage.dataset.delegated = '1';
      libraryStage.addEventListener('compositionstart', e => {
        if (e.target.id === 'library-stage-query') libraryStageComposing = true;
      });
      libraryStage.addEventListener('compositionend', e => {
        if (e.target.id === 'library-stage-query') {
          libraryStageComposing = false;
          libraryStageQuery = e.target.value;
          renderLibraryStageResults(libraryStageTab);
        }
      });
      libraryStage.addEventListener('input', e => {
        if (e.target.id === 'library-stage-query') {
          libraryStageQuery = e.target.value;
          if (!libraryStageComposing) renderLibraryStageResults(libraryStageTab);
        }
      });
      libraryStage.addEventListener('change', e => {
        if (e.target.dataset?.stageSelect) {
          const id = e.target.dataset.stageSelect;
          if (e.target.checked) selectedIds.add(id);
          else selectedIds.delete(id);
          e.target.closest('.library-stage-card')?.classList.toggle('is-selected', e.target.checked);
          syncBatchBar();
          return;
        }
        if (e.target.id === 'library-batch-export-format') {
          batchExportFormat = e.target.value || 'bib';
          return;
        }
        if (e.target.id === 'library-stage-source') { libraryStageSource = e.target.value; renderLibraryStageResults(libraryStageTab); }
        else if (e.target.id === 'library-stage-material') { libraryStageMaterial = e.target.value; renderLibraryStageResults(libraryStageTab); }
        else if (e.target.id === 'library-stage-category') { libraryStageCategory = e.target.value; renderLibraryStageResults(libraryStageTab); }
      });
      libraryStage.addEventListener('click', async e => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if(btn.id==='library-fulltext'){
          const records=getLibraryStageDataset(libraryStageTab).list;
          dialog('<h2>检索当前列表的原文</h2><div class="dialog-actions"><button class="button" data-close>关闭</button></div>');
          window.ZhixuModules.mountEvidence($('dialog-content').querySelector('.dialog-actions'),records);
          return;
        }
        if (btn.id === 'library-stage-back') { closeLibraryStage(true); return; }
        if (btn.id === 'library-stage-upload') { openPersonalDialog({ onSaved: () => { $('dialog').close(); if (!libraryStage.hidden) renderLibraryStage('personal'); } }); return; }
        if (btn.id === 'library-stage-batch-toggle') {
          batchMode = !batchMode;
          if (!batchMode) selectedIds.clear();
          renderLibraryStageResults(libraryStageTab);
          return;
        }
        if (btn.id === 'library-stage-export-quick') {
          const { list } = getLibraryStageDataset(libraryStageTab);
          const selected = list.filter(r => selectedIds.has(r.id));
          exportLibraryRecords(selected.length ? selected : list, batchExportFormat);
          return;
        }
        if (btn.id === 'library-batch-select-all') {
          const { list } = getLibraryStageDataset(libraryStageTab);
          const allSelected = list.length > 0 && list.every(r => selectedIds.has(r.id));
          if (allSelected) list.forEach(r => selectedIds.delete(r.id));
          else list.forEach(r => selectedIds.add(r.id));
          libraryStage.querySelectorAll('[data-stage-select]').forEach(cb => {
            const on = selectedIds.has(cb.dataset.stageSelect);
            cb.checked = on;
            cb.closest('.library-stage-card')?.classList.toggle('is-selected', on);
          });
          syncBatchBar(list);
          return;
        }
        if (btn.id === 'library-batch-export') {
          const { list } = getLibraryStageDataset(libraryStageTab);
          const selected = list.filter(r => selectedIds.has(r.id));
          exportLibraryRecords(selected.length ? selected : list, batchExportFormat);
          return;
        }
        if (btn.id === 'library-batch-add-project') {
          const p = current();
          if (!p) { toast('请先打开文档，再加入当前项目'); return; }
          const { list } = getLibraryStageDataset(libraryStageTab);
          const selected = list.filter(r => selectedIds.has(r.id));
          const start=p.records.length;
          let added = 0;
          selected.forEach(rec => {
            if (p.records.some(x => x.id === rec.id)) return;
            p.records.push({ ...rec, categories: [...(rec.categories || [])], origin: rec.origin || sourceInfo(rec).label + '文献库', savedAt: Date.now() });
            added++;
          });
          if (!added) { toast('所选文献均已在当前项目中'); return; }
          btn.disabled=true;
          const committed=await saveAndWait();
          btn.disabled=false;
          if(!committed){
            p.records.splice(start,added);
            toast('保存失败，未加入当前项目');
            return;
          }
          renderLibraryStage(libraryStageTab);
          renderRecords();
          renderSideSources();
          updateDocument();
          toast(`已将 ${added} 条文献加入当前项目`);
          return;
        }
        if (btn.id === 'library-batch-delete') {
          const { list } = getLibraryStageDataset(libraryStageTab);
          const selected = list.filter(r => selectedIds.has(r.id));
          confirmBatchDelete(selected);
          return;
        }
        if (btn.id === 'library-stage-search') { openBookSearch(); return; }
        if (btn.id === 'library-stage-categories') { openLibrarySettings(); return; }
        if (btn.dataset.stageTab) { selectedIds.clear(); renderLibraryStage(btn.dataset.stageTab); return; }
        if (btn.dataset.stageLayout) { libraryStageLayout = btn.dataset.stageLayout; renderLibraryStage(libraryStageTab); return; }
        const p = current();
        const state = getState();
        const tab = libraryStageTab;
        if (btn.dataset.stageRead) {
          const r = (tab === 'project' ? p?.records : state.library)?.find(x => x.id === btn.dataset.stageRead);
          if (!r) return;
          if (hasLibraryOriginalFile(r)) readRecord(r, () => openLibraryStage(tab), '返回图书馆');
          else if (tab === 'project') showRecordDetail(r.id);
          else showLibraryDetail(r.id);
          return;
        }
        if (btn.dataset.stageSplitRead) {
          const r = (tab === 'project' ? p?.records : state.library)?.find(x => x.id === btn.dataset.stageSplitRead);
          if (r) openSplitReadingForRecord(r);
          return;
        }
        if (btn.dataset.stageDetail) { showLibraryDetail(btn.dataset.stageDetail); return; }
        if (btn.dataset.stageEdit) { editLibraryRecord(btn.dataset.stageEdit); return; }
        if (btn.dataset.stageProject) { addLibraryToProject(btn.dataset.stageProject); return; }
        if (btn.dataset.stageInsert) { closeLibraryStage(true); insertFromLibrary(btn.dataset.stageInsert); return; }
        if (btn.dataset.stageProjDetail) { showRecordDetail(btn.dataset.stageProjDetail); return; }
        if (btn.dataset.stageProjEdit) { editRecord(btn.dataset.stageProjEdit); return; }
        if (btn.dataset.stageProjInsert) { closeLibraryStage(true); insertCitation(btn.dataset.stageProjInsert); return; }
      });
    }

    function renderLibraryStage(nextTab, focusId) {
      bindLibraryStageEvents();
      if (nextTab) libraryStageTab = nextTab;
      const state = getState();
      const p = current();
      if (libraryStageTab === 'project' && !p) libraryStageTab = 'all';
      const tab = libraryStageTab;
      const mineCount = state.library.filter(r => r.sourceType === 'personal').length;
      const originalsCount = state.library.filter(hasLibraryOriginalFile).length;
      const settingUpNow = isSettingUp();

      const tabButtons = [
        ['all', `全部文献（${state.library.length}）`],
        ['personal', `我上传的文献（${mineCount}）`],
        ['originals', `已收录原文（${originalsCount}）`],
        ...(p ? [['project', `当前项目文献（${(p.records || []).length}）`]] : []),
      ];
      const sourceFilterHtml = tab === 'all' ? `<select id="library-stage-source" aria-label="按来源筛选"><option value="">全部来源</option><option value="personal" ${libraryStageSource === 'personal' ? 'selected' : ''}>我上传的/个人</option><option value="catalog" ${libraryStageSource === 'catalog' ? 'selected' : ''}>在线检索</option><option value="sample" ${libraryStageSource === 'sample' ? 'selected' : ''}>示例</option></select>` : '';
      const materialFilterHtml = tab === 'personal' ? `<select id="library-stage-material" aria-label="按资料性质筛选"><option value="">全部资料性质</option>${Object.entries(materialTypes).map(([v, t]) => `<option value="${v}" ${libraryStageMaterial === v ? 'selected' : ''}>${t}</option>`).join('')}</select>` : '';
      const categoryFilterHtml = tab !== 'project' ? `<select id="library-stage-category" aria-label="按分类筛选"><option value="">全部分类</option>${state.categories.map(c => `<option value="${escape(c.id)}" ${libraryStageCategory === c.id ? 'selected' : ''}>${escape(c.name)}</option>`).join('')}</select>` : '';

      libraryStage.innerHTML = `
        <header class="library-stage-header">
          <div class="library-stage-titleblock">
            <span class="library-stage-kicker">知序图书馆 · 书架分区浏览</span>
            <h1 id="library-stage-title">图书馆</h1>
            <p class="library-stage-stats">共收录 ${state.library.length} 条题录 · 我上传的资料 ${mineCount} 份 · 含原始文件 ${originalsCount} 份</p>
          </div>
          <div class="library-stage-top-actions">
            <button type="button" class="button small" id="library-fulltext">全文检索</button>
            <button type="button" class="button small primary" id="library-stage-upload">＋ 上传 / 批量收录</button>
            <button type="button" class="button small" id="library-stage-batch-toggle" aria-pressed="${batchMode}">${batchMode ? '退出批量' : '批量管理'}</button>
            <button type="button" class="button small" id="library-stage-export-quick">导出当前</button>
            <button type="button" class="button small" id="library-stage-search">在线检索</button>
            <button type="button" class="button small" id="library-stage-categories">分类设置</button>
            <button type="button" class="button small" id="library-stage-back">${settingUpNow ? '返回立项' : '返回写作'}</button>
          </div>
        </header>
        <div class="library-stage-controls-row">
          <div class="library-stage-tabs" role="tablist" aria-label="图书馆视图分类">
            ${tabButtons.map(([id, label]) => `<button type="button" role="tab" aria-selected="${tab === id}" data-stage-tab="${id}">${label}</button>`).join('')}
          </div>
          <div class="library-stage-layout-switch" role="group" aria-label="显示模式">
            <button type="button" data-stage-layout="shelf" aria-pressed="${libraryStageLayout === 'shelf'}">书架视图</button>
            <button type="button" data-stage-layout="list" aria-pressed="${libraryStageLayout === 'list'}">列表视图</button>
          </div>
        </div>
        <div class="library-stage-toolbar">
          <label class="sr-only" for="library-stage-query">搜索图书馆文献</label>
          <input id="library-stage-query" type="search" placeholder="搜索书名、题名、作者、关键词、DOI 或上传的笔记内容…" autocomplete="off" value="${escape(libraryStageQuery)}">
          ${sourceFilterHtml}${materialFilterHtml}${categoryFilterHtml}
        </div>
        <div id="library-stage-batch-bar" class="library-batch-bar" hidden>
          <div class="library-batch-left">
            <button type="button" class="button small" id="library-batch-select-all">全选当前</button>
            <span id="library-batch-count" class="library-batch-count">已选 0 条</span>
          </div>
          <div class="library-batch-right">
            <label class="sr-only" for="library-batch-export-format">导出格式</label>
            <select id="library-batch-export-format" aria-label="导出格式">
              <option value="bib">BibTeX (.bib)</option>
              <option value="ris">RIS (.ris)</option>
              <option value="csv">CSV 表格 (.csv)</option>
              <option value="txt">参考文献文本 (.txt)</option>
              <option value="json">JSON 完整题录 (.json)</option>
            </select>
            <button type="button" class="button small" id="library-batch-export">批量导出</button>
            <button type="button" class="button small" id="library-batch-add-project">加入当前项目</button>
            <button type="button" class="button small danger" id="library-batch-delete" disabled>批量移除</button>
          </div>
        </div>
        <p class="library-stage-count"></p>
        <div class="library-stage-body"></div>
      `;
      renderLibraryStageResults(tab);

      if (focusId) {
        const el = $(focusId);
        if (el) {
          el.focus({ preventScroll: true });
          if (el.setSelectionRange) el.setSelectionRange(el.value.length, el.value.length);
        }
      }
    }

    function openLibraryStage(nextTab = 'all', opts = {}) {
      if (opts && typeof opts === 'object' && opts.batch === true) batchMode = true;
      closeReading();
      closeDocuments();
      if ($('workspace').hidden) {
        $('onboarding').hidden = true;
        $('workspace').hidden = false;
      }
      $('setup-screen').hidden = true;
      $('manuscript-content').hidden = true;
      libraryStage.hidden = false;
      $('nav-library')?.setAttribute('aria-current', 'page');
      renderLibraryStage(nextTab);
      document.querySelector('.manuscript')?.scrollTo({ top: 0 });
      getSyncStudioUiState()?.();
    }

    return {
      libraryStage,
      hasManuscriptBody,
      hasLibraryOriginalFile,
      renderLibraryStageResults,
      renderLibraryStage,
      openLibraryStage,
      closeLibraryStage,
      openPersonalDialog,
      exportLibraryRecords,
    };
  }

  window.ZhixuModules.createLibraryStage = createLibraryStage;
})();
