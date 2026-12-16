/* 写作规划桥接、大纲/章节提示与导航、引文管理、参考文献格式化、AI 写回桥与文末核查模块。
 * 通过 window.ZhixuModules.createOutlineReferences(deps) 注入依赖。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createOutlineReferences(deps) {
    const {
      $,
      uid,
      escape,
      normalizeTitle,
      recordAvailability,
      availClass,
      originLabel,
      originalAction,
      isbnValues,
      readingEntries,
      literatureSourceName,
      getState,
      current,
      save,
      toast,
      dialog,
      workspace,
      createProject,
      maxDocuments,
      isSettingUp,
      getPanel,
      getView,
      getEditorRange,
      getMobileLayout,
      FileStore,
      getStudioShell,
      getLibraryStage,
      renderLibraryStage,
      closeDocuments,
      openRealLibrary,
      openPersonalDialog,
      openSupplement,
      readRecord,
      readAttachment,
      openAttachment,
      showLibraryDetail,
      renderSideSources,
      addToLibrary,
      openMobileAssistant,
      revealAssistant,
      closeMobileAssistant,
      showPanel,
      syncJumpState,
      draftForExport,
      queueEditorSnapshot,
      importDocx,
      openFulltext,
      renderCatalogInto,
      renderGlobalLibrary,
      renderMyLibrary,
      showRecordDetail,
      editRecord,
      renderFind,
      openSplitReadingForRecord,
    } = deps;

    const headingSelector = 'h1,h2,h3,h4,h5,h6';
    const typeCodes = { J: '[J]', D: '[D]', M: '[M]', C: '[C]', R: '[R]', S: '[S]', P: '[P]', N: '[N]', Z: '[Z]' };
    const cleanHeadingText = node => String(node?.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

    function isProposal(p) {
      return p?.templateId === 'proposal-general' || (p && /课题基本信息/.test(p.html || '') && /研究内容与拟定论文大纲/.test(p.html || ''));
    }

    function plannerOutline(html, fallback = false) {
      const content = new DOMParser().parseFromString(html || '', 'text/html');
      const headings = [...content.querySelectorAll(headingSelector)];
      if (headings.length) return headings.map(h => `${'#'.repeat(Number(h.tagName[1]))} ${h.textContent.trim()}`).join('\n');
      if (!fallback) return '';
      return [...content.querySelectorAll('p,li')].map(node => node.textContent.trim()).filter(Boolean).join('\n') || content.body.textContent.trim();
    }

    function plannerSection(heading) {
      const id = heading?.dataset.planSection;
      return id ? current()?.writingPlan?.sections.find(section => section.id === id) : undefined;
    }

    function plannerNotes(section) {
      return section ? readingEntries().filter(note => !note.sample && note.kind !== 'question' && note.attachments?.[0]?.id && section.evidenceIds?.includes(note.id)) : [];
    }

    function plannerSources(section, records) {
      const keys = new Set(section?.sourceKeys || []);
      const sourceKey = window.WorkbenchWritingPlanner.sourceKey;
      return [...new Map(records.filter(record => keys.has(sourceKey(record))).map(record => [sourceKey(record), record])).values()];
    }

    function canReadPlannerSource(record) {
      return Boolean(record?.title);
    }

    let outlineEntries = [];
    let expandedChapterPrompts = new Set();
    let writingGuideProject = null;
    let lastOutlineActive = -2;
    let lastBibliographySig = '';

    const getWritingGuideProject = () => writingGuideProject;
    const setWritingGuideProject = p => { writingGuideProject = p; };
    const resetBibliographySig = () => { lastBibliographySig = ''; };

    function applyWritingPlan(target, plan, options) {
      const state = getState();
      const manuscript = document.createElement('div');
      manuscript.innerHTML = target?.html || options.initialHtml || '';
      const available = [...manuscript.querySelectorAll(headingSelector)];
      for (const section of plan.sections) {
        let heading = available.find(h => h.dataset.planSection === section.id) || available.find(h => h.textContent.trim() === section.title);
        if (heading) available.splice(available.indexOf(heading), 1);
        else {
          heading = document.createElement('h' + section.level);
          heading.textContent = section.title;
          manuscript.append(heading);
        }
        if (!heading.nextElementSibling || heading.nextElementSibling.matches(headingSelector)) {
          const paragraph = document.createElement('p');
          paragraph.append(document.createElement('br'));
          heading.after(paragraph);
        }
        heading.dataset.planSection = section.id;
        heading.dataset.chapterPrompt = [['本节问题', section.question], ['写作要点', section.task], ['待验证的创新点', section.innovation], ['待补数据', section.dataNeeds], ['待补资料', section.gaps], ['后续任务', section.nextSteps]].filter(([, value]) => value?.trim()).map(([label, value]) => `${label}：${value.trim()}`).join('\n');
      }
      const writingPlan = structuredClone(plan), title = plan.title.trim();
      const records = [...(target?.records || [])];
      const sectionSources = plan.sections.flatMap(section => plannerSources(section, [...records, ...state.library, ...plan.resources]));
      for (const source of [...plan.resources, ...sectionSources]) {
        if (!matchingSource(records, source)) records.push({ ...source, id: source.id || uid() });
      }
      if (target) {
        const previous = { title: target.title, html: target.html, records: target.records, writingPlan: target.writingPlan };
        Object.assign(target, { title, html: manuscript.innerHTML, records, writingPlan });
        if (!save()) { Object.assign(target, previous); throw Error('规划未能应用到文稿，请检查浏览器存储后重试。'); }
      } else {
        if (state.projects.length >= maxDocuments()) throw Error(`我的文档最多保存 ${maxDocuments()} 份，请先将一份文档移入回收站。`);
        const previous = state.writingPlannerDraft;
        delete state.writingPlannerDraft;
        if (!createProject({ title, prompt: plan.requirements.trim(), style: options.style, layout: options.layout, html: manuscript.innerHTML, materials: records, writingPlan })) {
          state.writingPlannerDraft = previous;
          throw Error('文档未能保存，规划草稿已保留。');
        }
      }
      $('dialog').close();
      workspace();
      setWritingGuide(true);
      const firstPlanned = outlineEntries.findIndex(({ heading }) => heading.dataset.planSection === plan.sections[0].id);
      $('outline').querySelector(`[data-outline-index="${firstPlanned}"]`)?.click();
    }

    function openWritingPlanner(target = null, options = {}) {
      const state = getState();
      const { addedSource, addedSectionId, ...reopenOptions } = options;
      const owner = target || state;
      const draftKey = target ? 'writingPlanDraft' : 'writingPlannerDraft';
      const unassigned = target && options.resumeUnassigned ? state.writingPlannerDraft : undefined;
      const canApply = () => target ? !isSettingUp() && current() === target : isSettingUp();
      window.WorkbenchWritingPlanner.open({
        escape, id: uid, dialog,
        load: () => owner[draftKey] || target?.writingPlan || unassigned,
        save(plan) {
          if (!canApply()) return false;
          const previous = owner[draftKey];
          owner[draftKey] = structuredClone(plan);
          const transferring = unassigned && state.writingPlannerDraft === unassigned;
          if (transferring) delete state.writingPlannerDraft;
          if (save()) return true;
          owner[draftKey] = previous;
          if (transferring) state.writingPlannerDraft = unassigned;
          return false;
        },
        library: () => [...(target?.records || []), ...state.library].filter(record => record.sourceType !== 'sample'),
        notes: readingEntries,
        sourceLabel: recordAvailability,
        saveSource(record) {
          if (window.workbenchChatReferences.saveLibrary(record) === 'failed') return null;
          const saved = matchingSource(state.library, record);
          if (getPanel() === 'library') renderRecords();
          return saved;
        },
        collect(sectionId) {
          const resume = record => { if (canApply()) openWritingPlanner(target, { ...reopenOptions, addedSource: record, addedSectionId: sectionId }); };
          openPersonalDialog({ onReturn: resume, onSaved: resume });
        },
        canRead: canReadPlannerSource,
        readLabel: originalAction,
        read: record => readRecord(record, () => { if (canApply()) openWritingPlanner(target, { ...reopenOptions, showResources: true }); }),
        importOutline: () => importDocx({
          onDone: html => {
            if (canApply()) openWritingPlanner(target, { ...reopenOptions, importedOutline: plannerOutline(html, true) });
          },
          onError: error => {
            const status = $('planner-status');
            if (status) status.textContent = error.message;
          },
        }),
        apply(plan) {
          if (!canApply()) throw Error('请返回原文档再确认写作规划。');
          applyWritingPlan(target, plan, options);
        },
      }, { title: target?.title === '未命名项目' ? '' : target?.title, outline: plannerOutline(target?.html), ...reopenOptions, addedSource, addedSectionId });
    }

    const evidenceScope = heading => heading?.dataset.planSection ? `plan:${heading.dataset.planSection}` :
      heading?.textContent.trim() ? `heading:${heading.textContent.trim()}` : 'document';
    const isOriginalNote = note => !note.sample && note.kind !== 'question' && note.entry?.quote?.trim() && Number.isInteger(note.entry.page) && note.entry.page > 0 && note.attachments?.[0]?.id;

    function compactCitationBoxes(boxes) {
      if (!Array.isArray(boxes) || !boxes.length) return undefined;
      return boxes.slice(0, 20).map(b => ({
        x: Math.round((Number(b.x) || 0) * 10) / 10,
        y: Math.round((Number(b.y) || 0) * 10) / 10,
        w: Math.round((Number(b.w) || 0) * 10) / 10,
        h: Math.round((Number(b.h) || 0) * 10) / 10,
      }));
    }

    function noteCitation(note, record) {
      const state = getState();
      const id = note.attachments[0].id;
      const item = record || [...(current()?.records || []), ...state.library].find(source => source.attachments?.some(attachment => attachment.id === id));
      const attachment = item?.attachments?.find(file => file.id === id) || { id, name: note.title + '.pdf', type: 'application/pdf' };
      const boxes = compactCitationBoxes(note.entry?.boxes || (note.entry?.region ? [note.entry.region] : null));
      const evidence = { text: note.entry.quote.trim().slice(0, 5000), location: `PDF 第 ${note.entry.page} 页`, attachmentId: id };
      if (boxes?.length) evidence.boxes = boxes;
      if (note.entry?.annoId) evidence.annoId = note.entry.annoId;
      return {
        record: { ...(item || { id: 'reading-source-' + id, title: note.title, type: 'Z' }), attachments: [attachment, ...(item?.attachments || []).filter(file => file.id !== id)] },
        evidence,
      };
    }

    async function hasStoredPdf(id) {
      try {
        const file = await FileStore.get(id);
        return Boolean(file?.blob && await file.blob.slice(0, 5).text() === '%PDF-');
      } catch { return false; }
    }

    window.workbenchWritingPlanEvidence = async (heading, { useProjectSources = false } = {}) => {
      const p = current(), section = plannerSection(heading);
      if (!p) return [];
      const ids = new Set([...(section?.shareEvidence ? section.evidenceIds || [] : []), ...(p?.writingEvidenceBySection?.[evidenceScope(heading)] || [])]);
      const notes = readingEntries().filter(isOriginalNote);
      const candidates = notes.filter(note => ids.has(note.id)).map(note => noteCitation(note));
      if (useProjectSources) {
        const records = new Map(p.records.map(record => [record.id, record]));
        const files = new Map(p.records.filter(record => record.sourceType !== 'sample').flatMap(record =>
          (record.attachments || []).map(file => [file.id, record])));
        for (const cite of $('editor').querySelectorAll('[data-cite][data-verify="checked"]:not([data-evidence-stale])')) {
          const record = records.get(cite.dataset.cite);
          const { evidenceQuote: text, evidenceLocation: location, evidenceAttachment: attachmentId } = cite.dataset;
          if (hasProof(cite,record) && text?.trim() && /^PDF 第 [1-9]\d* 页/.test(location || '') && record?.attachments?.some(file => file.id === attachmentId)) {
            candidates.push({ record, evidence: { text, location, attachmentId } });
          }
        }
        for (const note of notes) {
          const record = files.get(note.attachments[0].id);
          if (record && !ids.has(note.id)) candidates.push(noteCitation(note, record));
        }
      }
      const selected = [], seen = new Set(), pdfs = new Map();
      for (const { record, evidence } of candidates) {
        if (record.sourceType === 'sample' || /示例/.test(record.origin || '')) continue;
        const { attachmentId, location, text } = evidence;
        const identity = JSON.stringify([attachmentId, location, text.slice(0, 750)]);
        if (seen.has(identity)) continue;
        seen.add(identity);
        if (!pdfs.has(attachmentId)) pdfs.set(attachmentId, hasStoredPdf(attachmentId));
        if (await pdfs.get(attachmentId)) selected.push({ ...record, writingEvidence: { ...evidence, text: text.slice(0, 750) } });
        if (selected.length === 4) break;
      }
      return current() === p ? selected : [];
    };

    function openCitationNotes(notes, selected, onConfirm, { max = 4, read, sources = [], onBrowse, onSearch } = {}) {
      dialog(`<h2>选择原文证据</h2><p>勾选能支撑本段论点的原文。引用会保留摘录和页码。</p>
        ${notes.length ? notes.map((note, index) => `<label class="source-choice"><input type="checkbox" data-citation-note="${index}" ${selected.includes(note.id) ? 'checked' : ''}><span>${escape(note.title)} · 第 ${note.entry.page} 页<small>${escape(note.entry.quote.slice(0, 240))}</small></span></label>`).join('') : onSearch ? '<p>本地暂无摘录。可让 AI 检索并筛选本节相关文献。</p>' : '<p>请先下载或上传原始 PDF，到「文献精读」收藏能支撑论点的摘录，再返回引用。</p>'}
        ${sources.length ? `<div class="chapter-evidence"><strong>获取本节资料的原文</strong>${sources.map((source, index) => `<button type="button" class="text-button" data-citation-source="${index}">${escape(source.title)} · ${escape(recordAvailability(source))}</button>`).join('')}</div>` : ''}
        <p id="citation-note-status" role="status"></p><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button><button type="button" class="button" id="citation-library">打开图书馆</button>${onSearch ? '<button type="button" class="button" id="citation-ai-search">AI 检索文献</button>' : ''}${notes.length ? '<button type="button" class="button primary" id="citation-note-confirm">使用所选证据</button>' : ''}</div>`);
      $('citation-library').onclick = () => { $('dialog').close(); onBrowse?.(); openRealLibrary('libraryAll', true); };
      if (onSearch) $('citation-ai-search').onclick = () => { $('dialog').close(); onSearch(); };
      if (read) {
        $('citation-library').textContent = '获取或阅读原文';
        $('citation-library').onclick = read;
      }
      $('dialog-content').querySelectorAll('[data-citation-source]').forEach(button => button.onclick = () => readRecord(sources[Number(button.dataset.citationSource)]));
      if ($('citation-note-confirm')) $('citation-note-confirm').onclick = () => {
        const chosen = [...$('dialog-content').querySelectorAll('[data-citation-note]:checked')].map(input => notes[Number(input.dataset.citationNote)]);
        if (!chosen.length || chosen.length > max) { $('citation-note-status').textContent = max === 1 ? '请选择一条原文摘录。' : '请选择 1 到 4 条原文摘录。'; return; }
        onConfirm(chosen);
      };
    }

    window.workbenchSelectWritingEvidence = async (heading, onSelected, onBrowse, onSearch) => {
      const state = getState();
      const p = current(), scope = evidenceScope(heading);
      if (!p) return;
      const sources = plannerSources(plannerSection(heading), [...p.records, ...state.library]).filter(canReadPlannerSource);
      const available = await Promise.all(readingEntries().filter(isOriginalNote).map(async note => await hasStoredPdf(note.attachments[0].id) ? note : null));
      if (current() !== p) return;
      openCitationNotes(available.filter(Boolean), p.writingEvidenceBySection?.[scope] || [], notes => {
        if (current() !== p) return;
        const previous = p.writingEvidenceBySection;
        p.writingEvidenceBySection = { ...previous, [scope]: notes.map(note => note.id) };
        if (!save()) { p.writingEvidenceBySection = previous; return; }
        $('dialog').close();
        onSelected();
      }, { sources, onBrowse, onSearch });
    };

    const editorToolbar = document.querySelector('.editor-control-bar');
    const documentBar = document.querySelector('.document-bar');
    if (editorToolbar && documentBar) {
      const guideLayout = new ResizeObserver(() => {
        const sheet = editorToolbar.closest('.manuscript');
        if (!sheet) return;
        const barHeight = documentBar.offsetHeight;
        sheet.style.setProperty('--document-bar-height', `${barHeight}px`);
        sheet.style.setProperty('--writing-guide-top', `${barHeight + editorToolbar.offsetHeight + 10}px`);
      });
      guideLayout.observe(editorToolbar);
      guideLayout.observe(documentBar);
    }

    function setWritingGuide(open) {
      if (open) setPaperReviewPanel(false);
      $('writing-guide').hidden = !open;
      $('toggle-writing-guide').setAttribute('aria-expanded', String(open));
    }
    function setPaperReviewPanel(open) {
      if (open) setWritingGuide(false);
      $('paper-review-panel').hidden = !open;
      $('toggle-paper-review').setAttribute('aria-expanded', String(open));
    }
    $('toggle-paper-review').onclick = () => {
      const pEl = $('paper-review-panel');
      setPaperReviewPanel(pEl.hidden);
      if (!pEl.hidden && getComputedStyle(pEl).position !== 'sticky') pEl.scrollIntoView({ block: 'start' });
    };
    $('close-paper-review').onclick = () => {
      setPaperReviewPanel(false);
      $('toggle-paper-review').focus({ preventScroll: true });
    };

    function setDocumentPrompt(open) {
      $('document-prompt-box').hidden = !open;
      $('toggle-document-prompt').setAttribute('aria-expanded', String(open));
    }
    $('toggle-writing-guide').onclick = () => {
      const guide = $('writing-guide');
      setWritingGuide(guide.hidden);
      if (!guide.hidden && editorToolbar && getComputedStyle(guide).position !== 'sticky' &&
        guide.getBoundingClientRect().top < editorToolbar.getBoundingClientRect().bottom) {
        guide.scrollIntoView({ block: 'start' });
      }
    };
    $('close-writing-guide').onclick = () => {
      setWritingGuide(false);
      $('toggle-writing-guide').focus({ preventScroll: true });
    };
    $('toggle-document-prompt').onclick = () => setDocumentPrompt($('document-prompt-box').hidden);
    $('open-writing-planner').onclick = () => { if (current()) openWritingPlanner(current()); };
    $('document-prompt').oninput = event => {
      const project = current();
      if (!project || project !== writingGuideProject) return;
      project.prompt = event.target.value;
      save();
    };

    function updateOutlineSelection() {
      const selection = getEditorRange();
      let active = -1;
      if (selection && $('editor').contains(selection.startContainer)) {
        const cursor = selection.cloneRange();
        cursor.collapse(true);
        active = outlineEntries.findLastIndex(({ heading }) => cursor.comparePoint(heading, 0) <= 0);
      }
      const selVal = active < 0 ? '' : String(active);
      if (active === lastOutlineActive && $('manuscript-section-select').value === selVal) return;
      lastOutlineActive = active;
      $('outline').querySelectorAll('.outline-button').forEach((button, index) => {
        const target = index === active ? 'location' : null;
        const cur = button.getAttribute('aria-current');
        if (target && cur !== target) button.setAttribute('aria-current', target);
        else if (!target && cur !== null) button.removeAttribute('aria-current');
      });
      if ($('manuscript-section-select').value !== selVal) $('manuscript-section-select').value = selVal;
      const prevDis = active <= 0;
      const nextDis = active >= outlineEntries.length - 1;
      if ($('manuscript-previous-section').disabled !== prevDis) $('manuscript-previous-section').disabled = prevDis;
      if ($('manuscript-next-section').disabled !== nextDis) $('manuscript-next-section').disabled = nextDis;
    }

    function updateWritingOutline(editor) {
      const entries = Array.from(editor.querySelectorAll(headingSelector))
        .filter(heading => !heading.closest('table,[contenteditable="false"],.flow-ghost'))
        .map(heading => ({
          heading,
          level: Number(heading.tagName[1]),
          title: cleanHeadingText(heading),
        }))
        .filter(entry => entry.title.length > 0);
      if ($('outline').hasChildNodes() && entries.length === outlineEntries.length && entries.every(({ heading, title, level }, i) =>
        heading === outlineEntries[i].heading && title === outlineEntries[i].title && level === outlineEntries[i].level)) return;

      outlineEntries = entries;
      $('manuscript-section-nav').hidden = !entries.length;
      const firstLevel = entries.length ? Math.min(...entries.map(({ level }) => level)) : 2;
      $('manuscript-section-select').innerHTML = '<option value="">选择小节</option>' + entries.map(({ title, level }, i) => {
        const depth = Math.min(3, level - firstLevel);
        const prefix = depth ? `${'　'.repeat(depth)}└ ` : '';
        return `<option value="${i}">${i + 1} / ${entries.length} · ${prefix}${escape(title)}</option>`;
      }).join('');
      expandedChapterPrompts = new Set(entries.map(({ heading }) => heading).filter(heading => expandedChapterPrompts.has(heading)));
      $('outline').innerHTML = entries.length ? entries.map(({ heading, title, level }, i) => {
        const open = expandedChapterPrompts.has(heading);
        const label = escape(title);
        const depth = Math.min(3, level - firstLevel);
        return `<div class="chapter-guide-entry" data-heading-level="${level}" data-depth="${depth}" style="--chapter-depth:${depth}">
          <div class="chapter-guide-row">
            <button type="button" class="outline-button" data-outline-index="${i}" title="${label}">${label}</button>
            <button type="button" class="chapter-guide-toggle" data-prompt-index="${i}" aria-label="章节提示：${label}" aria-expanded="${open}" aria-controls="chapter-guide-${i}"><span class="ui-icon icon-chevron-right" aria-hidden="true"></span></button>
          </div>
          <div id="chapter-guide-${i}" ${open ? '' : 'hidden'}><textarea class="chapter-prompt" id="chapter-prompt-${i}" data-prompt-field="${i}" aria-label="${label}的写作提示" rows="3" placeholder="记录本节要写的内容…">\n${escape(heading.dataset.chapterPrompt || '')}</textarea></div>
        </div>`;
      }).join('') : '<p class="outline-empty">在正文中添加标题后，即可填写章节提示。</p>';
      lastOutlineActive = -2;
      updateOutlineSelection();
    }

    function setSectionPrompt(index, expanded) {
      const { heading } = outlineEntries[index];
      if (expanded) expandedChapterPrompts.add(heading);
      else expandedChapterPrompts.delete(heading);
      $('outline').querySelector(`[data-prompt-index="${index}"]`).setAttribute('aria-expanded', String(expanded));
      $(`chapter-guide-${index}`).hidden = !expanded;
    }

    function goToManuscriptSection(index, body = true) {
      const entry = outlineEntries[index];
      if (!entry) return;
      if (plannerSection(entry.heading)) setSectionPrompt(index, true);
      const editor = $('editor');
      editor.focus({ preventScroll: true });
      const cursor = document.createRange();
      const paragraph = entry.heading.nextElementSibling;
      if (body && paragraph && !paragraph.matches(headingSelector)) cursor.selectNodeContents(paragraph);
      else if (body) cursor.setStartAfter(entry.heading);
      else cursor.selectNodeContents(entry.heading);
      cursor.collapse(true);
      const selected = window.getSelection();
      selected.removeAllRanges();
      selected.addRange(cursor);
      entry.heading.scrollIntoView({ block: 'center', behavior: 'instant' });
    }

    $('outline').addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      const { outlineIndex, promptIndex } = button.dataset;
      const entry = outlineEntries[Number(outlineIndex ?? promptIndex)];
      if (!entry) return;
      if (promptIndex !== undefined) { setSectionPrompt(Number(promptIndex), !expandedChapterPrompts.has(entry.heading)); return; }
      goToManuscriptSection(Number(outlineIndex), Boolean(plannerSection(entry.heading)));
    });

    const manuscriptSectionPicker = $('manuscript-section-select');
    manuscriptSectionPicker.onchange = () => { if (manuscriptSectionPicker.value !== '') goToManuscriptSection(Number(manuscriptSectionPicker.value)); };
    $('manuscript-previous-section').onclick = () => goToManuscriptSection(Number(manuscriptSectionPicker.value) - 1);
    $('manuscript-next-section').onclick = () => goToManuscriptSection(manuscriptSectionPicker.value === '' ? 0 : Number(manuscriptSectionPicker.value) + 1);

    $('outline').addEventListener('input', event => {
      const entry = outlineEntries[Number(event.target.dataset.promptField)];
      const project = current();
      const editor = $('editor');
      if (!project || project !== writingGuideProject || !entry || !editor.contains(entry.heading)) return;
      if (event.target.value) entry.heading.dataset.chapterPrompt = event.target.value;
      else delete entry.heading.dataset.chapterPrompt;
      if (editor.querySelector('.flow-ghost')) {
        const manuscript = editor.cloneNode(true);
        manuscript.querySelectorAll('.flow-ghost').forEach(ghost => ghost.remove());
        project.html = manuscript.innerHTML;
      } else {
        project.html = editor.innerHTML;
        queueEditorSnapshot();
      }
      save();
    });

    const verified=new WeakMap();
    const proofKey=d=>JSON.stringify([d.cite,d.evidenceHash,d.evidenceAttachment,d.evidenceLocation,d.evidenceQuote,d.evidenceClaim]);
    const hasProof=(cite,r)=>{
      const d=cite.dataset;
      return d.verify==='checked' && !d.evidenceStale && !!d.evidenceClaim?.trim() && !!d.evidenceHash &&
        r?.attachments?.some(a=>a.id===d.evidenceAttachment) && verified.get(cite)===proofKey(d);
    };
    window.ZhixuModules.isCheckedCitation=cite=>hasProof(cite,current()?.records.find(r=>r.id===cite.dataset.cite));
    function validateCitation(cite,record){
      const d=cite.dataset;
      if(d.verify!=='checked' || hasProof(cite,record))return;
      if(d.evidenceStale || !d.evidenceHash || !d.evidenceClaim?.trim() || !record?.attachments?.some(a=>a.id===d.evidenceAttachment)){
        d.verify='exists';
        if(d.evidenceQuote)d.evidenceStale='1';
        return;
      }
      const key=proofKey(d);
      if(verified.get(cite)==='pending'+key)return;
      verified.set(cite,'pending'+key);
      const valid=()=>cite.isConnected && proofKey(d)===key && verified.get(cite)==='pending'+key;
      import('./fulltext-index.js').then(m=>m.verify(record,d.evidenceAttachment,d.evidenceLocation,d.evidenceQuote,d.evidenceHash))
        .then(()=>{if(valid())verified.set(cite,key)},()=>{
          if(valid()){d.verify='exists';d.evidenceStale='1';verified.delete(cite)}
        }).finally(()=>{
          if(cite.isConnected){
            resetBibliographySig();updateDocument();
            window.dispatchEvent(new Event('zhixu-verified'));
          }
        });
    }
    window.addEventListener('zhixu-file-changed',e=>{
      for(const cite of $('editor').querySelectorAll('[data-evidence-hash]')){
        if(cite.dataset.evidenceAttachment===e.detail){verified.delete(cite);validateCitation(cite,current()?.records.find(r=>r.id===cite.dataset.cite))}
      }
    });
    function mountEvidence(target,records,cite){
      const root=document.createElement('section');
      root.className='detail-section evidence-index';
      target.before(root);
      root.textContent='正在读取索引…';
      const ready=import('./fulltext-index.js').then(m=>{
        if(!root.isConnected)return;
        m.mount(root,records,{cite,read:(record,location)=>{
          $('dialog').close();
          if(!/^PDF /.test(location.location))openAttachment(location.attachmentId,false,undefined,location);
          else readRecord(record,undefined,undefined,location);
        },checked:id=>[...$('editor').querySelectorAll('[data-cite]')].some(c=>
          (!cite || c===cite) && c.dataset.evidenceAttachment===id &&
          hasProof(c,current()?.records.find(r=>r.id===c.dataset.cite)))});
      }).catch(()=>{root.textContent='全文索引不可用，请刷新后重试。'});
      return ready;
    }
    window.ZhixuModules.mountEvidence=mountEvidence;

    function manuscriptReferences(project, content) {
      const byId = new Map();
      const records = new Map(project.records.map(record => [record.id, record]));
      const confirmed=content===$('editor')?null:new Set([...$('editor').querySelectorAll('[data-cite]')]
        .filter(c=>hasProof(c,records.get(c.dataset.cite))).map(c=>proofKey(c.dataset)));
      for (const cite of content.querySelectorAll('[data-cite]')) {
        const id = cite.dataset.cite;
        if (!byId.has(id)) byId.set(id, { number: byId.size + 1, record: records.get(id), citations: [], pending: [] });
        const entry = byId.get(id);
        entry.citations.push(cite);
        if(content===$('editor'))validateCitation(cite,entry.record);
        if(content===$('editor')?!hasProof(cite,entry.record):
          (cite.dataset.verify!=='checked'||cite.dataset.evidenceStale||!confirmed.has(proofKey(cite.dataset))))entry.pending.push(cite);
      }
      return [...byId.values()];
    }

    function citationAuthor(record, narrative) {
      const names = String(record?.author || '').split(/[;；、\n]+/).map(name => name.trim()).filter(Boolean);
      const surnames = names.map(name => name.split(/,\s*/)[0]);
      const first = surnames[0] || '';
      if (!first || first === '作者待补充') return '';
      const chinese = /[\u3400-\u9fff]/.test(first);
      if (surnames.length === 2) return surnames.join(chinese ? (narrative ? '和' : '、') : (narrative ? ' and ' : ' & '));
      return surnames.length > 2 ? first + (chinese ? '等' : ' et al.') : first;
    }

    function citationStyle() {
      const p = current();
      return (p && p.style) || 'GB/T 7714';
    }

    function sourceLink(value) {
      try {
        const url = new URL(value);
        return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
      } catch { return ''; }
    }

    function reference(r, style) {
      const fmt = style || citationStyle();
      const author = r.author || (r.editor ? r.editor + (fmt === 'APA 7th' ? ' (Ed.)' : ' 编') : '作者待补充');
      const title = r.title || '题名待补充';
      const year = r.year ? String(r.year).trim() : '';
      const source = r.source ? String(r.source).trim() : '';
      const doi = r.doi ? String(r.doi).trim().replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '') : '';
      const volume = r.volume ? String(r.volume).trim() : '';
      const issue = r.issue ? String(r.issue).trim() : '';
      const pages = String(r.pages ?? r.page ?? '').trim();
      const edition = String(r.edition || '').trim();
      if (r.type === 'M' && r.kind === 'chapter' && r.containerTitle) {
        const book = [r.containerTitle, edition].filter(Boolean).join(', ');
        return fmt === 'APA 7th'
          ? [`${author} (${year || 'n.d.'}). ${title}.`, `In ${book}${pages ? ' (pp. ' + pages + ')' : ''}.`, source && source + '.', doi && 'https://doi.org/' + doi].filter(Boolean).join(' ')
          : [`${author}. ${title}[M]//${book}.`, [source, year].filter(Boolean).join(', ') + (pages ? ': ' + pages : ''), doi && ' DOI:' + doi + '.'].filter(Boolean).join(' ');
      }
      if (r.type === 'M' && edition) {
        return fmt === 'APA 7th'
          ? [`${author} (${year || 'n.d.'}). ${title} (${edition}).`, source && source + '.', doi && 'https://doi.org/' + doi].filter(Boolean).join(' ')
          : [`${author}. ${title}[M]. ${edition}.`, [source, year].filter(Boolean).join(', '), doi && 'DOI:' + doi + '.'].filter(Boolean).join(' ');
      }
      if (r.type === 'EB') {
        const url = sourceLink(r.url);
        return fmt === 'APA 7th'
          ? [`${author} (${year || 'n.d.'}). ${title}.`, source, url].filter(Boolean).join(' ')
          : [`${author}. ${title}[EB/OL].`, source, year, url].filter(Boolean).join(' ');
      }
      if (fmt === 'APA 7th') {
        let s = `${author} (${year || '年份待补充'}). ${title}.`;
        let details = source;
        if (volume) details += (details ? ', ' : '') + volume;
        if (issue) details += `(${issue})`;
        if (pages) details += (details ? ', ' : '') + pages;
        if (details) s += ` ${details}.`;
        if (doi) s += ` https://doi.org/${doi}`;
        return s;
      }
      const code = typeCodes[r.type] || '[J]';
      let s = `${author}. ${title}${code}.`;
      let details = source;
      if (year) details += (details ? ', ' : '') + year;
      if (volume) details += (details ? ', ' : '') + volume;
      if (issue) details += `(${issue})`;
      if (pages) details += (details ? ': ' : '') + pages;
      if (details) s += ` ${details}.`;
      if (doi) s += ` DOI:${doi}.`;
      return s;
    }

    function updateDocument() {
      const p = current();
      if (!p) return;
      const editor = $('editor');
      $('character-count').textContent = (editor.textContent || '').replace(/\s/g, '').length + ' 字';
      updateWritingOutline(editor);
      const entries = manuscriptReferences(p, editor);
      const bibliography = entries.filter(entry => entry.record);
      const bibSig = [
        p.id,
        p.style || '',
        (p.records || []).length,
        JSON.stringify(p.writingFollowups || []),
        JSON.stringify(p.referenceLeads || []),
        ...entries.map(({ record, number, citations }) => `${number}:${record ? (record.id + '|' + record.title + '|' + record.author + '|' + record.year + '|' + record.source + '|' + record.pages + '|' + record.doi + '|' + record.verification) : 'MISSING'}:${citations.map(c => `${c.dataset.cite || ''}/${c.dataset.verify || ''}/${c.dataset.evidenceStale || ''}/${c.dataset.citeForm || ''}/${c.textContent || ''}`).join(',')}`),
      ].join('\u0001');
      if (bibSig !== lastBibliographySig || $('references').childElementCount !== bibliography.length || $('references-empty').hidden !== (bibliography.length > 0)) {
        lastBibliographySig = bibSig;
        $('references').innerHTML = bibliography.map(({ number, record }) => `<li id="reference-entry-${number}" tabindex="-1">[${number}] ${escape(reference(record, p.style))}</li>`).join('');
        $('references-empty').hidden = bibliography.length > 0;
        for (const { record, number, citations } of entries) {
          for (const cite of citations) {
            if (!record) cite.dataset.verify = 'exists';
            cite.dataset.citeNumber = String(number);
            const narrative = cite.dataset.citeForm === 'narrative';
            const author = citationAuthor(record, narrative);
            if (record && p.style === 'APA 7th' && author && record.year) {
              cite.textContent = narrative ? `${author} (${record.year})` : `(${author}, ${record.year})`;
            } else cite.textContent = (narrative ? author : '') + `[${number}]`;
            cite.tabIndex = 0;
            cite.contentEditable = 'false';
            cite.setAttribute('role', 'button');
            cite.setAttribute('aria-haspopup', 'dialog');
            cite.setAttribute('aria-label', record ? `引用 ${number}，${record.title}` : `引用 ${number}，题录缺失`);
            cite.classList.remove('cite-exists', 'cite-viewed', 'cite-checked');
            if (record) cite.removeAttribute('title');
            else cite.title = '引用题录缺失，请核对';
          }
        }
        renderReferenceFollowups(p, entries);
      }
    }

    function recordDoi(record) {
      return String(record.doi || '').trim().toLowerCase()
        .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');
    }

    function conflictingDoi(records, record) {
      const doi = recordDoi(record);
      if (!doi || !['J', 'D'].includes(record.type)) return [];
      const title = normalizeTitle(record.title), author = normalizeTitle(record.author);
      const journal = normalizeTitle(record.source);
      if (!title || !author || !record.year) return [];
      const conflicts = new Map();
      for (const item of records) {
        const other = recordDoi(item);
        if (!other || other === doi || item.type !== record.type || String(item.year) !== String(record.year)) continue;
        if (normalizeTitle(item.title) !== title || normalizeTitle(item.author) !== author) continue;
        if (journal && item.source && normalizeTitle(item.source) !== journal) continue;
        conflicts.set(other, item);
      }
      return [...conflicts.values()];
    }

    function makeDoiConflictNote(record, conflicts) {
      const note = document.createElement('p');
      note.className = 'doi-conflict-note';
      const ids = [record, ...conflicts].map(item => {
        const source = literatureSourceName(item);
        return source ? `${source} ${item.doi}` : item.doi;
      });
      note.textContent = '同题名、作者和年份的记录有不同 DOI，引用前请核对出版方。' + ids.join(' · ');
      return note;
    }

    function matchingSource(records, record) {
      return records.find(item => {
        if (item.id && item.id === record.id) return true;
        const itemDoi = recordDoi(item), incomingDoi = recordDoi(record);
        const sameDoi = Boolean(itemDoi && incomingDoi && itemDoi === incomingDoi);
        if (item.pmid && record.pmid) return item.pmid === record.pmid && (!itemDoi || !incomingDoi || sameDoi);
        if (item.catalogHint === 'zlibrary' || record.catalogHint === 'zlibrary') {
          if (item.type !== 'M' || record.type !== 'M') return false;
          if ((item.kind === 'chapter') !== (record.kind === 'chapter')) return false;
          if (sameDoi) return true;
          if (item.doi && record.doi) return false;
          if (item.kind !== 'chapter') {
            const existingIsbns = isbnValues(item.isbn), incomingIsbns = isbnValues(record.isbn);
            if (existingIsbns.length && incomingIsbns.length) return existingIsbns.some(isbn => incomingIsbns.includes(isbn));
          }
          const sameDetails = ['title', 'author', 'year', 'source', 'edition', 'containerTitle', 'pages']
            .every(field => normalizeTitle(item[field]) === normalizeTitle(record[field]));
          const bothImported = item.catalogHint === 'zlibrary' && record.catalogHint === 'zlibrary';
          return sameDetails && (bothImported || Boolean(item.author && item.year && item.source));
        }
        if (item.type === 'M' && record.type === 'M') {
          if (sameDoi) return true;
          if ((item.kind === 'chapter') !== (record.kind === 'chapter') && (item.kind && record.kind)) return false;
          if (item.kind !== 'chapter' && record.kind !== 'chapter') {
            const existingIsbns = isbnValues(item.isbn), incomingIsbns = isbnValues(record.isbn);
            if (existingIsbns.length && incomingIsbns.length) return existingIsbns.some(isbn => incomingIsbns.includes(isbn));
            if (item.edition && record.edition && item.edition !== record.edition) return false;
          }
        }
        if (item.docId && record.docId) return item.docId === record.docId || sameDoi;
        if (sameDoi) return true;
        if (itemDoi && incomingDoi) return false;
        if (item.type && record.type && item.type !== record.type) return false;
        const existing = sourceLink(item.url), incoming = sourceLink(record.url);
        if (existing && incoming && existing.split('#')[0] === incoming.split('#')[0]) return true;
        if (item.type === 'EB' || record.type === 'EB') return false;
        if (item.url && record.url && item.provider === record.provider) return false;
        if (item.source && record.source && normalizeTitle(item.source) !== normalizeTitle(record.source)) return false;
        return Boolean(record.title && item.author && item.year
          && ['title', 'author', 'year'].every(field => normalizeTitle(item[field]) === normalizeTitle(record[field])));
      });
    }

    function withWanfangMetadata(item, record) {
      if (record.provider !== 'wanfang') return item;
      const metadata = { provider: 'wanfang' };
      for (const field of ['docId', 'sourceId', 'collection']) {
        if (record[field] && (!item[field] || item.provider !== 'wanfang')) metadata[field] = record[field];
      }
      for (const field of ['abstract', 'doi', 'volume', 'issue', 'page', 'pages', 'issn', 'cn']) {
        if (!item[field] && record[field]) metadata[field] = record[field];
      }
      if (record.hasFulltext) metadata.hasFulltext = true;
      return Object.keys(metadata).some(field => item[field] !== metadata[field]) ? { ...item, ...metadata } : item;
    }

    function withSourceMetadata(item, record) {
      const next = {};
      if (record.pmid || record.discipline === 'medicine') next.discipline = 'medicine';
      if (next.discipline && (!item.pmid || !record.pmid || item.pmid === record.pmid)) {
        for (const field of ['pmid', 'pmcid', 'fulltextUrl', 'doi', 'abstract']) {
          if (!item[field] && record[field]) next[field] = record[field];
        }
        if (record.medicalXml && (!item.pmcid || item.pmcid === record.pmcid)) next.medicalXml = true;
      }
      if (!item.provider && record.provider) next.provider = record.provider;
      const refs = [...(item.sourceRefs || [item]), ...(record.sourceRefs || [record])]
        .filter(source => source.provider)
        .map(({ provider, sourceId, url }) => ({ provider, sourceId, url }));
      const unique = [...new Map(refs.map(source => [`${source.provider}:${source.sourceId || source.url || ''}`, source])).values()];
      if (unique.length > 1 && JSON.stringify(item.sourceRefs) !== JSON.stringify(unique)) next.sourceRefs = unique;
      return Object.keys(next).some(field => item[field] !== next[field]) ? { ...item, ...next } : item;
    }

    function renderRecords() {
      const state = getState();
      const view = getView();
      const libraryStage = getLibraryStage();
      if (libraryStage && !libraryStage.hidden) renderLibraryStage();
      const p = current();
      $('library-count').textContent = p?.records?.length || 0;
      if ($('library-all-count')) $('library-all-count').textContent = state.library.length;
      if ($('my-library-count')) $('my-library-count').textContent = state.library.filter(r => r.sourceType === 'personal').length;
      document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
      $('search-panel').hidden = view !== 'catalog';
      if (view === 'catalog') { renderCatalogInto('record-list'); return; }
      if (view === 'libraryAll') { renderGlobalLibrary(); return; }
      if (view === 'myLibrary') { renderMyLibrary(); return; }
      if (!p) { $('record-list').innerHTML = '<p class="record-empty">选择文档后可查看该文档的引用；也可打开整个图书馆。</p>'; return; }
      $('record-list').innerHTML = p.records.length ? p.records.map(r => `<article class="record"><h3>${escape(r.title)}</h3><p class="meta">${escape(r.author || '作者待补充')} · ${escape(r.year || '年份待补充')}</p><div class="record-status"><span class="badge ${recordAvailability(r) === '全文状态待确认' ? 'citation-only' : availClass(r.availability)}">${recordAvailability(r)}</span>${r.origin ? `<span class="badge sample-import">${escape(originLabel(r.origin))}</span>` : ''}</div><div class="record-actions"><button class="button small" data-insert="${r.id}">插入引用</button><button type="button" class="button small" data-project-read="${escape(r.id)}">${originalAction(r)}</button><button class="button small" data-detail="${r.id}">查看题录</button><button class="button small" data-edit="${r.id}">编辑</button></div></article>`).join('') : '<p class="record-empty">还没有文献。可手动录入、导入题录，或从「检索」或「我的文献」加入。</p>';
      $('record-list').querySelectorAll('[data-project-read]').forEach(button => button.onclick = () => {
        const record = p.records.find(item => item.id === button.dataset.projectRead);
        if (record) readRecord(record);
      });
      document.querySelectorAll('[data-insert]').forEach(b => b.onclick = () => insertCitation(b.dataset.insert));
      document.querySelectorAll('[data-detail]').forEach(b => b.onclick = () => showRecordDetail(b.dataset.detail));
      document.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editRecord(b.dataset.edit));
    }

    function insertCitation(id) {
      const state = getState();
      const selection = getEditorRange();
      const p = current(), editor = $('editor');
      const record = p?.records.find(item => item.id === id);
      if (!record) return;
      if (record.sourceType === 'sample' || String(record.origin || '').includes('示例')) {
        toast('这是示例题录，仅供演示，不能插入正文引用。请先用真实文献替换。');
        return;
      }
      const saved = matchingSource(state.library, record);
      const attachments = [...(record.attachments || []), ...(saved?.attachments || [])];
      const ids = new Set(attachments.map(file => file.id));
      const notes = readingEntries().filter(note => isOriginalNote(note) && ids.has(note.attachments[0].id));
      const range = selection && editor.contains(selection.startContainer) ? selection.cloneRange() : document.createRange();
      if (!editor.contains(range.startContainer)) range.selectNodeContents(editor);
      range.collapse(false);
      openCitationNotes(notes, [], async ([note]) => {
        const confirm = $('citation-note-confirm'), status = $('citation-note-status');
        if (!confirm || confirm.disabled) return;
        confirm.disabled = true;
        if (!await hasStoredPdf(note.attachments[0].id)) {
          if (confirm.isConnected) { status.textContent = '找不到对应原始 PDF，请重新收录后再引用。'; confirm.disabled = false; }
          return;
        }
        if (!confirm.isConnected || current() !== p || !editor.contains(range.startContainer)) return;
        if (insertChatParts([noteCitation(note, record)], range, '已插入带原文证据的引用')) $('dialog').close();
        else { status.textContent = '引用未保存，请重试。'; confirm.disabled = false; }
      }, { max: 1, read: () => readRecord({ ...record, attachments }) });
    }

    function reviewCitation(cite, r) {
      const state = getState();
      const st = cite.dataset.verify==='checked'&&!hasProof(cite,r)?'exists':cite.dataset.verify||'exists';
      const { verifyLevels } = window.ZhixuUtils;
      const levels = Object.entries(verifyLevels).map(([v, label]) => `<label class="verify-option"><input type="radio" name="verify-level" value="${v}" ${st === v ? 'checked' : ''}><span>${label}</span></label>`).join('');
      dialog(`<h2>引用资料与核验</h2>${r ? `<p>${escape(reference(r))}</p>` : '<p class="muted">找不到对应题录，请检查该引用。</p>'}<div class="detail-section"><h3>核验状态</h3><p class="muted">系统核对原文位置和摘录。请判断原文是否支持这处论点。</p><div class="verify-options">${levels}</div></div>${r ? `<div class="detail-section form-stack"><h3>这处引用的证据记录</h3>${cite.dataset.evidenceStale ? '随题录变更，原记录需重新核对。' : ''}<label>正文论点<textarea id="cite-claim" rows="2" maxlength="2000" placeholder="记录正文中需要支持的观点">${escape(cite.dataset.evidenceClaim || '')}</textarea></label><label>原文摘录<textarea id="cite-quote" rows="3" maxlength="5000" placeholder="摘录有权使用的原文">${escape(cite.dataset.evidenceQuote || '')}</textarea></label><label>原文位置<input id="cite-location" maxlength="500" placeholder="例如：PDF 第 5 页、章节或段落" value="${escape(cite.dataset.evidenceLocation || '')}"></label><label>核对说明（可选）<textarea id="cite-evidence-note" rows="2" maxlength="2000">${escape(cite.dataset.evidenceNote || '')}</textarea></label><p id="cite-evidence-status" role="status"></p></div>` : ''}<div class="dialog-actions"><button class="button" data-close>关闭</button>${r ? '<button class="button" id="cite-read">阅读原文</button><button class="button primary" id="verify-save">保存记录</button>' : ''}</div>`);
      const evidenceReady=r && mountEvidence($('cite-claim').closest('.detail-section'),[r],cite);
      if (r) {
        const content = $('dialog-content');
        if (r.provider === 'wanfang' || (r.docId && r.sourceId)) {
          const source = document.createElement('p');
          source.className = 'muted';
          source.textContent = '万方数据库 · 文献编号 ' + (r.sourceId || r.docId || r.id);
          content.querySelector('h2').after(source);
        }
        if (r.abstract) {
          const summary = document.createElement('details'), heading = document.createElement('summary'), abstract = document.createElement('p');
          heading.textContent = '文献摘要';
          abstract.textContent = r.abstract;
          summary.append(heading, abstract);
          content.querySelector('.detail-section').before(summary);
        }
        const keep = document.createElement('button');
        keep.type = 'button';
        keep.className = 'button';
        keep.textContent = matchingSource(state.library, r) ? '已在图书馆' : '保存到图书馆';
        keep.onclick = () => {
          const result = window.workbenchChatReferences.saveLibrary(r);
          if (result === 'failed') {
            $('cite-evidence-status').textContent = '收录失败，请检查浏览器存储空间。';
            return;
          }
          keep.textContent = '已在图书馆';
          $('cite-evidence-status').textContent = result === 'saved' ? '文献题录已保存到图书馆。' : '图书馆已有这条文献。';
          window.dispatchEvent(new Event('workbench-chat-library-saved'));
        };
        $('cite-read').before(keep);
        const onlineEvidence = !cite.dataset.evidenceStale && sourceLink(cite.dataset.evidenceUrl);
        if (onlineEvidence && !r.attachments?.length) {
          $('cite-quote').readOnly = true;
          $('cite-location').readOnly = true;
        }
        if (cite.dataset.evidenceKind === 'abstract') {
          $('cite-quote').closest('label').firstChild.nodeValue = '摘要摘录';
          $('cite-location').closest('label').firstChild.nodeValue = '证据位置';
        }
        if (onlineEvidence) $('cite-read').textContent = cite.dataset.evidenceKind === 'abstract' ? '查看摘要来源' : '阅读开放 PDF';
        $('cite-read').onclick = () => {
          if (onlineEvidence) { window.open(onlineEvidence, '_blank', 'noopener,noreferrer'); return; }
          readRecord(r, undefined, undefined, {
            attachmentId: cite.dataset.evidenceAttachment,
            location: $('cite-location').value,
            quote: $('cite-quote').value,
            boxes: cite.dataset.evidenceBoxes || '',
            annoId: cite.dataset.evidenceAnno || '',
          });
        };
      }
      if (r) {
        const area = document.createElement('section'); area.className = 'detail-section form-stack';
        const h = document.createElement('h3'); h.textContent = 'AI 原文审对';
        const info = document.createElement('p'); info.className = 'muted'; info.textContent = '选择已收录的 PDF，自动读取并将提取文字及本处正文发送给千问和 DeepSeek；不会自动修改正文。';
        const select = document.createElement('select'); select.setAttribute('aria-label', '选择审对的 PDF 原文');
        const pdfs = (r.attachments || []).filter(a => /\.pdf$/i.test(a.name || '') || a.type === 'application/pdf');
        const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = pdfs.length ? '请选择 PDF 原文' : '没有已收录的 PDF 原文'; select.append(placeholder);
        pdfs.forEach(a => { const o = document.createElement('option'); o.value = a.id; o.textContent = a.name || 'PDF 原文'; select.append(o); });
        const run = document.createElement('button'); run.type = 'button'; run.className = 'button'; run.textContent = '审对原文'; run.disabled = !pdfs.length;
        const result = document.createElement('p'); result.setAttribute('role', 'status');
        function showReview(data) {
          const labels = { supports: '可能支持', contradicts: '可能不符', insufficient: '证据不足', unconfirmed: '无法确认' };
          result.textContent = `${labels[data.status] || '无法确认'}：${data.reason || ''}${(data.evidence || []).map(x => `\n${x.model} · ${x.location || '位置待确认'}：${x.quote}`).join('')}${data.coverage?.ocr ? '\n原文包含 OCR 识别文字。' : ''}`;
        }
        try {
          if (cite.dataset.aiReview) {
            const saved = JSON.parse(cite.dataset.aiReview), part = cite.closest('p,li,div')?.cloneNode(true);
            part?.querySelectorAll('[data-cite]').forEach(n => n.remove());
            const now = (part?.textContent || '').trim().slice(0, 2000);
            showReview(saved);
            if (cite.dataset.aiReviewStale || saved.claim !== now || !pdfs.some(a => a.id === saved.attachmentId)) result.textContent += '\n正文或附件已变化，结果已过期，请重新审对。';
          }
        } catch {}
        area.append(h, info, select, run, result);
        $('dialog-content').querySelector('.dialog-actions').before(area);
        run.onclick = async () => {
          const id = select.value, a = pdfs.find(x => x.id === id);
          if (!a) { result.textContent = '请先选择已收录的 PDF 原文。'; return; }
          const pid = current()?.id, snapshot = $('editor').innerHTML, part = cite.closest('p,li,div')?.cloneNode(true);
          part?.querySelectorAll('[data-cite]').forEach(n => n.remove());
          const claim = (part?.textContent || '').trim().slice(0, 2000);
          if (claim.length < 5) { result.textContent = '引用附近正文不足，请先补充论点。'; return; }
          run.disabled = true;
          result.textContent = '正在读取原文并审对，请稍候…';
          try {
            const f = await FileStore.get(id);
            if (!f?.blob) throw Error('本地附件不存在，请重新收录。');
            if (f.blob.size > 5 * 1024 * 1024) throw Error('PDF 超过 5 MB 的当前处理上限。');
            const data = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(Error('读取附件失败'));
              reader.readAsDataURL(f.blob);
            });
            const response = await fetch('/api/ai/citation-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim, pdf: String(data).split(',')[1] || '' }) });
            const reviewed = await response.json();
            if (!response.ok) throw Error(reviewed.error || '审对失败。');
            if (current()?.id !== pid || $('editor').innerHTML !== snapshot || !cite.isConnected || !$('dialog-content').contains(area)) throw Error('文档或正文已变化，结果未保存，请重新审对。');
            const previous = cite.dataset.aiReview, previousStale = cite.dataset.aiReviewStale;
            delete cite.dataset.aiReviewStale;
            cite.dataset.aiReview = JSON.stringify({ ...reviewed, claim, attachmentId: id });
            const oldHtml = current().html;
            current().html = $('editor').innerHTML;
            if (!await deps.saveAndWait()) {
              if (previous === undefined) delete cite.dataset.aiReview; else cite.dataset.aiReview = previous;
              if (previousStale !== undefined) cite.dataset.aiReviewStale = previousStale;
              current().html = oldHtml;
              throw Error('保存失败，审对结果未保存。');
            }
            showReview(reviewed);
          } catch (err) {
            if (area.isConnected) result.textContent = err.message || '审对失败。';
          } finally { run.disabled = false; }
        };
      }
      if (r && $('verify-save')) $('verify-save').onclick = async event => {
        const button=event.currentTarget, status=$('cite-evidence-status');
        if(button.disabled)return;
        const project=current(), snapshot=$('editor').innerHTML;
        const v=$('dialog-content').querySelector('input[name=verify-level]:checked')?.value||'exists';
        const claim=$('cite-claim').value.trim(), quote=$('cite-quote').value.trim(), location=$('cite-location').value.trim(), note=$('cite-evidence-note').value.trim();
        let proof;
        button.disabled=true;
        try{
          if(v==='checked'){
            if(!claim||!quote||!location)throw Error('请填写正文论点、原文摘录和原文位置。');
            status.textContent='正在核对原件与页码…';
            await evidenceReady;
            const id=$('evidence-source')?.value;
            const index=await import('./fulltext-index.js');
            proof={...await index.verify(r,id,location,quote),id};
            if(id!==$('evidence-source')?.value || claim!==$('cite-claim').value.trim() || quote!==$('cite-quote').value.trim() ||
                location!==$('cite-location').value.trim() || v!==$('dialog-content').querySelector('input[name=verify-level]:checked')?.value)
              throw Error('核对内容已变化，请重新保存。');
          }
          if(!button.isConnected || !$('dialog').open || current()!==project || !cite.isConnected || snapshot!==$('editor').innerHTML)
            throw Error('正文已变化，请重新打开引用。');
          const before=[...cite.attributes].map(a=>[a.name,a.value]), oldHtml=project.html;
          const d=cite.dataset;
          if(proof && (proof.id!==d.evidenceAttachment || quote!==d.evidenceQuote || proof.location!==d.evidenceLocation)){
            for(const key of ['evidenceAnno','evidenceBoxes','evidenceKind','evidenceUrl'])delete d[key];
          }
          Object.assign(d,{verify:v,evidenceClaim:claim,evidenceQuote:quote,evidenceLocation:proof?.location||location,
            evidenceNote:note,evidenceUpdated:new Date().toISOString()});
          if(proof){
            d.evidenceAttachment=proof.id;d.evidenceHash=proof.hash;
            delete d.evidenceStale;
            verified.set(cite,proofKey(d));
          }else delete d.evidenceHash;
          updateDocument();
          project.html=$('editor').innerHTML;
          if(!await deps.saveAndWait()){
            for(const a of [...cite.attributes])cite.removeAttribute(a.name);
            for(const [name,value] of before)cite.setAttribute(name,value);
            project.html=oldHtml;
            updateDocument();
            throw Error('保存失败，请检查浏览器存储后重试。');
          }
          if(button.isConnected)$('dialog').close();
          window.dispatchEvent(new Event('zhixu-verified'));
          toast(proof?'已核对证据':'引用记录已保存');
        }catch(e){status.textContent=e.message||'未能核对，请重新选择原文。'}
        finally{button.disabled=false;}
      };
    }

    function openCitation(cite, pin = true) {
      const r = current()?.records.find(record => record.id === cite.dataset.cite);
      if (r && window.openWorkbenchManuscriptCitation && typeof HTMLElement.prototype.showPopover === 'function') {
        window.openWorkbenchManuscriptCitation(cite, r, {
          pin,
          review: () => reviewCitation(cite, r),
          edit: () => editRecord(r.id, cite),
          toggle: () => {
            const project = current(), before = cite.dataset.citeForm, oldHtml = project.html;
            cite.dataset.citeForm = before === 'narrative' ? 'parenthetical' : 'narrative';
            updateDocument(); project.html = $('editor').innerHTML;
            if (save()) { queueEditorSnapshot(); return true; }
            if (before) cite.dataset.citeForm = before;
            else delete cite.dataset.citeForm;
            project.html = oldHtml; updateDocument(); return false;
          },
          locate: () => {
            const entry = $('reference-entry-' + cite.dataset.citeNumber);
            entry?.scrollIntoView({ block: 'center' });
            entry?.focus({ preventScroll: true });
          },
          readWorkbench: () => {
            if (document.querySelector('.manuscript')?.classList.contains('reading-split')) {
              openSplitReadingForRecord(r, cite);
              return;
            }
            readRecord(r, undefined, undefined, {
              attachmentId: cite.dataset.evidenceAttachment,
              location: cite.dataset.citeLocator ?? (!cite.dataset.evidenceStale ? cite.dataset.evidenceLocation : '') ?? '',
              quote: cite.dataset.evidenceQuote || '',
              boxes: cite.dataset.evidenceBoxes || '',
              annoId: cite.dataset.evidenceAnno || '',
            });
          },
          lookup: r.sourceId && r.collection ? async () => {
            const response = await fetch('/api/wf/detail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.sourceId, collection: r.collection }) });
            const data = await response.json();
            if (!response.ok || !data.ok || data.mode !== 'live') throw Error('暂时无法查询期刊编号。');
            const added = {};
            for (const field of ['issn', 'cn', 'volume', 'issue']) if (!r[field] && data.record?.[field]) added[field] = data.record[field];
            const project = current();
            if (!cite.isConnected || !project?.records.includes(r)) return {};
            const previous = { ...r }; Object.assign(r, added);
            if (Object.keys(added).length && !save()) {
              for (const field of Object.keys(added)) { if (Object.hasOwn(previous, field)) r[field] = previous[field]; else delete r[field]; }
              throw Error('刊号查询成功，但未能保存。');
            }
            if (Object.keys(added).length) updateDocument();
            return added;
          } : null,
        });
      } else if (pin) reviewCitation(cite, r);
    }

    $('editor').addEventListener('click', event => {
      const cite = event.target.closest('[data-cite]');
      if (cite) openCitation(cite);
    });
    $('editor').addEventListener('keydown', event => {
      if (!event.target.matches('[data-cite]') || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      openCitation(event.target);
    });

    const evidenceText = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    function writingSourceUrl(record) {
      const doi = recordDoi(record);
      if (/^10\.\d{4,9}\/[^\s<>"']+$/i.test(doi)) return 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
      if (record.provider === 'wanfang' && /^[\w.-]+$/.test(record.sourceId || '') && ['D', 'J'].includes(record.type)) {
        const key = record.sourceId.replace(/^(?:Periodical|Thesis)_/i, '');
        return `https://d.wanfangdata.com.cn/${record.type === 'D' ? 'thesis' : 'periodical'}/${encodeURIComponent(key)}`;
      }
      return sourceLink(record.url);
    }
    function validCitationEvidence(record, locator) {
      if (!locator?.text?.trim() || record.sourceType === 'sample' || /示例/.test(record.origin || '')) return false;
      if (locator.kind === 'abstract') return ['wanfang', 'openalex', 'pubmed', 'doab'].includes(record.provider) &&
        locator.location === '文献摘要' && Boolean(writingSourceUrl(record)) && evidenceText(record.abstract).includes(locator.text);
      if (locator.kind === 'online-pdf') return record.provider === 'openalex' &&
        /^https:\/\/openalex\.org\/W\d+$/.test(record.sourceId || '') && sourceLink(locator.url).startsWith('https://') && /^开放 PDF 第 [1-9]\d* 页$/.test(locator.location);
      return /^PDF 第 [1-9]\d* 页/.test(locator.location) && record.attachments?.some(file => file.id === locator.attachmentId);
    }
    window.workbenchWritingEvidence = { text: evidenceText, url: writingSourceUrl, valid: validCitationEvidence };

    function hasCitationEvidence(parts) {
      return parts.every(({ record, excerpt, evidence }) => !record || validCitationEvidence(record, excerpt || evidence));
    }

    function chatPartsFragment(parts, records) {
      const state = getState();
      const fragment = document.createDocumentFragment();
      for (const { record, text, excerpt, evidence } of parts) {
        if (text) {
          text.split('\n').forEach((line, index) => {
            if (index) fragment.append(document.createElement('br'));
            if (line) fragment.append(document.createTextNode(line));
          });
        }
        if (!record) continue;
        const saved = matchingSource(state.library, record);
        const existing = matchingSource(records, record);
        const item = withWanfangMetadata(existing
          ? { ...record, ...existing }
          : { ...record, ...saved, id: saved?.id || record.id || uid(), savedAt: Date.now() }, record);
        if (evidence?.kind === 'abstract' && !evidenceText(item.abstract).includes(evidence.text)) item.abstract = record.abstract;
        item.attachments = [...new Map([...(record.attachments || []), ...(saved?.attachments || []), ...(existing?.attachments || [])].map(file => [file.id, file])).values()];
        if (existing) records[records.indexOf(existing)] = item;
        else records.push(item);
        const cite = document.createElement('span');
        cite.dataset.cite = item.id;
        cite.contentEditable = 'false';
        cite.tabIndex = 0;
        cite.setAttribute('role', 'button');
        cite.textContent = '[引用]';
        const locator = excerpt || evidence;
        if (locator) {
          cite.dataset.evidenceQuote = locator.text;
          cite.dataset.evidenceLocation = locator.location;
          if (locator.attachmentId) cite.dataset.evidenceAttachment = locator.attachmentId;
          if (locator.kind) cite.dataset.evidenceKind = locator.kind;
          if (Array.isArray(locator.boxes) && locator.boxes.length) {
            const encoded = JSON.stringify(locator.boxes);
            if (encoded.length <= 2000) cite.dataset.evidenceBoxes = encoded;
          }
          if (locator.annoId) cite.dataset.evidenceAnno = String(locator.annoId);
          const url = sourceLink(locator.url);
          if (url) cite.dataset.evidenceUrl = url;
        }
        if (excerpt) fragment.append(document.createTextNode('“' + excerpt.text + '”'));
        fragment.append(cite);
      }
      return fragment;
    }

    let writeback,loadingWriteback;
    window.workbenchPrepareAIUndo=async()=>{
      loadingWriteback ||= import('./ai-writeback.js').then(m=>m.createWriteback({
        editor:$('editor'),current,save:deps.saveAndWait,update:updateDocument,toast,getState,capture:deps.captureEditorSnapshot,
        after(){renderSideSources();if(getPanel()==='library')renderRecords()}
      }));
      writeback=await loadingWriteback;
    };
    window.workbenchTrackAIWrite=(project,prior)=>writeback?.track(project,prior);
    async function applyAI(mutate,preview){
      const p=current(),editor=$('editor');
      const html=editor.innerHTML;
      try{
        if(!writeback)await window.workbenchPrepareAIUndo();
        if(p!==current()||html!==editor.innerHTML)return false;
        return await writeback.apply(mutate,preview);
      }catch{loadingWriteback=null;toast('未能打开写回工具，请重试。');return false}
    }
    window.workbenchApplyAI=applyAI;
    window.workbenchRefreshAIUndo=()=>writeback?.sync();
    window.workbenchUndoAI=()=>writeback?.revert();
    async function insertReply(parts,range,followups=[],previewed=false){
      const p=current(),editor=$('editor');
      if(!p||!range||!editor.contains(range.commonAncestorContainer)||!hasCitationEvidence(parts))return false;
      const target=range.cloneRange();
      const text=parts.map(part=>(part.text||'')+(part.record?'〔'+part.record.title+'〕':'')).join('');
      if(!text.trim())return false;
      let last;
      const ok=await applyAI(project=>{
        const records=[...project.records];
        const fragment=chatPartsFragment(parts,records);
        last=fragment.lastChild;
        if(!last||!editor.contains(target.commonAncestorContainer))throw Error('选段已变化');
        project.records=records;
        if(followups.length)project.writingFollowups=mergeWritingFollowups(project.writingFollowups,followups);
        target.deleteContents();
        target.insertNode(fragment);
      },previewed?null:{range:target,old:target.toString(),text});
      if(ok&&last?.isConnected&&p===current()){
        if(getMobileLayout().matches&&!$('workspace-assistant').inert)closeMobileAssistant(false);
        editor.focus({preventScroll:true});
        target.setStartAfter(last);target.collapse(true);
        const caret=window.getSelection();caret.removeAllRanges();caret.addRange(target);
      }
      return ok;
    }

    function insertChatParts(parts, range, message, followups = [], { revealCite = false } = {}) {
      const mobileLayout = getMobileLayout();
      const studioShell = getStudioShell();
      const panel = getPanel();
      const p = current(), editor = $('editor');
      if (!p || !range || !editor.contains(range.startContainer)) return false;
      if (!hasCitationEvidence(parts)) {
        toast('无法定位引用所用的证据，请重新检索或选择本地摘录。');
        return false;
      }
      const previousHtml = editor.innerHTML, previousStored = p.html, previousRecords = p.records, previousFollowups = p.writingFollowups;
      const records = [...previousRecords], fragment = chatPartsFragment(parts, records);
      const insertedCites = revealCite ? [...fragment.querySelectorAll('[data-cite]')] : [];
      const last = fragment.lastChild;
      if (!last) return false;
      p.records = records;
      if (followups.length) p.writingFollowups = mergeWritingFollowups(previousFollowups, followups);
      range.insertNode(fragment);
      updateDocument();
      p.html = editor.innerHTML;
      if (!save()) {
        p.records = previousRecords;
        p.writingFollowups = previousFollowups;
        p.html = previousStored;
        editor.innerHTML = previousHtml;
        updateDocument();
        return false;
      }
      if (mobileLayout.matches && !$('workspace-assistant').inert) closeMobileAssistant(false);
      editor.focus({ preventScroll: true });
      const revealNode = insertedCites.at(-1);
      if (revealCite && revealNode?.isConnected) {
        const selRange = document.createRange();
        selRange.selectNode(revealNode);
        const caret = window.getSelection();
        caret.removeAllRanges();
        caret.addRange(selRange);
        revealNode.scrollIntoView({ block: 'center', inline: 'nearest' });
        revealNode.classList.add('cite-just-inserted');
        setTimeout(() => revealNode.classList.remove('cite-just-inserted'), 1800);
        studioShell?.commitEditorView?.();
      } else {
        range.setStartAfter(last);
        range.collapse(true);
        const caret = window.getSelection();
        caret.removeAllRanges();
        caret.addRange(range);
      }
      queueEditorSnapshot();
      if (panel === 'library') renderRecords();
      renderSideSources();
      toast(message);
      return true;
    }

    function blankOutlineHeadings(content, sections) {
      const headings = [];
      for (const node of content.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) continue;
        if (node.nodeType !== Node.ELEMENT_NODE) return null;
        if (node.matches(headingSelector)) headings.push(node);
        else if (!node.matches('p,div,br') || node.textContent.trim() || node.querySelector(':not(br)')) return null;
      }
      return headings.length === sections.length && headings.length && headings.every((heading, index) =>
        heading.textContent.trim() === sections[index].title && Number(heading.tagName[1]) === sections[index].level
      ) ? headings : null;
    }

    window.workbenchCanFillOutline = (source, sections, snapshot) => current() === source && !isSettingUp() &&
      source.html === snapshot && Boolean(blankOutlineHeadings(draftForExport(), sections));

    window.workbenchSaveGeneratedDraft = async ({ source, title, kind, sections, paperOutline, followups, fillCurrent = false, snapshot }) => {
      if (current() !== source || isSettingUp()) throw Error('当前文稿已切换，请回到原文稿后重新生成。');
      if (!sections.every(section => hasCitationEvidence(section.parts))) throw Error('草稿的引用缺少可核对的原文摘录。');
      if (fillCurrent) {
        const content = draftForExport();
        const headings = kind === 'paper' && source.html === snapshot && blankOutlineHeadings(content, sections);
        if (!headings) throw Error('大纲或正文已变化，请另存为新文稿，避免覆盖当前内容。');
        const records = [...source.records];
        headings.forEach((heading, index) => {
          const next = heading.nextElementSibling;
          const paragraph = next?.tagName === 'P' ? next : document.createElement('p');
          paragraph.replaceChildren(chatPartsFragment(sections[index].parts, records));
          if (paragraph !== next) heading.after(paragraph);
        });
        const ok=await applyAI(project=>{
          $('editor').innerHTML=content.innerHTML;
          Object.assign(project,{records,paperOutline,writingFollowups:mergeWritingFollowups(project.writingFollowups,followups)});
        });
        if(!ok)throw Error('未能写入当前文稿，草稿仍可在预览中查看。');
        $('editor').focus({preventScroll:true});
        return;
      }
      const content = document.createElement('div'), records = [...source.records];
      for (const section of sections) {
        const heading = document.createElement('h' + section.level), paragraph = document.createElement('p');
        heading.textContent = section.title;
        if (section.task) heading.dataset.chapterPrompt = section.task;
        paragraph.append(chatPartsFragment(section.parts, records));
        content.append(heading, paragraph);
      }
      if (!createProject({ title, mode: kind === 'proposal' ? 'proposal-general' : 'paper-from-proposal', prompt: source.prompt || paperOutline.question, style: source.style, layout: source.layout, html: content.innerHTML, materials: records, paperOutline, writingFollowups: mergeWritingFollowups([], followups) })) {
        throw Error('未能另存文稿，请检查文稿数量和浏览器存储空间。');
      }
      closeDocuments();
      workspace();
      $('editor').focus({ preventScroll: true });
    };

    window.workbenchChatReferences = {
      openCitation,
      findLibrary(record) { return matchingSource(getState().library, record); },
      saveLibrary(record) {
        const state = getState();
        const saved = matchingSource(state.library, record);
        if (saved) {
          const updated = withWanfangMetadata(withSourceMetadata(saved, record), record);
          if (updated === saved) return 'existing';
          const index = state.library.indexOf(saved);
          state.library[index] = updated;
          if (!save()) {
            state.library[index] = saved;
            return 'failed';
          }
        } else if (!addToLibrary(record, 'catalog')) return 'failed';
        $('library-all-count').textContent = state.library.length;
        renderSideSources();
        return saved ? 'existing' : 'saved';
      },
      readArchivedHtml(id) { return openAttachment(id, false); },
      async getPdf(attachment) {
        const file = await FileStore.get(attachment.id);
        if (!file?.blob) throw Error('找不到原文附件，请重新收录。');
        return file.blob;
      },
      async saveOriginal(record, blob, format = 'pdf') {
        const state = getState();
        const panel = getPanel();
        const html = format === 'html' && record.provider === 'wanfang' && blob.type.split(';')[0] === 'text/html';
        const xml = format === 'xml' && record.medicalXml && blob.type.split(';')[0] === 'application/xml';
        if (!html && !xml && await blob.slice(0, 5).text() !== '%PDF-') throw Error('文件无法识别为 PDF，请重新选择原始文件。');
        const originalFormat = html ? 'html' : xml ? 'xml' : 'pdf';
        const storageScope = (record.provider === 'wanfang' || record.sourceType === 'personal') ? 'user_private' : 'shared_oa';
        const name = (record.title || '文献原文').replace(/[\\/:*?"<>|]/g, '_').slice(0, 100) + '.' + originalFormat;
        const attachment = { id: uid(), name, type: html ? 'text/html' : xml ? 'application/xml' : 'application/pdf', size: blob.size, originalFormat, storageScope };
        await FileStore.put(attachment.id, new File([blob], name, { type: attachment.type }), { workId: record.id, storageScope, fileFormat: originalFormat, sourceUrl: record.fulltextUrl || record.url || '' });
        const saved = matchingSource(state.library, record);
        const index = saved ? state.library.indexOf(saved) : -1;
        if (saved) state.library[index] = { ...withWanfangMetadata(withSourceMetadata(saved, record), record), attachments: [...(saved.attachments || []), attachment] };
        const ok = saved ? save() : addToLibrary({ ...record, attachments: [...(record.attachments || []), attachment] }, record.sourceType || 'catalog');
        if (!ok) {
          if (saved) state.library[index] = saved;
          await FileStore.del(attachment.id).catch(() => {});
          throw Error('无法将原文保存到图书馆。');
        }
        renderSideSources();
        if (panel === 'library') renderRecords();
        if (!$('find-panel').hidden) renderFind();
        return { attachment, record: matchingSource(state.library, record) };
      },
      async getFulltext(record, signal) {
        return openFulltext(record.docId, record.title, 'chat-reader', signal, undefined, record);
      },
      showReader() {
        const mobileLayout = getMobileLayout();
        if (mobileLayout.matches) openMobileAssistant();
        else revealAssistant();
        showPanel('chat-reader');
        $('panel-back-chat').focus({ preventScroll: true });
      },
      resetReader() {
        if (getPanel() === 'chat-reader') showPanel('assistant');
        else syncJumpState();
      },
      insertReference(record, range, excerpt) {
        return insertChatParts([{ record, excerpt }], range, excerpt ? '已插入原文摘录与引用' : '已插入文献引用');
      },
      insertReply,
    };

    const draftGapMarker = /[【［\[]\s*(来源核对|信息补充|事实核对|题录线索|待补文献|待补充|待核实)\s*(?:[：:]\s*([^】］\]\n]+))?\s*[】］\]]/g;
    const followupLabels = { 来源核对: '来源核对', 信息补充: '信息补充', 事实核对: '事实核对', 题录线索: '题录线索（待核对）', 待补文献: '来源核对', 待补充: '信息补充', 待核实: '事实核对' };
    const isLiteratureFollowup = item => ['来源核对', '题录线索', '待补文献'].includes(item.label);
    window.workbenchIsLiteratureFollowup = isLiteratureFollowup;

    function draftGaps(text) {
      return Array.from(text.matchAll(draftGapMarker), match => {
        const [token, label, description] = match;
        const before = text.slice(Math.max(0, match.index - 72), match.index);
        const after = text.slice(match.index + token.length, match.index + token.length + 72);
        const next = after.replace(draftGapMarker, '').split(/[。！？\n]/, 1)[0].trim();
        const previous = before.replace(draftGapMarker, '').split(/[。！？\n]/).at(-1).trim();
        return { label, detail: description?.trim() || previous || next || '' };
      });
    }

    window.workbenchSplitWritingDraft = value => {
      const separator = '<<<文末说明>>>';
      const boundary = value.indexOf(separator);
      const body = boundary < 0 ? value : value.slice(0, boundary);
      const footer = boundary < 0 ? '' : value.slice(boundary + separator.length);
      return { body: body.replace(draftGapMarker, '').trim(), followups: [...draftGaps(body), ...draftGaps(footer)] };
    };

    function mergeWritingFollowups(existing, added) {
      const unique = new Map();
      for (const item of [...(Array.isArray(existing) ? existing : []), ...added]) {
        if (!Object.hasOwn(followupLabels, item?.label)) continue;
        const key = JSON.stringify([item.section, followupLabels[item.label], item.detail]);
        unique.set(key, item);
      }
      return [...unique.values()];
    }

    function followupLookup(item, project) {
      const state = getState();
      if (!item.detail || !isLiteratureFollowup(item)) return {};
      const doi = item.detail.match(/\b10\.\d{4,9}\/[^\s，。；）】>]+/i)?.[0]?.replace(/[.,;)]+$/, '');
      const isbn = item.detail.match(/ISBN(?:-1[03])?\s*[:：]?\s*([\dXx -]{10,20})/i)?.[1]?.trim();
      const digits = isbnValues(isbn)[0];
      const record = (doi || digits) ? [...project.records, ...state.library].find(candidate => candidate.sourceType !== 'sample' && (
        doi ? String(candidate.doi || '').toLowerCase() === doi.toLowerCase() : isbnValues(candidate.isbn).includes(digits)
      )) : undefined;
      return { query: (doi || isbn || item.detail).slice(0, 250), scope: isbn && !doi ? 'openlibrary' : 'papers', record };
    }

    function manuscriptChecks(project, entries, followups) {
      const notes = [], literature = [];
      const cited = entries.filter(entry => entry.pending.length).map(entry => {
        const { number, record, pending } = entry;
        return {
          heading: record ? `[${number}] ${reference(record, project.style)}` : `[${number}] 题录缺失`,
          detail: record ? `${pending.length} 处正文引用待核对原文是否支持论点。` : '请补齐对应题录，再核对正文引用。',
          entry,
        };
      });
      followups.forEach((item, index) => {
        const { query, record } = followupLookup(item, project);
        const label = record ? '已收录题录' : followupLabels[item.label];
        const group = isLiteratureFollowup(item) ? literature : notes;
        group.push({ heading: `${item.section || '正文'} · ${label}`, detail: record ? reference(record, project.style) : item.detail, index, query, record });
      });
      return { notes, literature, cited };
    }

    function renderReferenceFollowups(project, entries = manuscriptReferences(project, $('editor'))) {
      const items = mergeWritingFollowups(project.writingFollowups, []);
      const { notes, literature, cited } = manuscriptChecks(project, entries, items);
      const noteList = $('reference-followup-list'), leadList = $('reference-lead-list');
      const followupRow = ({ heading, detail, query, record, index }) => {
        const url = sourceLink(record?.url);
        return `<li><strong>${escape(heading)}</strong>${detail ? `<p>${escape(detail)}</p>` : ''}<div class="toolbar-row">${url ? `<a class="text-button" href="${escape(url)}" target="_blank" rel="noopener noreferrer">打开来源</a>` : ''}${query && !record ? `<button type="button" class="text-button" data-followup-search="${index}">核对题录</button>` : ''}<button type="button" class="text-button" data-followup-done="${index}">标为已处理</button></div></li>`;
      };
      $('reference-followups').hidden = !notes.length;
      $('references-to-verify').hidden = !(cited.length || literature.length);
      noteList.innerHTML = notes.map(followupRow).join('');
      leadList.innerHTML = literature.map(followupRow).join('');
      $('pending-reference-list').innerHTML = cited.map(({ heading, detail, entry }, index) => `<li><strong>${escape(heading)}</strong><p>${escape(detail)}</p>${entry.record ? `<button type="button" class="text-button" data-reference-verify="${index}" aria-label="核验引用 ${entry.number}">核验引用</button>` : ''}</li>`).join('');
      $('pending-reference-list').querySelectorAll('[data-reference-verify]').forEach(button => button.onclick = () => {
        const { entry } = cited[Number(button.dataset.referenceVerify)];
        reviewCitation(entry.pending[0], entry.record);
      });
      leadList.querySelectorAll('[data-followup-search]').forEach(button => button.onclick = () => {
        const { query, scope } = followupLookup(items[Number(button.dataset.followupSearch)], project);
        openSupplement(query, scope);
      });
      const doneButtons = [...noteList.querySelectorAll('[data-followup-done]'), ...leadList.querySelectorAll('[data-followup-done]')];
      doneButtons.forEach(button => button.onclick = () => {
        const previous = project.writingFollowups;
        project.writingFollowups = items.filter((_, index) => index !== Number(button.dataset.followupDone));
        if (!save()) { project.writingFollowups = previous; toast('核查事项未保存，请检查浏览器存储空间。'); return; }
        renderReferenceFollowups(project);
      });
    }

    function extractLegacyWritingFollowups(content) {
      const gaps = [];
      let section = '正文', text = '';
      function collect() {
        gaps.push(...draftGaps(text).map(gap => ({ ...gap, section })));
        text = '';
      }
      function visit(node) {
        if (node.nodeType === Node.TEXT_NODE) {
          text += node.data;
          const cleaned = node.data.replace(draftGapMarker, '');
          if (cleaned !== node.data) node.data = cleaned;
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        if (node.matches(headingSelector)) {
          collect();
          section = node.textContent.replace(draftGapMarker, '').trim() || '正文';
        }
        const block = node.matches(headingSelector + ',p,div,li,blockquote,pre,tr,br');
        if (block) text += '\n';
        node.childNodes.forEach(visit);
        if (block) text += '\n';
      }
      content.childNodes.forEach(visit);
      collect();
      return gaps;
    }

    return {
      headingSelector,
      draftGapMarker,
      isProposal,
      plannerOutline,
      plannerSection,
      applyWritingPlan,
      openWritingPlanner,
      compactCitationBoxes,
      isOriginalNote,
      hasStoredPdf,
      noteCitation,
      getWritingGuideProject,
      setWritingGuideProject,
      setWritingGuide,
      setPaperReviewPanel,
      setDocumentPrompt,
      updateOutlineSelection,
      updateWritingOutline,
      cleanHeadingText,
      resetBibliographySig,
      manuscriptReferences,
      updateDocument,
      citationAuthor,
      citationStyle,
      reference,
      sourceLink,
      recordDoi,
      conflictingDoi,
      makeDoiConflictNote,
      matchingSource,
      withWanfangMetadata,
      withSourceMetadata,
      renderRecords,
      insertCitation,
      reviewCitation,
      openCitation,
      evidenceText,
      chatPartsFragment,
      insertChatParts,
      mergeWritingFollowups,
      manuscriptChecks,
      renderReferenceFollowups,
      extractLegacyWritingFollowups,
    };
  }

  window.ZhixuModules.createOutlineReferences = createOutlineReferences;
})();
