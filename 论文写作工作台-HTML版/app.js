(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const key = 'zhixu-workspace-v1';
  const maxDocuments=()=>Math.max(1,Number(state.preferences?.maxDocuments)||20);
  const roles = ['本科生', '硕士研究生', '博士研究生', '教师或研究人员', '其他'];
  const stages = ['刚开始，还在确定方向', '准备开题或整理文献', '已经有大纲，正在写作', '已有初稿，需要修改', '准备定稿或答辩'];
  const DEFAULT_CATEGORIES = [
    {id:'uncategorized', name:'未分类', builtin:true},
    {id:'theory', name:'理论框架'},
    {id:'method', name:'研究方法'},
    {id:'key', name:'核心文献'},
    {id:'toread', name:'待读'},
  ];
  const storageEngine = window.ZhixuModules.createStorageEngine({
    storageKey: key,
    chatHistoryKey: 'zhixu-ai-chat-history-v1',
    reviewHistoryKey: 'zhixu-review-history-v1',
    defaultCategories: DEFAULT_CATEGORIES,
    uid: () => uid(),
    normalizeLibraryRecord: (r, cats) => normalizeLibraryRecord(r, cats),
    migrateAvailability: r => migrateAvailability(r),
    beforeFlush: () => {
      if(editorAutosave.dirty())flushPendingEditorSave();
      flushEditorSnapshots();
    },
    onWriteError: showSaveFailure,
    onReadError: () => { $('save-status').textContent='工作区读取失败，请检查浏览器存储'; },
    onCrossTabConflict: () => {
      window.__zhixuCrossTabConflict = true;
      const status = $('save-status');
      if (status) {
        status.textContent = '其他标签页已更新 · 建议刷新';
        status.dataset.conflict = 'true';
      }
      toast('检测到其他浏览器标签页保存了工作台，请刷新页面以免覆盖');
    },
    onHydrated: hydrated => {
      if ($('library-all-count')) $('library-all-count').textContent = hydrated.library.length;
      if (typeof renderSideSources === 'function') renderSideSources();
      if (typeof renderRecords === 'function' && panel === 'library') renderRecords();
      if (typeof renderDocuments === 'function' && !$('documents-panel')?.hidden) renderDocuments();
      if (typeof libraryStage !== 'undefined' && !libraryStage.hidden && typeof renderLibraryStage === 'function') renderLibraryStage();
      if (!$('reading-mode')?.hidden && !$('reading-tools')?.hidden) window.ReadingWorkbench?.renderAnnotations?.();
      updateTrashCount?.();
    },
  });
  window.ZhixuStorageEngine = storageEngine;
  const recovery = storageEngine.recoverInterrupted();
  if (recovery) {
    document.body.inert = true;
    recovery.then(()=>location.reload(),()=>{
      document.body.textContent='上次保存中断，工作区已暂停写入。请释放浏览器空间后刷新，保留原数据。';
    });
    return;
  }
  let state = storageEngine.loadInitialState();
  storageEngine.setStateProvider(() => state);
  let step = 0, view = 'library', selection = null, panel = 'assistant', settingUp = false;
  const { uid, normalizeTitle, isDuplicate, availLabel, availClass, recordAvailability,
    verifyLevels, formatTime, escape,
    sourceMeta, sourceInfo, isRemoteOrigin, originLabel, materialTypes, materialLabel, fileSize } = window.ZhixuUtils;
  const samples = (window.ZHIXU_DATA && window.ZHIXU_DATA.sampleRecords) || [];
  const refTypes = { J:'期刊[J]', D:'学位论文[D]', M:'专著[M]', C:'会议论文[C]', R:'报告[R]', S:'标准[S]', P:'专利[P]', N:'报纸[N]', EB:'网页[EB/OL]', Z:'其他[Z]' };
  const LibraryBackend = window.ZhixuStore?.LibraryBackend;
  let backendLibrarySyncTimer, refreshLibrary=false;
  const librarySyncContext={
    active:()=>!storageEngine.hasCrossTabConflict() && !state._idbLibrary && !storageEngine.hasPendingWrites() && !saveFailed,
    normalize:(r,cats)=>normalizeLibraryRecord(r,cats),
    matching:(rows,r)=>matchingSource(rows,r),
    async persist(){
      await storageEngine.persistWorkspace(savedWorkspace());
      if ($('library-all-count')) $('library-all-count').textContent = state.library.length;
      renderSideSources();
      if(panel==='library')renderRecords();
      if(!libraryStage.hidden)renderLibraryStage();
    }
  };
  async function hydrateLibraryFromBackend(refresh=true,quiet=true) {
    if(!LibraryBackend || !librarySyncContext.active())return;
    try{
      await LibraryBackend.synchronize(state,librarySyncContext,refresh);
      if(librarySyncContext.active())await FileStore.replay();
    }catch(err){
      const conflict=err.message?.includes('版本冲突');
      if(quiet&&!conflict)return;
      const detail=conflict?err.message:'文献同步未完成，请恢复本机服务后重新保存。';
      window.workbenchOperations.record('文献同步','失败',detail);
      toast(detail);
    }
  }
  function scheduleBackendLibrarySync(refresh=false){
    // Share the save debounce. An online event can precede usable network requests.
    refreshLibrary ||= refresh;
    clearTimeout(backendLibrarySyncTimer);
    backendLibrarySyncTimer=setTimeout(()=>{
      if(!librarySyncContext.active())return;
      const reload=refreshLibrary;
      refreshLibrary=false;
      hydrateLibraryFromBackend(reload,false);
    },300);
  }
  window.addEventListener('online',()=>scheduleBackendLibrarySync(true));
  let studioShell;
  let syncStudioUiState=()=>{};
  const isbnValues = value => String(value || '').toUpperCase().split(/[,;|]/)
    .map(isbn=>isbn.replace(/^\s*ISBN(?:-1[03])?\s*[:：]?\s*/,'').replace(/[^0-9X]/g,''))
    .filter(isbn=>/^(?:\d{9}[0-9X]|\d{13})$/.test(isbn));
  const searchableRecord = (record, query) => {
    const isbn=isbnValues(query);
    return [record.title,record.author,record.editor,record.source,record.containerTitle,record.doi,record.pmid,record.pmcid,record.isbn,record.edition,record.abstract,record.note,materialLabel(record),...(record.keywords||[])].join(' ').toLocaleLowerCase().includes(query)
      || (isbn.length>0&&isbnValues(record.isbn).some(value=>isbn.includes(value)));
  };
  // 原始文件放 IndexedDB（localStorage 容量不足以保存 PDF/Word），题录只留附件索引
  // 存储层已抽离到 store.js（window.ZhixuStore），此处保留别名兼容原有调用。
  const FileStore = window.ZhixuStore.FileStore;
  const BackupStore = window.ZhixuStore.BackupStore;
  const reviewHistoryKey = 'zhixu-review-history-v1';
  const chatHistoryKey = 'zhixu-ai-chat-history-v1';
  const {
    backupRefs,
    AutoBackup,
    openBackupDialog,
  } = window.ZhixuModules.createBackupSync({
    $,
    uid: () => uid(),
    formatTime,
    escape,
    getState: () => state,
    savedWorkspace: () => savedWorkspace(),
    maxDocuments,
    flushEditorSnapshots: () => flushEditorSnapshots(),
    flushPendingEditorSave:()=>flushPendingEditorSave(),
    storageEngine,
    FileStore,
    BackupStore,
    dialog: (...args) => dialog(...args),
    clearPendingSnapshots: () => clearPendingSnapshots(),
    clearSaveFailed: () => { saveFailed = false; },
    reviewHistoryKey,
    chatHistoryKey,
  });
  window.ZhixuAutoBackup = AutoBackup;
  $('library-backup').onclick = openBackupDialog;

  const {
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
  } = window.ZhixuModules.createIntegrationsDialogs({
    $,
    escape,
    getState: () => state,
    current: () => current(),
    save: (...args) => save(...args),
    toast: (...args) => toast(...args),
    dialog: (...args) => dialog(...args),
    formatTime,
    fileSize,
    uid: () => uid(),
    isDuplicate,
    normalizeLibraryRecord: (r, cats) => normalizeLibraryRecord(r, cats),
    matchingSource: (list, rec) => matchingSource(list, rec),
    withWanfangMetadata: (a, b) => withWanfangMetadata(a, b),
    withSourceMetadata: (a, b) => withSourceMetadata(a, b),
    searchableRecord,
    conflictingDoi: (list, rec) => conflictingDoi(list, rec),
    makeDoiConflictNote: (rec, c) => makeDoiConflictNote(rec, c),
    sourceLink: url => sourceLink(url),
    originalAction: rec => originalAction(rec),
    readRecord: (...args) => readRecord(...args),
    originalDialog: (...args) => originalDialog(...args),
    renderSideSources: () => renderSideSources(),
    renderPersonalDocs: () => renderPersonalDocs(),
    renderRecords: () => renderRecords(),
    renderReferenceFollowups: (...args) => renderReferenceFollowups(...args),
    openPersonalDialog: opts => openPersonalDialog(opts),
    openRealLibrary: (v, r) => openRealLibrary(v, r),
    openRealSearch: () => openRealSearch(),
    openChat: () => openChat(),
    openManuscriptTemplate: id => openManuscriptTemplate(id),
    templatesOf: role => templatesOf(role),
    openBackupDialog,
    openHistory: () => openHistory(),
    openTrash: () => openTrash(),
    backupRefs,
    getSaveFailed: () => saveFailed,
    getLastSavedAt: () => lastSavedAt,
    LibraryBackend,
    getPanel: () => panel,
    setView: v => { view = v; },
    showPanel: v => showPanel(v),
    updateDocument: () => updateDocument(),
    collectFiles: (input, rec) => collectFiles(input, rec),
    materialOptions: v => materialOptions(v),
    storageKey: key,
    chatHistoryKey,
    reviewHistoryKey,
  });
  $('library-zotero').onclick = openZoteroDialog;
  $('library-literature-guide').onclick = openLiteratureGuide;
  $('library-supplement').onclick = () => openSupplement('', 'general');
  $('find-supplement').onclick = () => openSupplement($('find-query').value, 'general');
  window.workbenchSearchWritingLiterature = async ({ zh, en }, signal) => {
    const results = await Promise.all([
      searchLiterature(zh, 'general', { liveOnly: true, signal }),
      searchLiterature(en, 'papers', { liveOnly: true, includeBooks: true, signal }),
    ]);
    return { groups: results.map(result => result.records), errors: results.flatMap(result => result.sources.filter(source => source.error)) };
  };
  window.workbenchOpenSettings = (section = 'backup') => openConnectionSettings(section);
  $('nav-settings').onclick = () => openConnectionSettings();
  window.workbenchIntegrations.bindReader(dialog);

  const exportSnapshots = window.ZhixuModules.createExportSnapshots({
    $,
    getState: () => state,
    current: () => current(),
    save: (...args) => save(...args),
    toast: (...args) => toast(...args),
    dialog: (...args) => dialog(...args),
    escape,
    formatTime,
    activeDraft: () => activeDraft(),
    savedWorkspace: () => savedWorkspace(),
    setBlankDraft: v => { blankDraft = v; },
    flushEditorHtml: () => flushEditorHtml(),
    flushPendingEditorSave: () => flushPendingEditorSave(),
    getSaveFailed: () => saveFailed,
    maxDocuments,
    isSettingUp: () => settingUp,
    workspace: () => workspace(),
    projectSetup: () => projectSetup(),
    storageEngine,
    SnapshotStore: window.ZhixuStore?.SnapshotStore,
    AutoBackup,
    getManuscriptEditor: () => $('editor'),
    headingSelector: 'h1,h2,h3,h4,h5,h6',
    updateDocument: () => updateDocument(),
    updateOutlineSelection: () => updateOutlineSelection(),
    manuscriptReferences: (...args) => manuscriptReferences(...args),
    manuscriptChecks: (...args) => manuscriptChecks(...args),
    reference: (...args) => reference(...args),
    mergeWritingFollowups: (...args) => mergeWritingFollowups(...args),
    extractLegacyWritingFollowups: (...args) => extractLegacyWritingFollowups(...args),
    renderDocuments: () => renderDocuments(),
  });
  const {
    templatesOf, allRegisteredTemplates, findRegisteredTemplate, templateToHtml,
    draftForExport, applyTemplateVisuals, openManuscriptTemplate,
    importDocx, clearPendingSnapshots, queueEditorSnapshot,
    flushEditorSnapshots, captureEditorSnapshot, saveSnapshot,
    storeSnapshot, openHistory, updateTrashCount, openTrash, deleteProject,
  } = exportSnapshots;

  const outlineRefs = window.ZhixuModules.createOutlineReferences({
    saveAndWait, captureEditorSnapshot,
    $,
    uid: () => uid(),
    escape,
    normalizeTitle,
    recordAvailability,
    availClass,
    originLabel,
    originalAction: r => originalAction(r),
    isbnValues,
    readingEntries: () => readingEntries(),
    literatureSourceName,
    getState: () => state,
    current: () => current(),
    save: (...args) => save(...args),
    toast: (...args) => toast(...args),
    dialog: (...args) => dialog(...args),
    workspace: () => workspace(),
    createProject: (...args) => createProject(...args),
    maxDocuments,
    isSettingUp: () => settingUp,
    getPanel: () => panel,
    getView: () => view,
    getEditorRange: () => selection,
    getMobileLayout: () => mobileLayout,
    FileStore,
    getStudioShell: () => studioShell,
    getLibraryStage: () => libraryStage,
    renderLibraryStage: () => renderLibraryStage(),
    closeDocuments: () => closeDocuments(),
    openRealLibrary: (...args) => openRealLibrary(...args),
    openPersonalDialog: opts => openPersonalDialog(opts),
    openSupplement: (...args) => openSupplement(...args),
    readRecord: (...args) => readRecord(...args),
    readAttachment: (...args) => readAttachment(...args),
    openAttachment: (...args) => openAttachment(...args),
    showLibraryDetail: id => showLibraryDetail(id),
    renderSideSources: () => renderSideSources(),
    addToLibrary: (...args) => addToLibrary(...args),
    openMobileAssistant: () => openMobileAssistant(),
    revealAssistant: () => revealAssistant(),
    closeMobileAssistant: (...args) => closeMobileAssistant(...args),
    showPanel: v => showPanel(v),
    syncJumpState: () => syncJumpState(),
    draftForExport: () => draftForExport(),
    queueEditorSnapshot: () => queueEditorSnapshot(),
    importDocx: opts => importDocx(opts),
    openFulltext: (...args) => openFulltext(...args),
    renderCatalogInto: id => renderCatalogInto(id),
    renderGlobalLibrary: (...args) => renderGlobalLibrary(...args),
    renderMyLibrary: (...args) => renderMyLibrary(...args),
    showRecordDetail: id => showRecordDetail(id),
    editRecord: (...args) => editRecord(...args),
    renderFind: () => renderFind(),
    openSplitReadingForRecord: (...args) => openSplitReadingForRecord(...args),
  });
  const {
    headingSelector, draftGapMarker, isProposal, plannerOutline,
    openWritingPlanner, compactCitationBoxes, isOriginalNote, hasStoredPdf, noteCitation, insertChatParts,
    getWritingGuideProject, setWritingGuideProject,
    setWritingGuide, setPaperReviewPanel, setDocumentPrompt,
    updateOutlineSelection, updateWritingOutline, cleanHeadingText,
    resetBibliographySig, updateDocument, reference, sourceLink,
    conflictingDoi, makeDoiConflictNote, matchingSource,
    withWanfangMetadata, withSourceMetadata, renderRecords,
    insertCitation, reviewCitation, openCitation,
    manuscriptReferences, manuscriptChecks, mergeWritingFollowups,
    renderReferenceFollowups, extractLegacyWritingFollowups,
  } = outlineRefs;

  const catalogSearch = window.ZhixuModules.createCatalogSearch({
    $,
    uid: () => uid(),
    escape,
    normalizeTitle,
    storageKey: key,
    getState: () => state,
    current: () => current(),
    save: (...args) => save(...args),
    toast: (...args) => toast(...args),
    dialog: (...args) => dialog(...args),
    samples,
    refTypes,
    FileStore,
    isRemoteOrigin,
    originLabel,
    recordAvailability,
    availClass,
    originalAction: r => originalAction(r),
    isPdfAttachment: a => isPdfAttachment(a),
    matchingSource: (list, rec) => matchingSource(list, rec),
    normalizeLibraryRecord: (r, cats) => normalizeLibraryRecord(r, cats),
    sourceLink: url => sourceLink(url),
    reference: (...args) => reference(...args),
    updateDocument: () => updateDocument(),
    renderRecords: () => renderRecords(),
    renderSideSources: () => renderSideSources(),
    getPanel: () => panel,
    showPanel: v => showPanel(v),
    getView: () => view,
    saveToLibrary: (...args) => saveToLibrary(...args),
    addToLibrary: (...args) => addToLibrary(...args),
    readRecord: (...args) => readRecord(...args),
    openAttachment: (...args) => openAttachment(...args),
    showReadingPdf: (...args) => showReadingPdf(...args),
    originalDialog: (...args) => originalDialog(...args),
    openImportDialog: () => openImportDialog(),
    openLibrary: () => openLibrary(),
    openCitation: (...args) => openCitation(...args),
  });
  const {
    WF, temporaryOriginalLinks, initCatalogFilters, findCatalogItem, filterSamples,
    exportOriginal, openFulltext, detectWanfang,
    fetchRemote, scheduleRemote, loadMoreRemote,
    renderFind, renderCatalogInto,
    showRecordDetail, editRecord, checkDuplicates,
  } = catalogSearch;
  function normalizeLibraryRecord(r, cats){
    const catList = Array.isArray(cats) ? cats : state.categories;
    r.categories = Array.isArray(r.categories) ? r.categories.filter(id => catList.some(c => c.id === id)) : [];
    if(!r.categories.length)r.categories=['uncategorized'];
    if(String(r.origin||'').includes('万方'))r.origin='在线检索';   // 旧版本数据迁移：统一为中性来源名称
    if(r.sourceType==='wanfang')r.sourceType='catalog';
    r.attachments = Array.isArray(r.attachments) ? r.attachments : [];
    r.sourceType = r.sourceType || (String(r.origin||'').includes('检索') ? 'catalog' : String(r.origin||'').includes('示例') ? 'sample' : 'personal');
    migrateAvailability(r);
    r.addedAt = r.addedAt || Date.now();
    return r;
  }
  function migrateAvailability(r){
    const personal=r.sourceType==='personal'||(!r.sourceType&&!/检索|示例/.test(r.origin||''));
    if(personal && r.availability==='fulltext' && r.attachments?.length && !r.availabilityConfirmed){
      r.legacyAvailability='fulltext'; r.availability='unconfirmed';
    }
  }
  const categoryNames = r => (r.categories||[]).map(id => {const c=state.categories.find(x=>x.id===id);return c?c.name:''}).filter(Boolean);
  const categoryCheckboxes = (selected=[]) => state.categories.map(c=>`<label><input type="checkbox" name="category" value="${escape(c.id)}" ${selected.includes(c.id)?'checked':''}><span>${escape(c.name)}</span></label>`).join('') || '<span class="muted">尚未建立分类</span>';
  const selectedCategories = form => [...form.querySelectorAll('input[name=category]:checked')].map(x=>x.value);
  let blankDraft=null;
  const activeDraft = () => blankDraft && blankDraft.project.id === state.current ? blankDraft : null;
  const current = () => activeDraft()?.project || state.projects.find(p => p.id === state.current);
  window.workbenchActiveProject = current;
  function savedWorkspace(){
    const draft=activeDraft();
    if(!draft)return state;
    const previous=state.projects.find(p=>p.id===draft.previousId)||state.projects[0];
    return {...state,current:previous?.id||''};
  }
  let saveFailed=false,lastSavedAt=null;
  const editorAutosave=window.ZhixuModules.createEditorAutosave({$,current,activeDraft,save,failed:()=>saveFailed});
  const {flushEditorHtml,cancelPendingEditorSave,flushPendingEditorSave,scheduleEditorSave}=editorAutosave;
  function buildLocalStorageWorkspace(stored, stripAllSnapshots=false){
    return storageEngine.buildLocalStorageWorkspace(stored, stripAllSnapshots);
  }
  let saveSequence=0;
  function showSaveFailure(){
    if(!saveFailed)window.workbenchOperations?.record('数据保存','失败','浏览器未能写入工作台数据');
    const status=$('save-status');
    status.textContent=storageEngine.hasCrossTabConflict()?'其他页面已修改，请先导出当前文稿再刷新':'保存失败，请重试或导出 Word';
    status.dataset.error='true';
    saveFailed=true;
  }
  async function saveAndWait(){
    return Boolean(await save(false,true));
  }
  function save(explicitDocumentSave=false,wait=false) {
    cancelPendingEditorSave();
    flushEditorHtml();
    const status=$('save-status');
    status.textContent='正在保存…';
    try {
      const draft=activeDraft();
      const promote=draft && (explicitDocumentSave===true || JSON.stringify(draft.project)!==draft.initial);
      const stored=promote ? {...state,projects:[...state.projects,draft.project]} : savedWorkspace();
      const seq=++saveSequence;
      const committed=storageEngine.persistWorkspace(stored);
      if(promote)state.projects.push(draft.project);
      if(promote||!draft)blankDraft=null;
      committed.then(()=>{
        if(seq!==saveSequence)return;
        lastSavedAt=Date.now();
        saveFailed=false;
        delete status.dataset.error;
        if(!editorAutosave.dirty()&&!storageEngine.hasCrossTabConflict()){
          status.textContent=activeDraft()?'空白草稿':'已保存到此浏览器';
          if(explicitDocumentSave===true)toast('文档已保存到此浏览器');
        }
        AutoBackup.onSave();
        scheduleBackendLibrarySync();
      },()=>{}); // storageEngine.onWriteError reports the failed transaction.
      if(promote&&!$('documents-panel').hidden)renderDocuments();
      return wait===true?committed.then(()=>true,()=>false):true;
    } catch (_) {
      showSaveFailure();
      return false;
    }
  }
  // Destructive actions must wait for the commit before releasing attachments.
  async function commitRemoval(rollback, ids = []) {
    const previous=state._libraryDeletes;
    state._libraryDeletes=[...new Set([...(previous||[]),...ids])];
    try {
      if (!await saveAndWait()) throw Error('保存失败');
    } catch {
      state._libraryDeletes=previous;
      rollback();
      return false;
    }
    return true;
  }
  window.workbenchChatState=()=>state;
  window.workbenchChatStorage=window.ZhixuModules.createChatStorage({getState:()=>state,current,save,saveAndWait});
  $('save-document').onclick=()=>{flushPendingEditorSave();flushEditorSnapshots();if(!save(true))toast('保存失败，请先导出 Word 备份正文')};
  window.addEventListener('beforeunload',e=>{flushPendingEditorSave();flushEditorSnapshots();if(saveFailed||storageEngine.hasPendingWrites()||(settingUp&&setupIsDirty())){e.preventDefault();e.returnValue=''}});
  window.addEventListener('pagehide',()=>{flushPendingEditorSave();flushEditorSnapshots();AutoBackup.onHide()});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){flushPendingEditorSave();AutoBackup.onHide()}});
  let setupIsDirty=()=>false,setupExitHandler=null;
  function toast(text) { const el=$('message'); el.textContent=text; el.hidden=false; clearTimeout(toast.timer); toast.timer=setTimeout(()=>el.hidden=true,3000); }
  function onboarding() {
    if(state.completed){
      if(current())workspace();
      else projectSetup();
      return;
    }
    $('onboarding').hidden=false; $('workspace').hidden=true; $('top-actions').hidden=true;
    const el=$('onboarding'),profile=state.profile;
    if(step < 2) {
      const items=step===0?roles:stages, field=step===0?'role':'stage';
      el.innerHTML=`<div class="progress"><span>${step===0?'关于你':'你的进度'} · ${step+1} / 2</span><span class="progress-bars"><i class="current"></i><i class="${step?'current':''}"></i></span></div><h1>${step===0?'你目前的身份是？':'你的论文进行到哪一步了？'}</h1><p class="intro">${step===0?'选择适合你的身份，我们会为你推荐起点。':'选择当前最接近的一项。'}</p><div class="choices">${items.map((v,i)=>`<label class="choice"><input type="radio" name="choice" value="${i}" ${profile[field]===v?'checked':''}><strong>${v}</strong></label>`).join('')}</div><div class="setup-actions">${step?'<button class="button" id="back">上一步</button>':''}<button class="button primary" id="next">继续</button></div><div class="setup-secondary"><button class="text-button" id="skip">跳过此步</button><button class="text-button" id="skip-all">直接进入工作台</button></div>`;
      const advance=value=>{profile[field]=value;step++;save();onboarding();};
      $('next').onclick=()=>{const selected=el.querySelector('input:checked');if(!selected){toast('请选择一项，或点击跳过');return}advance(items[+selected.value]);};
      $('skip').onclick=()=>advance('');
      $('skip-all').onclick=()=>{state.completed=true;save();if(current())workspace();else projectSetup();};
      if($('back'))$('back').onclick=()=>{step--;onboarding()};
    } else {
      el.innerHTML=`<div class="progress"><span>准备完成</span><span class="progress-bars"><i class="current"></i><i class="current"></i></span></div><h1>从你的研究开始</h1><p class="intro">${escape(state.profile.role || '欢迎')}，${escape(state.profile.stage || '你可以按照自己的节奏推进')}。</p><div class="suggestion"><strong>接下来：创建一个研究项目</strong><p>打开正文编辑器，开始写作或整理研究资料。</p></div><div class="setup-actions"><button class="button" id="back">上一步</button><button class="button primary" id="enter">进入工作台</button></div><div class="setup-secondary"><button class="text-button" id="existing">打开已有项目</button></div>`;
      $('back').onclick=()=>{step=1;onboarding()}; $('enter').onclick=()=>{state.completed=true;if(current()){save();workspace()}else startBlankDocument()}; $('existing').onclick=()=>{state.completed=true;save();if(current())workspace();else projectSetup()};
    }
  }
  function dialog(html) { $('dialog-content').innerHTML=html; const title=$('dialog-content').querySelector('h2');if(title)title.id='dialog-title'; if(!$('dialog').open)$('dialog').showModal(); $('dialog-content').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('dialog').close()); }
  function renderAccountProfile(){
    const name=String(state.profile.displayName||'').trim();
    $('account-avatar').textContent=Array.from(name||'用')[0].toUpperCase();
    $('account-name').textContent=name||'本机用户';
    $('account-label').textContent=String(state.profile.accountLabel||'').trim()||'用户信息';
  }
  function openAccountProfile(){
    const opener=$('open-account-profile');
    dialog(`<h2>用户信息</h2><p class="muted">用于工作台左下角显示，资料保存在当前浏览器。</p>
      <form id="account-profile-form" class="form-stack">
        <label>显示名称<input name="displayName" type="text" maxlength="40" autocomplete="off" value="${escape(state.profile.displayName||'')}" placeholder="本机用户"></label>
        <label>账号标识（可选）<input name="accountLabel" type="text" maxlength="80" autocomplete="off" value="${escape(state.profile.accountLabel||'')}" placeholder="例如用户名或邮箱"></label>
        <p id="account-profile-status" role="status"></p>
        <div class="dialog-actions"><button type="button" class="button" data-close>取消</button><button class="button primary" type="submit">保存</button></div>
      </form>`);
    const form=$('account-profile-form');
    form.elements.displayName.focus();
    form.onsubmit=event=>{
      event.preventDefault();
      const previous=state.profile;
      state.profile={...previous,displayName:form.elements.displayName.value.trim(),accountLabel:form.elements.accountLabel.value.trim()};
      if(!save()){
        state.profile=previous;
        $('account-profile-status').textContent='用户信息未能保存，请检查浏览器存储空间。';
        return;
      }
      renderAccountProfile();
      $('dialog').close();
      opener.focus({preventScroll:true});
    };
  }
  function createProject({prompt='',title=prompt,style='GB/T 7714',layout='generic',mode='none',titleEvidence=null,html='',materials=[],writingPlan,paperReview,paperOutline,writingFollowups}={}) {
    if(saveFailed&&!save()){toast('保存失败，请先导出 Word 并重试保存');return false}
    if(state.projects.length>=maxDocuments()){toast(`我的文档最多保存 ${maxDocuments()} 份，请先将一份文档移入回收站`);return false}
    const project={id:uid(),title:title||'未命名项目',prompt,style,layout,role:state.profile.role,templateId:mode,titleEvidence,html,records:materials.map(r=>({...r,id:r.id||uid()}))};
    if(writingPlan)project.writingPlan=writingPlan;
    if(paperReview)project.paperReview=paperReview;
    if(paperOutline)project.paperOutline=paperOutline;
    if(writingFollowups?.length)project.writingFollowups=writingFollowups;
    const previousCurrent=state.current;
    if(!title&&!prompt&&!html&&!materials.length&&!writingPlan&&!paperReview&&mode==='none'){
      const previousDraft=blankDraft;
      const previousId=activeDraft()?.previousId??previousCurrent;
      project.assistantSources=[];
      blankDraft={project,previousId,initial:JSON.stringify(project)};
      state.current=project.id;
      if(save())return true;
      blankDraft=previousDraft;
      state.current=previousCurrent;
      return false;
    }
    state.projects.push(project);
    state.current=project.id;
    if(save())return true;
    state.projects.pop();
    state.current=previousCurrent;
    toast('保存失败，文档未创建');
    return false;
  }
  function startBlankDocument() {
    if(!createProject())return false;
    closeDocuments();
    if(mobileLayout.matches){closeMobileNav(false);closeMobileAssistant(false)}
    workspace();
    const editor=$('editor');
    editor.focus();
    window.getSelection().collapse(editor,0);
    return true;
  }
  function projectSetup() {
    if(saveFailed&&!save()){toast('保存失败，请先导出 Word 并重试保存');return}
    if(state.projects.length>=maxDocuments()){toast(`我的文档最多保存 ${maxDocuments()} 份，请先将一份文档移入回收站`);return}
    closeReading();
    closeDocuments();
    if(typeof closeLibraryStage==='function')closeLibraryStage(false);
    if(window.matchMedia('(max-width:760px)').matches){closeMobileNav(false);closeMobileAssistant(false)}
    settingUp=true; $('onboarding').hidden=true; $('workspace').hidden=false; $('top-actions').hidden=true; $('manuscript-content').hidden=true; $('setup-screen').hidden=false; $('document-bar-title').textContent='未命名'; $('document-actions').hidden=true;
    if(!current())$('projects').innerHTML='';
    $('assistant-project').textContent='新建项目'; $('assistant-chapter').textContent='当前章节：未选择'; $('assistant-selection').textContent='选中文本：无'; $('assistant-draft').disabled=false; $('assistant-task').disabled=false; $('assistant-output').disabled=false;
    showPanel('assistant'); $('assistant-sources').textContent='可在图书馆选择资料'; $('assistant-source-list').innerHTML='';
    if(typeof syncStudioUiState==='function')syncStudioUiState();
    window.dispatchEvent(new Event('workbench-project-change'));
    let draft={prompt:'',style:'GB/T 7714',layout:'generic',templateId:'none',importHtml:''};
    setupIsDirty=()=>Boolean(($('topic')?.value||draft.prompt||'').trim()||draft.importHtml);
    function draw(n) {
      const tplList=allRegisteredTemplates(state.profile.role);
      const tplField=n===1&&!draft.importHtml&&tplList.length?`<label>论文模板（支持自收录高校模板）<select id="setup-template"><option value="none">空白文档（暂不套用模板）</option>${[...tplList.reduce((m,t)=>{const u=t.university||'通用（不限高校）';if(!m.has(u))m.set(u,[]);m.get(u).push(t);return m;},new Map()).entries()].map(([u,items])=>`<optgroup label="${escape(u)}">${items.map(t=>`<option value="${escape(t.id)}">${escape(t.name)} · ${escape(t.category||'其他模板')}</option>`).join('')}</optgroup>`).join('')}</select></label>`:'';
      let summary=n?`<div class="setup-summary"><span>研究主题</span><strong>${escape(draft.prompt||'空白项目')}</strong><button type="button" class="text-button" id="edit-topic">修改</button></div>`:''; let content=n===0?`<h2>新建研究项目</h2><p class="muted">描述你的主题或研究问题，作为项目的起点。</p><div class="form-stack"><label><span class="sr-only">研究主题</span><textarea id="topic" rows="4" placeholder="例如：生成式人工智能对大学生自主学习的影响">${escape(draft.prompt)}</textarea></label><p class="muted" id="prompt-feedback"></p></div>`:`${summary}<h2>设置引用与排版</h2><p class="muted">设置用于文末著录与 Word 导出；题录缺卷期、页码时不会虚构。</p><div class="form-stack">${tplField}<label>参考文献格式<select id="cite-style"><option value="GB/T 7714">GB/T 7714-2015</option><option value="APA 7th">APA 7th</option></select></label><label>排版规范<select id="setup-layout"><option value="generic">通用排版</option><option value="hnu">湖南科技大学学位论文</option></select></label><p class="muted">有章节标题的文稿会导出封面、目录和页码。可在项目设置导入学校排版 JSON。</p></div>`;
      const setup=$('setup-screen'); setup.innerHTML=`<h1 class="setup-title">未命名</h1><div class="setup-box"><div class="setup-steps" aria-label="立项步骤"><span class="${n===0?'current':''}">1. 定题与导入</span><span class="${n===1?'current':''}">2. 引用与排版</span><span>3. 开始写作</span></div><div class="setup-heading"><span>✎</span><strong>${n===0?'填写文档提示':'设置引用偏好'}</strong><span class="setup-chevron">⌄</span></div>${content}${n===0?'<div class="setup-divider">或也可以</div><button type="button" class="import-placeholder" id="import-docx"><span>▣</span><span><strong>导入已有 Word / PDF 大纲或文稿</strong><small>'+(draft.importHtml?'已导入，可继续填写主题':'支持 .docx 和 .pdf；PDF 需核对提取内容')+'</small></span><b>›</b></button>':''}<div class="dialog-actions">${n?'<button class="button" id="previous">上一步</button>':(current()?'<button class="button" id="cancel-setup">取消</button>':'')}<button class="button primary" id="proceed">${n===1?'开始写作':'下一步'}</button></div></div>${n===0?'<button class="skip-writing" id="skip-writing">跳过并开始写作</button><p class="explore-label">探索</p><div class="explore-grid"><button type="button" id="explore-chat"><span>☏</span><strong>与 AI 聊天</strong><small>整理写作要求与研究问题</small></button><button type="button" id="explore-sources"><span>▥</span><strong>进入图书馆</strong><small>在中央宽屏查找文献与上传的本地资料</small></button></div>':''}`;
      if(n===1)bindSetupLiterature(setup.querySelector('.form-stack'),draft);
      if(n===1&&draft.titleEvidence){const note=document.createElement('p');note.className='muted';note.textContent='题目建议参考：'+(draft.titleEvidence.records.map(x=>x.title).join('、')||'用户填写的资料要点')+'。题录不代表全文，题目仍需核对。';setup.querySelector('.form-stack').prepend(note);}
      if(n===0&&!current()&&state.trash.length){setup.insertAdjacentHTML('beforeend','<button type="button" class="button" id="setup-trash">打开回收站</button>');$('setup-trash').onclick=openTrash}
      if(n===1){$('cite-style').value=draft.style;$('setup-layout').value=draft.layout||'generic';if($('setup-template')&&tplList.some(t=>t.id===draft.templateId))$('setup-template').value=draft.templateId;}
      if(n===0&&$('import-docx'))$('import-docx').onclick=()=>{draft.prompt=$('topic').value.trim();importDocx({onDone:(html,name)=>{draft.importHtml=html;draft.prompt ||= String(name||'').replace(/\.(docx|pdf)$/i,'');draw(0);toast('已导入大纲或文稿，可继续创建项目')}})};
      if(n===0){
        $('prompt-feedback').insertAdjacentHTML('afterend','<button type="button" id="open-writing-planner-setup" class="button planner-setup-entry">从方向、题目或大纲开始</button>');
        $('open-writing-planner-setup').onclick=()=>openWritingPlanner(null,{title:$('topic').value.trim(),outline:plannerOutline(draft.importHtml),initialHtml:draft.importHtml,style:draft.style,layout:draft.layout});
      }
      if(n===0){const feedback=()=>{const count=$('topic').value.trim().length;$('prompt-feedback').innerHTML=count?`<strong>文档提示：</strong>已输入 ${count} 字。可补充研究对象、范围和目标。`:'<strong>文档提示：</strong>添加研究对象、范围和目标，帮助整理写作思路。';$('proceed').disabled=!count};$('topic').addEventListener('input',feedback);feedback()}
      if($('edit-topic'))$('edit-topic').onclick=()=>{if(n===1){draft.style=$('cite-style').value;draft.layout=$('setup-layout').value;if($('setup-template'))draft.templateId=$('setup-template').value;}draw(0)};
      if($('previous'))$('previous').onclick=()=>{if(n===1){draft.style=$('cite-style').value;draft.layout=$('setup-layout').value;if($('setup-template'))draft.templateId=$('setup-template').value;}draw(n-1)};
      if($('cancel-setup'))$('cancel-setup').onclick=()=>{if(!setupIsDirty()){workspace();return}draft.prompt=$('topic')?.value.trim()||draft.prompt;dialog('<h2>保存新文档？</h2><p class="muted">新建内容尚未保存。可以保存后返回，或放弃本次新建。</p><div class="dialog-actions"><button class="button" data-close>继续编辑</button><button class="button" id="discard-setup">不保存</button><button class="button primary" id="save-setup">保存文档</button></div>');$('discard-setup').onclick=()=>{$('dialog').close();workspace()};$('save-setup').onclick=()=>{$('dialog').close();create()}};
      if($('explore-chat'))$('explore-chat').onclick=openChat;
      if($('explore-sources'))$('explore-sources').onclick=()=>openLibraryStage('all');
      function create(){
        const chosenTpl=!draft.importHtml&&draft.templateId&&draft.templateId!=='none'?findRegisteredTemplate(draft.templateId):null;
        const initHtml=draft.importHtml||(chosenTpl?templateToHtml(chosenTpl):'');
        const mode=chosenTpl?chosenTpl.id:'none';
        const layout=chosenTpl?.layoutId&&(!draft.layout||draft.layout==='generic')?chosenTpl.layoutId:draft.layout;
        if(createProject({...draft,layout,mode,html:initHtml}))workspace();
      }
      setupExitHandler=()=>{if(!setupIsDirty()){workspace();return}draft.prompt=$('topic')?.value.trim()||draft.prompt;dialog('<h2>保存新文档？</h2><p class="muted">新建内容尚未保存。可以保存后返回，或放弃本次新建。</p><div class="dialog-actions"><button class="button" data-close>继续编辑</button><button class="button" id="discard-setup">不保存</button><button class="button primary" id="save-setup">保存文档</button></div>');$('discard-setup').onclick=()=>{$('dialog').close();if(current())workspace();else onboarding()};$('save-setup').onclick=()=>{$('dialog').close();create()}};
      if($('skip-writing'))$('skip-writing').onclick=()=>{draft.prompt=$('topic').value.trim();create()};
      $('proceed').onclick=()=>{
        if(n===0){
          draft.prompt=$('topic').value.trim();
          try{draft.titleEvidence=JSON.parse($('topic').dataset.titleEvidence||'null')}catch{draft.titleEvidence=null}
          draw(1);
          return;
        }
        draft.style=$('cite-style').value;
        draft.layout=$('setup-layout').value;
        if($('setup-template'))draft.templateId=$('setup-template').value;
        create();
      };
    } draw(0);
  }
  function workspace() {
    editorAutosave.reset();
    resetBibliographySig();
    studioShell?.rememberEditorView(true);
    closeReading();
    if(typeof closeLibraryStage==='function')closeLibraryStage(false);
    const p=current();if(!p){onboarding();return}p.records ||= [];
    const loading=Boolean(p._idbBody || p._idbRecords);
    $('editor').contentEditable=String(!loading);
    if(loading){
      $('save-status').textContent='正在读取文稿…';
      storageEngine.ensureProjectHydrated(p.id,state).then(hp=>{
        if(current()!==p)return;
        if(!hp){$('save-status').textContent='文稿未能完整读取，编辑已暂停。请检查存储或从备份恢复。';return}
        $('save-status').textContent='文稿已载入';
        workspace();
      });
    }
    $('onboarding').hidden=true;$('workspace').hidden=false;$('top-actions').hidden=false;
    settingUp=false; $('setup-screen').hidden=true; $('manuscript-content').hidden=false; $('document-actions').hidden=false; $('document-bar-title').textContent=p.title; $('document-kind').textContent=isProposal(p)?'开题报告':p.templateId==='paper-from-proposal'?'论文正文':'文稿'; $('assistant-draft').disabled=false; $('assistant-task').disabled=false; $('assistant-output').disabled=false;
    const curGuideProj=getWritingGuideProject();
    if (!curGuideProj) setWritingGuide(!mobileLayout.matches);
    if(curGuideProj!==p){
      setDocumentPrompt(true);
      setPaperReviewPanel(Boolean(p.paperReview));
    }
    setWritingGuideProject(p);
    $('toggle-paper-review').hidden=!p.paperReview;
    window.workbenchRefreshAIUndo?.();
    window.WorkbenchPaperReview.renderEditor(p,save,{dialog,toast,editor:$('editor')});
    $('document-prompt').value = p.prompt || '';
    const editorProjects=activeDraft()?[...state.projects,p]:state.projects;
    selection=null; $('projects').innerHTML=editorProjects.map(x=>`<option value="${escape(x.id)}" ${x.id===p.id?'selected':''}>${escape(x.title)}</option>`).join(''); $('project-title').textContent=p.title;$('editor').innerHTML=p.html||''; $('sample-project').hidden=true; $('assistant-project').textContent=p.title; $('assistant-task').value=p.assistantTask||'discuss'; $('assistant-output').value=p.assistantOutput||'preview';
    const editor=$('editor');
    const legacyNotes=editor.textContent.search(draftGapMarker)===-1?[]:extractLegacyWritingFollowups(editor);
    if(legacyNotes.length){
      p.writingFollowups=mergeWritingFollowups(p.writingFollowups,legacyNotes);
      p.html=editor.innerHTML;
      save();
    }
    updateDocument();renderRecords();showPanel(panel);updateContext();updateTrashCount();renderPersonalDocs();syncJumpState();applyTemplateVisuals(p);
    if(typeof syncStudioUiState==='function')syncStudioUiState();
    window.dispatchEvent(new Event('workbench-project-change'));
  }
  function addToLibrary(rec,sourceType){
    if(!rec||!rec.title)return false;
    const item={...rec};
    item.id=item.id||uid();
    item.sourceType=sourceType||item.sourceType||'personal';
    item.origin=item.origin||(item.sourceType==='catalog'?'在线检索':item.sourceType==='sample'?'示例库':'个人提供');
    item.savedAt=item.savedAt||Date.now();
    item.availability=item.availability||(item.abstract?'abstract':'citation');
    normalizeLibraryRecord(item);
    if(matchingSource(state.library,item))return false;
    state.library.unshift(item);
    if(save())return true;
    state.library.shift();
    return false;
  }
  async function confirmLibraryWrite(){
    try { await storageEngine.flushIdbWrites(); return true; }
    catch { toast('文献尚未保存，请重试'); return false; }
  }
  async function saveToLibrary(id,rerender){
    const s=findCatalogItem(id);if(!s){toast('未找到该题录');return}
    const type=isRemoteOrigin(s.origin)?'catalog':'sample';
    const ok=addToLibrary(s,type);
    if(ok && !await confirmLibraryWrite())return;
    toast(ok?(type==='catalog'?'已加入图书馆（来源：在线检索）':'已加入图书馆（来源：示例）'):'图书馆中已有同题名或同 DOI 的题录');
    if($('library-all-count'))$('library-all-count').textContent=state.library.length;
    if(rerender)rerender();
  }
  async function addPageToLibrary(kind){
    const list=filterSamples(kind==='find'?$('find-query').value:$('catalog-query').value,kind==='find'?$('find-type').value:$('catalog-type').value,kind==='find'?$('find-year').value:$('catalog-year').value);
    if(!list.length){toast('当前没有可加入文献库的题录');return}
    const live=WF.mode==='live';
    let added=0;
    list.forEach(r=>{if(addToLibrary(r,live&&isRemoteOrigin(r.origin)?'catalog':'sample'))added++});
    if(added && !await confirmLibraryWrite())return;
    if($('library-all-count'))$('library-all-count').textContent=state.library.length;
    renderSideSources();
    toast(`本页 ${list.length} 条，新增 ${added} 条到图书馆（重复题录已跳过）`);
  }
  async function addLibraryToProject(id){
    const p=current();if(!p){toast('请先打开文档，再加入文档');return}
    const rec=state.library.find(x=>x.id===id);if(!rec)return;
    if(p.records.some(x=>x.id===id)){toast('当前项目已有这条题录');return}
    p.records.push({...rec,categories:[...(rec.categories||[])],origin:rec.origin||sourceInfo(rec).label+'文献库',savedAt:Date.now()});
    if(!await saveAndWait()){
      p.records=p.records.filter(row=>row.id!==id);
      toast('保存失败，未加入当前项目');
      return false;
    }
    renderRecords();renderSideSources();updateDocument();toast('已加入当前项目');
    return true;
  }
  async function insertFromLibrary(id){
    if(!current()){toast('请先打开文档，再插入引用');return}
    const rec=state.library.find(x=>x.id===id);if(!rec)return;
    const project=current();
    if(!project.records.some(x=>x.id===id) && !await addLibraryToProject(id))return;
    if(project!==current())return;
    insertCitation(id);renderRecords();
  }
  const materialOptions = (selected='') => Object.entries(materialTypes).map(([v,t])=>`<option value="${v}" ${selected===v?'selected':''}>${t}</option>`).join('');
  let readingUrl=null,readingRequest=0,readingName='原文.pdf',readingPreviewOnly=false,readingRestoreAssistant=false,readingReturn=null;
  let currentReading=null;
  const readingEntries=()=>Array.isArray(state.readingEvidence)?state.readingEvidence:[];
  const readingSampleTitle='提取练习能改善延迟回忆吗？';
  const readingSampleFile='reading-sample.pdf';
  const reader=window.ReadingWorkbench;

  function writeReadingEntries(next){
    const previous=state.readingEvidence;
    state.readingEvidence=next;
    if(save())return true;
    state.readingEvidence=previous;
    return false;
  }

  reader.init({
    entries:readingEntries,dialog,toast,zip:window.workbenchZip,dismiss:()=>$('dialog').close(),
    reopen:async item=>{
      if(item.sample){await openReadingSample(item.entry);return}
      const id=item.attachments?.[0]?.id;
      if(id)await readAttachment(id,item.title,item.entry);
      else toast('找不到该证据的原始 PDF');
    },
    save:async({model,entry,previous,values})=>{
      const {source,key,blob}=model;
      const existing=readingEntries().find(item=>item.key===key);
      let id=source.id || existing?.attachments?.[0]?.id;
      if(!source.sample&&!id){
        id='reading-'+key;
        await FileStore.put(id,new File([blob],source.name,{type:'application/pdf'}));
      }
      const note={id:previous?.id||uid(),key,title:source.title,sample:!!source.sample,attachments:id?[{id}]:[],entry:structuredClone(entry),kind:values.kind,color:values.color||(values.kind==='question'?'question':'claim'),topic:values.topic.trim(),note:values.note.trim(),resolved:values.kind==='question'&&previous?.kind==='question'?!!previous.resolved:false};
      if(!writeReadingEntries([note,...readingEntries().filter(item=>item.id!==note.id)])){
        if(!source.id&&!existing&&id&&!backupRefs(state).some(a=>a.id===id))await FileStore.del(id).catch(()=>{});
        throw new Error('浏览器未能保存笔记，请重试。');
      }
    },
    update:(id,changes)=>{
      const entries=readingEntries();
      const updated=changes?entries.map(item=>item.id===id?{...item,...changes}:item):entries.filter(item=>item.id!==id);
      if(!writeReadingEntries(updated)){toast('未能保存这次更改，请重试');return false}
      return true;
    },
    annotations:key=>Array.isArray(state.readingAnnotations?.[key])?state.readingAnnotations[key]:[],
    saveAnnotations:(key,list)=>{
      if(!key)return false;
      state.readingAnnotations ||= {};
      const previous=state.readingAnnotations[key];
      state.readingAnnotations[key]=list;
      if(save())return true;
      state.readingAnnotations[key]=previous;
      return false;
    },
    summary:key=>String(state.readingSummaries?.[key]?.text||''),
    saveSummary:(key,text)=>{
      if(!key)return false;
      state.readingSummaries ||= {};
      const previous=state.readingSummaries[key];
      state.readingSummaries[key]={text:String(text||''),updatedAt:Date.now()};
      if(save())return true;
      state.readingSummaries[key]=previous;
      return false;
    },
    extractAi:async({prompt,imageBase64,signal})=>{
      if(!window.ZhixuAIBridge)throw new Error('AI 服务未就绪');
      const extra=imageBase64
        ?{images:[{mime:'image/png',data:imageBase64}]}
        :{harness:undefined};
      const result=await window.ZhixuAIBridge.streamChat({
        messages:[{role:'user',content:prompt}],signal,extra,
      });
      return result.text||'';
    },
    exportWord:async({title,blocks,fileName})=>{
      const blob=await window.makeWordDocument(title,blocks,[],false);
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url;link.download=fileName;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    },
    insertToManuscript:async item=>{
      const p=current(),editor=$('editor'),ms=document.querySelector('.manuscript');
      if(!p||settingUp){toast('请先打开一篇文稿，再将证据插入正文');return}
      const inSplit=Boolean(ms?.classList.contains('reading-split'));
      let range=selection&&editor.contains(selection.startContainer)?selection.cloneRange():null;
      if(!range)range=studioShell?.restoreSavedRange?.(p.id)||null;
      if(!inSplit)closeReading();
      if(!range||!editor.contains(range.startContainer)){
        range=document.createRange();
        range.selectNodeContents(editor);
      }
      range.collapse(false);
      let missingPdf=false;
      if(isOriginalNote(item)){
        if(await hasStoredPdf(item.attachments[0].id)){
          insertChatParts([noteCitation(item)],range,'已将精读证据插入正文并关联引用',[],{revealCite:true});
          return;
        }
        missingPdf=true;
      }
      const quote=item.entry?.quote?.trim();
      const text=quote
        ?`“${quote}”（《${item.title}》第 ${item.entry.page} 页）`
        :`【参考${item.entry?.label||'图表'}：《${item.title}》第 ${item.entry?.page||''} 页】`;
      const node=document.createTextNode(text);
      range.insertNode(node);
      updateDocument();
      p.html=editor.innerHTML;
      save();
      editor.focus({preventScroll:true});
      range.selectNode(node);
      const caret=getSelection();caret.removeAllRanges();caret.addRange(range);
      node.parentElement?.scrollIntoView({block:'center',inline:'nearest'});
      studioShell?.commitEditorView?.();
      toast(missingPdf?'本地 PDF 附件已缺失，已改为插入带页码的摘录文本':(inSplit?'已将精读摘录插入左侧正文':'已将精读摘录插入正文'));
    },
  });

  const studioSplitResizer=(()=>{
    const rm=$('reading-mode');
    if(!rm?.parentNode)return null;
    const bar=document.createElement('div');
    bar.id='studio-split-resizer';
    bar.className='studio-split-resizer';
    bar.setAttribute('role','separator');
    bar.setAttribute('aria-orientation','vertical');
    bar.setAttribute('aria-label','调整左侧编辑区与右侧精读区宽度');
    rm.before(bar);
    return bar;
  })();

  const readingQuickPicker=(()=>{
    const rm=$('reading-mode'), toolbar=rm?.querySelector('.reading-toolbar');
    if(!rm||!toolbar)return null;
    const box=document.createElement('div');
    box.id='reading-quick-picker';
    box.className='reading-quick-picker';
    box.hidden=true;
    toolbar.after(box);
    return box;
  })();

  function renderReadingQuickPicker(){
    if(!readingQuickPicker)return;
    const p=current();
    const isOrig=r=>(r.attachments||[]).some(a=>isPdfAttachment(a)||['html','xml'].includes(a.originalFormat));
    const seen=new Set(), pdfRecords=[];
    for(const r of [...(p?.records||[]), ...state.library]){
      if(!r?.id||seen.has(r.id)||!isOrig(r))continue;
      seen.add(r.id);pdfRecords.push(r);
    }
    readingQuickPicker.innerHTML=`
      <div class="quick-picker-card">
        <span class="quick-picker-kicker">精读与写作联动</span>
        <h2>选择一篇文献在此右侧精读</h2>
        <p class="muted">选中后即可与左侧正文同屏对照、划线批注与 AI 提炼论据，并随时一键插入左侧正文。</p>
        <div class="quick-picker-actions">
          <button type="button" class="button small primary" id="quick-pick-local">＋ 打开本地 PDF</button>
          <button type="button" class="button small" id="quick-pick-sample">体验内置示例论文</button>
          <button type="button" class="button small" id="quick-pick-library">去图书馆挑选</button>
        </div>
        ${pdfRecords.length?`<div class="quick-picker-list">${pdfRecords.slice(0,12).map(r=>`<button type="button" class="quick-picker-row" data-quick-read="${escape(r.id)}"><span><strong>${escape(r.title)}</strong><small>${escape(r.author||'作者待补充')}${r.year?' · '+escape(r.year):''} · ${(r.attachments||[]).length} 个附件</small></span><b>在右侧打开 ›</b></button>`).join('')}</div>`:'<p class="quick-picker-empty">图书馆暂无含本地 PDF 附件的文献，可点上方按钮打开电脑 PDF 或先体验内置示例论文。</p>'}
      </div>`;
    $('quick-pick-local').onclick=()=>$('reading-open-file')?.click();
    $('quick-pick-sample').onclick=()=>openReadingSample();
    $('quick-pick-library').onclick=()=>openLibraryStage('originals');
    readingQuickPicker.querySelectorAll('[data-quick-read]').forEach(btn=>btn.onclick=()=>{
      const rec=pdfRecords.find(x=>x.id===btn.dataset.quickRead);
      if(rec)openSplitReadingForRecord(rec);
    });
  }

  function openSplitReadingForRecord(record, cite){
    if(!record)return;
    studioShell?.rememberEditorView();
    const ms=document.querySelector('.manuscript');
    if(typeof closeLibraryStage==='function')closeLibraryStage(false);
    $('reading-mode').hidden=false;
    ms?.classList.add('reading-split');
    $('manuscript-content').hidden=false;
    const ev=cite?{
      attachmentId:cite.dataset.evidenceAttachment,
      location:cite.dataset.citeLocator??(!cite.dataset.evidenceStale?cite.dataset.evidenceLocation:'')??'',
      quote:cite.dataset.evidenceQuote||'',
      boxes:cite.dataset.evidenceBoxes||'',
      annoId:cite.dataset.evidenceAnno||'',
    }:undefined;
    readRecord(record,undefined,undefined,ev);
    if(typeof syncStudioUiState==='function')syncStudioUiState();
  }

  function syncEditorToReading(){
    if(settingUp||!current()){toast('请先打开一篇文稿');return}
    const ed=$('editor');
    let cite=null;
    if(selection&&ed.contains(selection.startContainer)){
      const startEl=selection.startContainer.nodeType===1?selection.startContainer:selection.startContainer.parentElement;
      cite=startEl?.closest?.('[data-cite]')||startEl?.closest?.('#editor > *')?.querySelector?.('[data-cite]')||null;
    }
    if(cite){
      const rec=current().records.find(r=>r.id===cite.dataset.cite)||matchingSource(state.library,{id:cite.dataset.cite});
      if(rec&&(rec.attachments||[]).some(a=>isPdfAttachment(a)||['html','xml'].includes(a.originalFormat))){
        openSplitReadingForRecord(rec,cite);
        return;
      }
    }
    setReadingSplit(true);
  }

  const splitReadingBtn=(()=>{
    const back=$('reading-back');
    if(!back)return null;
    const btn=document.createElement('button');
    btn.type='button';btn.id='reading-split-toggle';btn.className='button small';
    btn.setAttribute('aria-pressed','false');
    btn.textContent='同屏分栏写';
    btn.title='左写作编辑器 + 右文献精读同屏并排联动';
    back.before(btn);
    return btn;
  })();
  function setReadingSplit(on){
    const ms=document.querySelector('.manuscript');
    if(!ms||!splitReadingBtn)return;
    studioShell?.rememberEditorView();
    if(on&&!settingUp&&$('reading-mode').hidden){
      if(typeof closeLibraryStage==='function')closeLibraryStage(false);
      $('reading-mode').hidden=false;
      if(!readingUrl){
        $('reading-title').textContent='选择精读文献';
        $('reading-file-name').textContent='未打开 PDF · 可从下方快速选取';
        $('reading-frame').hidden=true;
        $('reading-tools').hidden=true;
        $('reading-native').disabled=true;
        renderReadingQuickPicker();
        if(readingQuickPicker)readingQuickPicker.hidden=false;
      }
    }
    const active=Boolean(on&&!$('reading-mode').hidden&&!settingUp);
    if(!active&&!readingUrl&&!$('reading-mode').hidden){
      closeReading();
      if(typeof syncStudioUiState==='function')syncStudioUiState();
      return;
    }
    ms.classList.toggle('reading-split',active);
    splitReadingBtn.setAttribute('aria-pressed',String(active));
    splitReadingBtn.textContent=active?'仅看精读':'同屏分栏写';
    if(!$('reading-mode').hidden){
      if(active&&typeof setWritingGuide==='function')setWritingGuide(false);
      $('manuscript-content').hidden=!active;
    }
    if(typeof syncStudioUiState==='function')syncStudioUiState();
    if(active)resumeStudioReading();
  }
  if(splitReadingBtn)splitReadingBtn.onclick=()=>setReadingSplit(!document.querySelector('.manuscript')?.classList.contains('reading-split'));

  function rememberStudioReading(){
    if(currentReading?.projectId){
      const page=reader.getCurrentPage()||currentReading.page;
      studioShell?.rememberReadingView({...currentReading,page});
    }
  }
  function resumeStudioReading(){
    if(readingUrl||settingUp)return;
    const view=studioShell?.getReadingView(current()?.id);
    if(!view)return;
    if(view.source.id)void readAttachment(view.source.id,view.title,undefined,undefined,undefined,view.page);
    else if(view.source.sample)void openReadingSample(undefined,view.page);
    else showReadingPdf(view.blob,view.title,view.name,view.source,undefined,undefined,undefined,view.page);
  }

  function closeReading(){
    studioShell?.rememberEditorView();
    rememberStudioReading();
    currentReading=null;
    readingRequest++;$('reading-mode').hidden=true;$('reading-frame').removeAttribute('src');
    if(readingQuickPicker)readingQuickPicker.hidden=true;
    document.querySelector('.manuscript')?.classList.remove('reading-split');
    if(splitReadingBtn){splitReadingBtn.setAttribute('aria-pressed','false');splitReadingBtn.textContent='同屏分栏写';}
    $('nav-reading')?.removeAttribute('aria-current');
    readingReturn=null;
    reader.close();
    if(readingUrl){URL.revokeObjectURL(readingUrl);readingUrl=null}
    if(readingRestoreAssistant&&!mobileLayout.matches)setAssistantOpen(true);
    readingRestoreAssistant=false;
    if(!$('setup-screen').hidden){if(typeof syncStudioUiState==='function')syncStudioUiState();return;}
    $('manuscript-content').hidden=false;
    if(typeof syncStudioUiState==='function')syncStudioUiState();
  }
  async function readAttachment(id,title,jump,onBack,backLabel,resumePage){
    if(id&&readingUrl&&currentReading?.source?.id===id&&reader.getActiveSource?.()?.id===id&&!$('reading-mode').hidden){
      if($('dialog').open)$('dialog').close();
      await reader.locate?.({
        type:'quote',
        page:jump?.page||resumePage||1,
        quote:jump?.quote||'',
        boxes:jump?.boxes||[],
        annoId:jump?.annoId||'',
      },jump?.annoId||'');
      if(typeof syncStudioUiState==='function')syncStudioUiState();
      if(!resumePage)$('reading-back').focus({preventScroll:true});
      return;
    }
    const request=++readingRequest;let f;
    try{f=await FileStore.get(id)}catch(e){toast('读取本地文件失败：'+e.message);return}
    if(request!==readingRequest)return;
    if(!f||!f.blob){toast('找不到本地原文，请重新添加文件');return}
    if(!/\.pdf$/i.test(f.name||'')&&f.type!=='application/pdf'){toast('阅读模式目前支持 PDF，请打开或下载此附件');return}
    showReadingPdf(f.blob,title,f.name,{id},jump,onBack,backLabel,resumePage);
  }
  function showReadingPdf(blob,title,name,source={},jump,onBack,backLabel,resumePage){
    studioShell?.rememberEditorView();
    rememberStudioReading();
    readingRequest++;
    if(typeof closeLibraryStage==='function')closeLibraryStage(false);
    if(readingQuickPicker)readingQuickPicker.hidden=true;
    readingReturn=onBack||readingReturn;
    $('reading-back').textContent=settingUp?'返回开题设置':readingReturn?(backLabel||'返回写作规划'):'返回写作';
    if(settingUp)$('setup-screen').hidden=true;
    if(!readingUrl)readingRestoreAssistant=!$('workspace').classList.contains('assistant-collapsed');
    if(mobileLayout.matches)closeMobileAssistant(false);
    else if(panel!=='assistant')setAssistantOpen(false);
    if(readingUrl)URL.revokeObjectURL(readingUrl);
    readingUrl=URL.createObjectURL(new Blob([blob],{type:'application/pdf'}));readingName=name||'原文.pdf';
    currentReading={projectId:!settingUp&&!readingPreviewOnly?current()?.id:null,source,title,name:readingName,page:jump?.page||resumePage||1};
    if(!source.id&&!source.sample)currentReading.blob=blob;
    $('reading-title').textContent=title||name||'文献原文';$('reading-file-name').textContent=name||'PDF 原文';
    $('reading-mode').querySelector('.reading-kicker').textContent=source.sample?'文献精读 · 模拟论文':'文献精读';
    $('reading-native').setAttribute('aria-pressed','false');$('reading-native').textContent='原始阅读器';
    $('reading-frame').hidden=false;
    $('reading-frame').src=readingUrl;
    const isSplit=Boolean(document.querySelector('.manuscript')?.classList.contains('reading-split'));
    $('manuscript-content').hidden=!isSplit;
    $('reading-mode').hidden=false;
    $('nav-reading')?.setAttribute('aria-current','page');
    if($('dialog').open)$('dialog').close();
    if(mobileLayout.matches&&$('workspace').classList.contains('mobile-nav-open'))closeMobileNav(false);
    if(!$('documents-panel').hidden||!$('sources-panel').hidden||!$('find-panel').hidden)closeDocuments();
    if(!resumePage)$('reading-back').focus({preventScroll:true});
    reader.open(blob,{...source,title:title||readingName,name:readingName},jump,resumePage);
    window.dispatchEvent(new Event('workbench-reading-context'));
    if(typeof syncStudioUiState==='function')syncStudioUiState();
  }
  async function openReadingSample(jump,resumePage){
    const request=++readingRequest;
    try{
      const response=await fetch(readingSampleFile);
      if(!response.ok)throw new Error();
      const blob=await response.blob();
      if(request!==readingRequest)return;
      showReadingPdf(blob,readingSampleTitle,readingSampleFile,{sample:true},jump,undefined,undefined,resumePage);
    }catch{
      if(request!==readingRequest)return;
      toast('示例 PDF 无法打开，请通过启动器打开工作台后重试。');
    }
  }
  $('nav-reading').onclick=()=>{if(readingUrl)$('reading-title').scrollIntoView({block:'nearest'});else openReadingSample()};
  $('reading-open-file').onclick=()=>$('reading-input').click();
  $('reading-input').onchange=async event=>{
    const file=event.target.files[0];
    event.target.value='';
    if(!file)return;
    const request=++readingRequest;
    try{
      if(!(await file.slice(0,1024).text()).includes('%PDF-'))throw new Error();
      if(request!==readingRequest)return;
      showReadingPdf(file,file.name.replace(/\.pdf$/i,''),file.name);
    }catch{if(request===readingRequest)toast('文件无法读取，请选择有效的 PDF。')}
  };
  $('reading-native').onclick=()=>{
    const native=$('reading-frame');
    const tools=$('reading-tools');
    if(native.hidden&&tools.hidden)return;
    if(!native.hidden&&tools.hidden&&$('reading-native').getAttribute('aria-pressed')==='false')return;
    native.hidden=!native.hidden;tools.hidden=!native.hidden;
    $('reading-native').setAttribute('aria-pressed',String(!native.hidden));
    $('reading-native').textContent=native.hidden?'原始阅读器':'返回精读';
  };
  $('reading-download').onclick=()=>{if(!readingUrl)return;const a=document.createElement('a');a.href=readingUrl;a.download=readingName;a.click();toast('已开始下载 PDF')};
  function isPdfAttachment(file){
    return /\.pdf$/i.test(file.name||'')||file.type==='application/pdf';
  }
  function parseMedicalXml(text){
    const documentXml=new DOMParser().parseFromString(text,'application/xml');
    const body=documentXml.querySelector('article > body');
    if(documentXml.querySelector('parsererror')||!body)throw Error('未找到可读取的 XML 正文。');
    return body;
  }
  const pendingMedicalOriginals=new Map();
  function acquireMedicalOriginal(record){
    const id=record.pmcid;
    if(pendingMedicalOriginals.has(id))return pendingMedicalOriginals.get(id);
    const acquire=async()=>{
      const stored=matchingSource(state.library,record);
      let shared;
      try{shared=JSON.parse(localStorage.getItem(key))?.library?.find(item=>item.pmcid===id)}catch{}
      const archived=[...(stored?.attachments||[]),...(shared?.attachments||[])];
      for(const attachment of archived.filter(item=>item.originalFormat==='xml')){
        if(!(await FileStore.get(attachment.id))?.blob)continue;
        if(!stored&&shared)state.library.unshift(normalizeLibraryRecord(shared));
        else if(stored&&!stored.attachments.some(item=>item.id===attachment.id))stored.attachments.push(attachment);
        return {attachment};
      }
      const response=await fetch('/api/literature/medical-original?'+new URLSearchParams({pmcid:id}));
      if(!response.ok){
        const data=await response.json().catch(()=>({}));
        throw Error(data.error?.message||'无法取得开放 XML，请从来源页查看。');
      }
      const blob=await response.blob();
      parseMedicalXml(await blob.text());
      return window.workbenchChatReferences.saveOriginal({...record,medicalXml:true},blob,'xml');
    };
    const job=navigator.locks?navigator.locks.request('zhixu-medical-original:'+id,acquire):acquire();
    const pending=job.finally(()=>pendingMedicalOriginals.delete(id));
    pendingMedicalOriginals.set(id,pending);
    return pending;
  }
  function originalAction(record){
    const saved=matchingSource(state.library,record);
    if([...(saved?.attachments||[]),...(record.attachments||[])].some(isPdfAttachment))return '读本地 PDF';
    if([...(saved?.attachments||[]),...(record.attachments||[])].some(a=>a.originalFormat==='html'))return '读本地 HTML';
    if([...(saved?.attachments||[]),...(record.attachments||[])].some(a=>a.originalFormat==='xml'))return '读本地 XML';
    if(record.medicalXml||saved?.medicalXml)return '查看或收录开放原文';
    if(record.fulltextUrl||saved?.fulltextUrl)return '查看 PMC 原文';
    if(record.docId&&record.hasFulltext)return '从万方获取并收录';
    if(record.provider==='doab'&&record.url)return '查看图书原文';
    if(record.pmid)return '查看题录或添加 PDF';
    if(record.url||record.doi)return '查看原文入口';
    return '添加已有 PDF';
  }
  function originalDialog(record,onBack,url='',backLabel){
    const pubmedOnly=record.pmid&&!record.fulltextUrl;
    const publisher=pubmedOnly&&/^10\.\d{4,9}\/\S+$/i.test(record.doi)?'https://doi.org/'+record.doi.split('/').map(encodeURIComponent).join('/'):'';
    dialog(`<h2>${escape(record.title)}</h2><p>${pubmedOnly?'这条题录尚未定位到 PMC 全文。已有 PDF 可在这里收录。':url?'从来源页面获取 PDF 后，可在这里收录到同一条文献。':'选择与这条题录对应的 PDF，保存后可从图书馆反复阅读。'}</p>
      ${url?`<a class="button small" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${pubmedOnly?'打开 PubMed 题录':'打开原文页面'}</a>`:''}
      ${publisher?`<a class="button small" href="${escape(publisher)}" target="_blank" rel="noopener noreferrer">打开出版方页面</a>`:''}
      ${record.pmcid?`<button id="original-medical-xml" type="button" class="button small">${record.medicalXml?'收录并阅读开放 XML':'查找可收录的开放 XML'}</button>`:''}
      <div class="form-stack"><label>收录已有 PDF<input type="file" accept=".pdf,application/pdf" id="original-file"></label></div>
      <p role="status" id="original-status"></p><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button><button type="button" class="button primary" id="original-store" disabled>保存并阅读</button></div>`);
    const input=$('original-file'),button=$('original-store'),status=$('original-status');
    if(record.docId&&temporaryOriginalLinks.has(record.docId)){
      const renew=document.createElement('button');
      renew.type='button';renew.className='text-button';renew.textContent='链接失效，重新查询';
      renew.onclick=()=>{
        temporaryOriginalLinks.delete(record.docId);
        openFulltext(record.docId,record.title,'read',undefined,onBack,record);
      };
      status.before(renew);
    }
    if(onBack){
      const modal=$('dialog');
      const cancel=()=>{if(input.isConnected){modal.close();onBack()}};
      $('dialog-content').querySelector('[data-close]').onclick=cancel;
      const onEscape=event=>{if(input.isConnected){event.preventDefault();cancel()}};
      modal.addEventListener('cancel',onEscape);
      modal.addEventListener('close',()=>modal.removeEventListener('cancel',onEscape),{once:true});
    }
    input.onchange=()=>{button.disabled=!input.files.length;status.textContent=''};
    const xmlButton=$('original-medical-xml');
    if(xmlButton)xmlButton.onclick=async()=>{
      xmlButton.disabled=true;input.disabled=true;button.disabled=true;
      status.textContent='正在取得开放原文…';
      try{
        const stored=await acquireMedicalOriginal(record);
        if(xmlButton.isConnected&&$('dialog').open)await openAttachment(stored.attachment.id,false,onBack);
      }catch(error){status.textContent=error.message}
      finally{xmlButton.disabled=false;input.disabled=false;button.disabled=!input.files.length}
    };
    button.onclick=async()=>{
      const file=input.files[0];if(!file)return;
      button.disabled=true;input.disabled=true;
      try{
        const stored=await window.workbenchChatReferences.saveOriginal(record,file);
        if(record.docId)temporaryOriginalLinks.delete(record.docId);
        if(button.isConnected&&$('dialog').open)showReadingPdf(file,record.title,file.name,{id:stored.attachment.id},undefined,onBack,backLabel);
      }catch(error){status.textContent=error.message}
      finally{input.disabled=false;button.disabled=false}
    };
  }
  function parseEvidencePage(loc){
    const raw=String(loc||'');
    return Number(raw.match(/第\s*(\d+)\s*页/)?.[1]||raw.match(/^\s*(\d+)\s*$/)?.[1]||raw.match(/\bp\.?\s*(\d+)\b/i)?.[1])||0;
  }
  function parseEvidenceBoxes(raw){
    if(Array.isArray(raw))return raw;
    if(typeof raw!=='string'||!raw.trim())return [];
    try{const list=JSON.parse(raw);return Array.isArray(list)?list:[];}catch{return [];}
  }
  function readRecord(record,onBack,backLabel,evidence){
    const saved=matchingSource(state.library,record);
    const known=saved?withSourceMetadata(saved,record):record;
    const r={...record,...known,docId:known.docId||record.docId,hasFulltext:known.hasFulltext||record.hasFulltext};
    r.attachments=[...new Map([...(saved?.attachments||[]),...(record.attachments||[])].map(file=>[file.id,file])).values()];
    const pdfs=(r.attachments||[]).filter(isPdfAttachment);
    const page=parseEvidencePage(evidence?.location);
    const boxes=parseEvidenceBoxes(evidence?.boxes);
    const jump=(page>0||evidence?.quote||boxes.length||evidence?.annoId)?{
      page:page>0?page:1,
      quote:evidence?.quote||'',
      boxes,
      annoId:evidence?.annoId||'',
    }:undefined;
    const citedFile=r.attachments.find(file=>file.id===evidence?.attachmentId);
    if(citedFile && (['html','xml'].includes(citedFile.originalFormat)||/\.(txt|html?|xml)$/i.test(citedFile.name||''))){
      openAttachment(citedFile.id,false,onBack,evidence);return;
    }
    const citedPdf=(citedFile&&isPdfAttachment(citedFile))?citedFile.id:
      (!evidence?.attachmentId&&jump&&pdfs.length===1)?pdfs[0].id:'';
    if(citedPdf){
      readAttachment(citedPdf,r.title,jump,onBack,backLabel);return;
    }
    if(evidence?.attachmentId&&!citedFile){
      toast('原关联 PDF 附件已移除，请重新收录后再定位原文');
      if(!pdfs.length&&!r.fulltextUrl&&!r.url&&!r.doi)return;
    }
    const url=sourceLink(r.fulltextUrl)||sourceLink(r.url)||(/^10\.\d{4,9}\/\S+$/i.test(r.doi)
      ? 'https://doi.org/'+r.doi.split('/').map(encodeURIComponent).join('/')
      : '');
    
    if(!pdfs.length){
      const html=r.attachments.find(a=>['html','xml'].includes(a.originalFormat));
      if(html){openAttachment(html.id,false,onBack,evidence);return}
      if(url&&r.type==='EB'){window.open(url,'_blank','noopener,noreferrer');return}
      if(r.fulltextUrl||r.medicalXml){originalDialog(r,onBack,url,backLabel);return}
      if(r.docId&&r.hasFulltext)return openFulltext(r.docId,r.title,'read',undefined,onBack,r);
      originalDialog(r,onBack,url,backLabel);
      return;
    }
    if(pdfs.length===1){readAttachment(pdfs[0].id,r.title,jump,onBack,backLabel);return}
    dialog(`<h2>选择要阅读的原文</h2><p class="muted">${escape(r.title)}</p><div class="attachment-list">${pdfs.map(a=>`<button type="button" class="button" data-read-choice="${escape(a.id)}">${escape(a.name||'PDF 原文')}</button>`).join('')}</div><div class="dialog-actions"><button class="button" data-close>取消</button></div>`);
    $('dialog-content').querySelectorAll('[data-read-choice]').forEach(b=>b.onclick=()=>readAttachment(b.dataset.readChoice,r.title,jump,onBack,backLabel));
  }
  $('reading-back').onclick=()=>{
    const onBack=readingReturn;
    closeReading();
    if(onBack){onBack();return;}
    if(readingPreviewOnly){
      readingPreviewOnly=false;$('workspace').classList.remove('reading-preview-only');
      const url=new URL(location.href);url.searchParams.delete('reading-demo');history.replaceState(null,'',url);
      if(state.completed&&current())workspace();else if(state.completed)projectSetup();else onboarding();
    }else if(settingUp){$('setup-screen').hidden=false;$('manuscript-content').hidden=true;$('setup-screen').querySelector('button')?.focus({preventScroll:true})}
    else $('editor').focus({preventScroll:true});
  };
  function attachmentRow(a,editable){
    return `<div class="attachment-row"><span class="attachment-icon" aria-hidden="true">▣</span><span class="attachment-name" title="${escape(a.name||'附件')}">${escape(a.name||'附件')}</span><small>${escape(fileSize(a.size||0))}</small>${/\.pdf$/i.test(a.name||'')||a.type==='application/pdf'?`<button type="button" class="text-button" data-attach-read="${escape(a.id)}">阅读</button>`:''}<button type="button" class="text-button" data-attach-open="${escape(a.id)}">打开</button><button type="button" class="text-button" data-attach-download="${escape(a.id)}">下载</button>${editable?`<button type="button" class="text-button danger" data-attach-remove="${escape(a.id)}">移除</button>`:''}</div>`;
  }
  function locateOriginalText(root,evidence,blocks){
    if(!evidence)return;
    let quote=evidence.quote?.trim();
    const location=evidence.location?.trim();
    const normalize=value=>value.replace(/\s+/g,' ').trim();
    const candidates=[...blocks];
    const section=location&&[...root.querySelectorAll('h3')].find(el=>location.includes(el.textContent.trim()));
    const paragraph=Number(location?.match(/第\s*(\d+)\s*段/)?.[1]);
    const indexed=/^(TXT|HTML|XML) 第 \d+ 段$/.test(location);
    const selected=indexed?candidates[paragraph-1]:
      section&&paragraph>0?candidates.filter(el=>el.dataset.originalSection===section.dataset.originalSection)[paragraph-1]:null;
    const match=(indexed && selected)||(quote&&candidates.find(el=>normalize(el.textContent).includes(normalize(quote))))||selected||section;
    if(!match)return;
    const text=match.textContent;
    let index=quote?text.indexOf(quote):-1;
    if(indexed && match===root){
      let n=0;
      for(const line of text.matchAll(/[^\r\n]+/g)){
        if(!line[0].trim()||++n!==paragraph)continue;
        const pos=quote?line[0].indexOf(quote):-1;
        index=line.index+Math.max(0,pos);
        if(pos<0)quote=line[0];
        break;
      }
    }
    if(index>=0){
      const mark=document.createElement('mark');
      mark.textContent=quote;
      match.replaceChildren(text.slice(0,index),mark,text.slice(index+quote.length));
      mark.scrollIntoView({block:'center'});
    }else{
      match.classList.add('original-position');
      match.scrollIntoView({block:'center'});
    }
  }
  async function openAttachment(id,download,onBack,evidence){
    let f;
    try{f=await FileStore.get(id)}catch(e){toast('读取本地文件失败：'+e.message);return}
    if(!f||!f.blob){toast('本地文件已不存在，请重新收录');return}
    if(!download&&(/\.xml$/i.test(f.name||'')||/^(application|text)\/xml$/.test(f.type))){
      try{
        const body=parseMedicalXml(await f.blob.text());
        dialog(`<h2>${escape(f.name.replace(/\.xml$/i,''))}</h2><div id="medical-original-text" class="detail-section"></div><div class="dialog-actions"><button type="button" class="button" data-close>返回</button><button type="button" class="button small" id="export-medical-original">导出原始 XML</button></div>`);
        const preview=$('medical-original-text');
        let heading=0;
        for(const node of body.querySelectorAll('title,p')){
          if(node.matches('p p'))continue;
          const paragraph=document.createElement(node.localName==='title'?'h3':'p');
          if(node.localName==='title')heading++;
          paragraph.dataset.originalSection=String(heading);
          paragraph.textContent=node.textContent.trim();
          if(paragraph.textContent)preview.append(paragraph);
        }
        locateOriginalText(preview,evidence,preview.querySelectorAll('p'));
        $('export-medical-original').onclick=()=>exportOriginal(f.blob,f.name);
        if(onBack)$('dialog-content').querySelector('[data-close]').onclick=()=>{$('dialog').close();onBack()};
      }catch(error){toast(error.message)}
      return;
    }
    if(!download && (/\.txt$/i.test(f.name)||(f.type==='text/plain'&&!/\.html?$/i.test(f.name)))){
      dialog(`<h2>${escape(f.name)}</h2><p class="preserve-lines" id="txt-original-text"></p><div class="dialog-actions"><button class="button" data-close>返回</button></div>`);
      const el=$('txt-original-text');
      el.textContent=await f.blob.text();
      locateOriginalText(el,evidence,[el]);
      if(onBack)$('dialog-content').querySelector('[data-close]').onclick=()=>{$('dialog').close();onBack()};
      return;
    }
    if(!download&&(/\.html?$/i.test(f.name)||f.type==='text/html')){
      const template=document.createElement('template');
      template.innerHTML=await f.blob.text();
      template.content.querySelectorAll('script,style,noscript,template,iframe,object').forEach(el=>el.remove());
      template.content.querySelectorAll('p,div,br,li,h1,h2,h3,tr').forEach(el=>el.after('\n'));
      dialog(`<h2>${escape(f.name)}</h2><p class="preserve-lines" id="html-original-text"></p><div class="dialog-actions"><button class="button" data-close>返回</button><button class="button" id="export-html-original">导出原文件</button></div>`);
      $('html-original-text').textContent=template.content.textContent.trim();
      locateOriginalText($('html-original-text'),evidence,[$('html-original-text')]);
      $('export-html-original').onclick=()=>exportOriginal(f.blob,f.name);
      if(onBack)$('dialog-content').querySelector('[data-close]').onclick=()=>{$('dialog').close();onBack()};
      return;
    }
    const u=URL.createObjectURL(f.blob),a=document.createElement('a');
    a.href=u;a.rel='noopener';
    if(download){a.download=f.name||'附件';a.click();toast('已开始下载')}
    else{a.target='_blank';a.click()}
    setTimeout(()=>URL.revokeObjectURL(u),60000);
  }
  function bindAttachmentRows(root,r,afterChange){
    root.querySelectorAll('[data-attach-read]').forEach(b=>b.onclick=()=>readAttachment(b.dataset.attachRead,r.title));
    root.querySelectorAll('[data-attach-open]').forEach(b=>b.onclick=()=>openAttachment(b.dataset.attachOpen,false));
    root.querySelectorAll('[data-attach-download]').forEach(b=>b.onclick=()=>openAttachment(b.dataset.attachDownload,true));
    root.querySelectorAll('[data-attach-remove]').forEach(b=>b.onclick=async()=>{
      const id=b.dataset.attachRemove;
      const previous=r.attachments;r.attachments=(r.attachments||[]).filter(x=>x.id!==id);
      b.disabled=true;
      if(!await commitRemoval(()=>{r.attachments=previous})){b.disabled=false;toast('保存失败，未移除附件');return}
      if(!backupRefs(state).some(a=>a.id===id)){try{await FileStore.del(id)}catch(_){toast('附件关联已移除，但本地文件清理失败');if(afterChange)afterChange();return}}
      if(afterChange)afterChange();toast('附件已移除');
    });
  }
  async function collectFiles(input,r){
    const files=[...(input?.files||[])];
    for(const f of files){
      const id=uid();
      await FileStore.put(id,f,{workId:r.id,storageScope:'user_private',fileName:f.name});
      (r.attachments ||= []).push({id,name:f.name,type:f.type||'',size:f.size,storageScope:'user_private',addedAt:Date.now()});
    }
    return files.length;
  }
  function renderMyLibrary(focusId){
    const p=current();
    const query=($('my-library-query')?.value||'').trim().toLocaleLowerCase();
    const mat=$('my-material-filter')?.value||'';
    const cat=$('my-category-filter')?.value||'';
    const mine=state.library.filter(r=>r.sourceType==='personal');
    const list=mine.filter(r=>{
      if(mat&&r.material!==mat)return false;
      if(cat&&!(r.categories||[]).includes(cat))return false;
      if(!query)return true;
      return searchableRecord(r,query);
    });
    $('my-library-count').textContent=mine.length;
    $('library-all-count').textContent=state.library.length;
    const cards=list.length?list.map(r=>`<article class="record"><h3>${escape(r.title)}</h3><p class="meta">${escape(r.author||'整理者待补充')} · ${escape(r.year||'年份待补充')}${r.source?' · '+escape(r.source):''}</p><div class="record-status">${materialLabel(r)?`<span class="badge material">${escape(materialLabel(r))}</span>`:''}<span class="badge ${sourceInfo(r).cls}">来源：${sourceInfo(r).label}</span>${(r.attachments||[]).length?`<span class="badge attachment">${r.attachments.length} 个原始文件</span>`:''}${categoryNames(r).map(n=>`<span class="badge category">${escape(n)}</span>`).join('')}</div><div class="record-actions"><button class="button small" data-lib-read="${escape(r.id)}">阅读原文</button><button class="button small" data-lib-detail="${escape(r.id)}">查看资料</button><button class="button small" data-lib-edit="${escape(r.id)}">编辑</button><button class="button small" data-lib-insert="${escape(r.id)}">插入引用</button><button class="button small" data-lib-project="${escape(r.id)}">加入当前项目</button></div></article>`).join(''):'<p class="record-empty">我的文献还没有内容。点「＋ 收录文献」，把在线检索里没有的期刊、古籍、数据资料、个人论文等连同原始文件一起存进来。</p>';
    $('record-list').innerHTML=`<div class="library-toolbar"><div class="toolbar-row"><button type="button" class="button small primary" id="my-add">＋ 收录文献</button><button type="button" class="button small" id="my-import">从文件导入</button><button type="button" class="button small" id="my-batch-manage">批量管理 / 导出</button><button type="button" class="button small" id="my-all">查看整个图书馆</button></div><label class="sr-only" for="my-library-query">搜索我的文献</label><input id="my-library-query" type="search" placeholder="搜索我的文献：题名、作者、笔记" autocomplete="off" value="${escape(query)}"><div class="toolbar-row"><label class="sr-only" for="my-material-filter">按资料性质筛选</label><select id="my-material-filter"><option value="">全部资料性质</option>${Object.entries(materialTypes).map(([v,t])=>`<option value="${v}" ${mat===v?'selected':''}>${t}</option>`).join('')}</select><label class="sr-only" for="my-category-filter">按分类筛选</label><select id="my-category-filter"><option value="">全部分类</option>${state.categories.map(c=>`<option value="${escape(c.id)}" ${cat===c.id?'selected':''}>${escape(c.name)}</option>`).join('')}</select></div><p class="library-note">「我的文献」是自己收录的资料，与在线检索结果一起保存在图书馆；原始文件留在本机，可在「文档 → 我的资料」里打开。</p><p class="search-result-count">我的文献 ${mine.length} 条 · 当前显示 ${list.length} 条</p></div>${cards}`;
    $('my-library-query').oninput=()=>renderMyLibrary('my-library-query');
    $('my-material-filter').onchange=()=>renderMyLibrary('my-material-filter');
    $('my-category-filter').onchange=()=>renderMyLibrary('my-category-filter');
    $('my-add').onclick=openPersonalDialog;
    $('my-import').onclick=()=>openImportDialog({target:'library'});
    $('my-batch-manage').onclick=()=>openLibraryStage('personal',{batch:true});
    $('my-all').onclick=()=>{view='libraryAll';renderRecords()};
    $('record-list').querySelectorAll('[data-lib-read]').forEach(b=>b.onclick=()=>{const r=state.library.find(x=>x.id===b.dataset.libRead);if(r)readRecord(r)});
    $('record-list').querySelectorAll('[data-lib-insert]').forEach(b=>b.onclick=()=>insertFromLibrary(b.dataset.libInsert));
    $('record-list').querySelectorAll('[data-lib-project]').forEach(b=>b.onclick=()=>addLibraryToProject(b.dataset.libProject));
    $('record-list').querySelectorAll('[data-lib-detail]').forEach(b=>b.onclick=()=>showLibraryDetail(b.dataset.libDetail));
    $('record-list').querySelectorAll('[data-lib-edit]').forEach(b=>b.onclick=()=>editLibraryRecord(b.dataset.libEdit));
    if(focusId){const el=$(focusId);if(el){el.focus({preventScroll:true});if(el.setSelectionRange)el.setSelectionRange(el.value.length,el.value.length)}}
  }
  function renderPersonalDocs(){
    const el=$('personal-doc-list');if(!el)return;
    const mine=state.library.filter(r=>r.sourceType==='personal');
    el.innerHTML=mine.length?mine.map(r=>`<button type="button" class="personal-doc-row" data-personal-doc="${escape(r.id)}"><span><strong>${escape(r.title)}</strong><small>${escape(materialLabel(r)||'我的文献')} · ${(r.attachments||[]).length} 个原始文件</small></span><b aria-hidden="true">›</b></button>`).join(''):'<p class="documents-empty">还没有收录自己的资料。</p>';
    el.querySelectorAll('[data-personal-doc]').forEach(b=>b.onclick=()=>showLibraryDetail(b.dataset.personalDoc));
  }
  function renderGlobalLibrary(focusId){
    const p=current();
    const query=($('library-global-query')?.value||'').trim().toLocaleLowerCase();
    const src=$('library-source-filter')?.value||'';
    const originalsOnly=Boolean($('library-originals-only')?.checked);
    const cat=$('library-category-filter')?.value||'';
    const list=state.library.filter(r=>{
      if(src&&r.sourceType!==src)return false;
      if(originalsOnly&&!(r.attachments||[]).some(a=>isPdfAttachment(a)||['html','xml'].includes(a.originalFormat)))return false;
      if(cat&&!(r.categories||[]).includes(cat))return false;
      if(!query)return true;
      return searchableRecord(r,query);
    });
    $('library-all-count').textContent=state.library.length;
    const srcOptions=`<option value="">全部来源</option><option value="catalog" ${src==='catalog'?'selected':''}>在线检索</option><option value="personal" ${src==='personal'?'selected':''}>个人</option><option value="sample" ${src==='sample'?'selected':''}>示例</option>`;
    const catOptions=`<option value="">全部分类</option>${state.categories.map(c=>`<option value="${escape(c.id)}" ${cat===c.id?'selected':''}>${escape(c.name)}</option>`).join('')}`;
    const cards=list.length?list.map(r=>`<article class="record"><h3>${escape(r.title)}</h3><p class="meta">${escape(r.author||'作者待补充')} · ${escape(r.year||'年份待补充')}${r.source?' · '+escape(r.source):''}</p><div class="record-status"><span class="badge ${sourceInfo(r).cls}">来源：${sourceInfo(r).label}</span><span class="badge ${recordAvailability(r)==='全文状态待确认'?'citation-only':availClass(r.availability)}">${recordAvailability(r)}</span>${materialLabel(r)?`<span class="badge material">${escape(materialLabel(r))}</span>`:''}${(r.attachments||[]).length?`<span class="badge attachment">${r.attachments.length} 个原始文件</span>`:''}${categoryNames(r).map(n=>`<span class="badge category">${escape(n)}</span>`).join('')}</div><div class="record-actions"><button class="button small" data-lib-read="${escape(r.id)}">阅读原文</button><button class="button small" data-lib-insert="${escape(r.id)}">插入引用</button><button class="button small" data-lib-project="${escape(r.id)}">加入当前项目</button><button class="button small" data-lib-detail="${escape(r.id)}">查看题录</button><button class="button small" data-lib-edit="${escape(r.id)}">编辑分类</button></div></article>`).join(''):'<p class="record-empty">文献库还没有匹配的题录。可从「检索」加入在线结果，或用「＋ 我的文献」收录自己的资料。</p>';
    $('record-list').innerHTML=`<div class="library-toolbar"><button type="button" class="button small" id="library-book-search">在线检索（万方／书籍／古籍）</button><label class="sr-only" for="library-global-query">搜索图书馆</label><input id="library-global-query" type="search" placeholder="搜索图书馆：题名、作者、关键词" autocomplete="off" value="${escape(query)}"><div class="toolbar-row"><label class="sr-only" for="library-source-filter">按来源筛选</label><select id="library-source-filter">${srcOptions}</select><label class="sr-only" for="library-category-filter">按分类筛选</label><select id="library-category-filter">${catOptions}</select></div><label class="check-line"><input type="checkbox" id="library-originals-only" ${originalsOnly?'checked':''}>只看已收录原文</label><p class="library-note">图书馆跨项目保存：在线检索结果可「加入图书馆」，自己的文献可连原始文件一起收录。题录保存在浏览器，原始文件存放在本地文件库；引用前请核对原文。</p><p class="search-result-count">共 ${state.library.length} 条 · 当前显示 ${list.length} 条</p></div>${cards}`;
    $('library-book-search').onclick=openBookSearch;
    $('library-global-query').oninput=()=>renderGlobalLibrary('library-global-query');
    $('library-originals-only').onchange=()=>renderGlobalLibrary();
    $('library-source-filter').onchange=()=>renderGlobalLibrary('library-source-filter');
    $('library-category-filter').onchange=()=>renderGlobalLibrary('library-category-filter');
    $('record-list').querySelectorAll('[data-lib-read]').forEach(b=>b.onclick=()=>{const r=state.library.find(x=>x.id===b.dataset.libRead);if(r)readRecord(r)});
    $('record-list').querySelectorAll('[data-lib-insert]').forEach(b=>b.onclick=()=>insertFromLibrary(b.dataset.libInsert));
    $('record-list').querySelectorAll('[data-lib-project]').forEach(b=>b.onclick=()=>addLibraryToProject(b.dataset.libProject));
    $('record-list').querySelectorAll('[data-lib-detail]').forEach(b=>b.onclick=()=>showLibraryDetail(b.dataset.libDetail));
    $('record-list').querySelectorAll('[data-lib-edit]').forEach(b=>b.onclick=()=>editLibraryRecord(b.dataset.libEdit));
    if(focusId){const el=$(focusId);if(el){el.focus({preventScroll:true});if(el.setSelectionRange)el.setSelectionRange(el.value.length,el.value.length)}}
  }
  function openPersonalDialog(opts){
    return libraryStageApi.openPersonalDialog(opts);
  }
  function openLibrarySettings(){
    const render=()=>dialog(`<h2>文献库分类设置</h2><p class="muted">分类跨项目保存。删除分类不会删除文献，相关文献会回到「未分类」。</p><div class="category-list">${state.categories.map(c=>`<div class="category-row"><input data-category-id="${escape(c.id)}" value="${escape(c.name)}" aria-label="分类名称"><button class="button small" data-category-delete="${escape(c.id)}" ${c.builtin?'disabled':''}>${c.builtin?'默认':'删除'}</button></div>`).join('')}</div><label>新增分类<input id="new-category" placeholder="例如：学位论文"></label><div class="dialog-actions"><button class="button primary" id="add-category">新增分类</button><button class="button" data-close>完成</button></div>`);
    render();
    $('add-category').onclick=async()=>{const v=$('new-category').value.trim();if(!v){toast('请输入分类名称');return}state.categories.push({id:uid(),name:v});if(!await saveAndWait())return;openLibrarySettings();if($('new-category'))$('new-category').focus();toast('分类已新增')};
    $('dialog-content').querySelectorAll('[data-category-id]').forEach(input=>input.onchange=async()=>{const c=state.categories.find(x=>x.id===input.dataset.categoryId);if(c){const v=input.value.trim();if(v){c.name=v;if(!await saveAndWait())return;renderRecords();toast('分类已重命名')}}});
    $('dialog-content').querySelectorAll('[data-category-delete]:not([disabled])').forEach(b=>b.onclick=async()=>{
      const id=b.dataset.categoryDelete;
      state.categories=state.categories.filter(x=>x.id!==id);
      const reset=list=>(list||[]).forEach(r=>{r.categories=(r.categories||[]).filter(x=>x!==id);if(!r.categories.length)r.categories=['uncategorized']});
      reset(state.library);state.projects.forEach(p=>reset(p.records));
      if(!await saveAndWait())return;
      openLibrarySettings();renderRecords();toast('分类已删除，相关文献已回到未分类');
    });
  }
  function editLibraryRecord(id){
    const r=state.library.find(x=>x.id===id);if(!r)return;
    const attHtml=(r.attachments||[]).length?`<div class="detail-section"><h3>已收录的原始文件</h3><div class="attachment-list">${r.attachments.map(a=>attachmentRow(a,true)).join('')}</div></div>`:'';
    dialog(`<h2>编辑图书馆资料</h2><form id="edit-library-form" class="form-stack"><label>题名 / 资料名称（必填）<input name="title" value="${escape(r.title)}" required></label><div class="form-row"><label>文献类型<select name="type">${Object.entries(refTypes).map(([v,t])=>`<option value="${v}" ${r.type===v?'selected':''}>${t}</option>`).join('')}</select></label><label>资料性质<select name="material"><option value="">未指定</option>${materialOptions(r.material)}</select></label></div><label>作者 / 整理者<input name="author" value="${escape(r.author||'')}"></label><div class="form-row"><label>年份<input name="year" value="${escape(r.year||'')}"></label><label>来源 / 出处<input name="source" value="${escape(r.source||'')}"></label></div><div class="form-row"><label>卷<input name="volume" value="${escape(r.volume||'')}"></label><label>期<input name="issue" value="${escape(r.issue||'')}"></label><label>页码<input name="pages" value="${escape(r.pages||'')}"></label></div><label>DOI / 编号<input name="doi" value="${escape(r.doi||'')}"></label><label>摘要或说明<textarea name="abstract" rows="3">${escape(r.abstract||'')}</textarea></label><label>全文内容 / 阅读笔记<textarea name="note" rows="3">${escape(r.note||'')}</textarea></label>${attHtml}<label>追加原始文件（可多选）<input type="file" id="edit-files" multiple></label><label>来源<select name="sourceType"><option value="catalog" ${r.sourceType==='catalog'?'selected':''}>在线检索</option><option value="personal" ${r.sourceType==='personal'?'selected':''}>个人</option><option value="sample" ${r.sourceType==='sample'?'selected':''}>示例</option></select></label><label>全文状态（请人工确认，附件不等于全文）<select name="availability">${r.availability==='unconfirmed'?'<option value="unconfirmed" selected>全文状态待确认</option>':''}<option value="citation" ${r.availability==='citation'?'selected':''}>仅题录</option><option value="abstract" ${r.availability==='abstract'?'selected':''}>有摘要</option><option value="fulltext" ${r.availability==='fulltext'?'selected':''}>有全文</option></select></label><label>归入分类</label><div class="category-checks">${categoryCheckboxes(r.categories||[])}</div><div class="dialog-actions"><button class="button" type="button" data-close>取消</button><button class="button primary">保存修改</button></div></form>`);
    bindAttachmentRows($('dialog-content'),r,()=>editLibraryRecord(id));
    $('edit-library-form').onsubmit=async e=>{
      e.preventDefault();const f=new FormData(e.target);const title=String(f.get('title')||'').trim();
      if(!title){toast('题名不能为空');return}
      ['type','material','author','year','source','volume','issue','pages','doi','abstract','note','sourceType','availability'].forEach(k=>r[k]=String(f.get(k)||'').trim());
      r.title=title;r.categories=selectedCategories(e.target);if(!r.categories.length)r.categories=['uncategorized'];
      let n=0;
      try{n=await collectFiles($('edit-files'),r)}catch(err){toast('原始文件保存失败：'+err.message);return}
      r.availabilityConfirmed=r.availability!=='unconfirmed';
      r.origin=r.sourceType==='catalog'?'在线检索':r.sourceType==='sample'?'示例库':'个人提供';
      normalizeLibraryRecord(r);
      state.projects.forEach(p=>(p.records||[]).forEach(pr=>{if(pr.id!==id)return;const changed=['title','type','author','year','source','volume','issue','pages','doi'].some(k=>String(pr[k]||'').trim()!==String(r[k]||'').trim());Object.assign(pr,{title:r.title,type:r.type,material:r.material,author:r.author,year:r.year,source:r.source,volume:r.volume,issue:r.issue,pages:r.pages,doi:r.doi,abstract:r.abstract,note:r.note,availability:r.availability,availabilityConfirmed:r.availabilityConfirmed,sourceType:r.sourceType,origin:r.origin,categories:[...r.categories],attachments:[...(r.attachments||[])]});if(changed){const target=p===current()?$('editor'):document.createElement('div');if(p!==current())target.innerHTML=p.html||'';target.querySelectorAll('[data-cite]').forEach(c=>{if(c.dataset.cite===id){c.dataset.verify='exists';if(c.dataset.evidenceQuote)c.dataset.evidenceStale='1';if(c.dataset.aiReview)c.dataset.aiReviewStale='1'}});p.html=target.innerHTML}}));
      if(!await saveAndWait()){toast('资料尚未保存，请重试');return}
      $('dialog').close();renderRecords();renderSideSources();renderPersonalDocs();updateDocument();toast('图书馆资料已更新');
    };
  }
  function showLibraryDetail(id){
    const r=state.library.find(x=>x.id===id);if(!r)return;
    const atts=r.attachments||[];
    const mat=materialLabel(r)?`<span class="badge material">${escape(materialLabel(r))}</span>`:'';
    const attHtml=atts.length?`<div class="detail-section"><h3>原始文件（${atts.length}）</h3><div class="attachment-list">${atts.map(a=>attachmentRow(a,true)).join('')}</div><p class="search-note">可打开、下载或移除原件。网页版还会尝试将原件保存到工作台服务器。</p></div>`:'';
    const noteHtml=r.note?`<div class="detail-section"><h3>全文内容 / 阅读笔记</h3><p class="preserve-lines">${escape(r.note)}</p></div>`:'';
    const url=sourceLink(r.url);
    const bookNote=bookSourceNote(r);
    const bookDetails=r.type==='M'?[r.containerTitle&&'收录于 '+r.containerTitle,r.edition,r.isbn&&'ISBN '+r.isbn].filter(Boolean).join(' · '):'';
    dialog(`<h2>${escape(r.title)}</h2><p>${escape(reference(r))}</p>${r.abstract?`<div class="detail-section"><h3>摘要或说明</h3><p>${escape(r.abstract)}</p></div>`:''}${noteHtml}${attHtml}${bookNote?`<p class="search-note">${escape(bookNote)}</p>`:''}<div class="detail-section"><h3>来源与分类</h3><p><span class="badge ${sourceInfo(r).cls}">来源：${sourceInfo(r).label}</span> <span class="badge ${recordAvailability(r)==='全文状态待确认'?'citation-only':availClass(r.availability)}">${recordAvailability(r)}</span> ${mat} ${categoryNames(r).map(n=>`<span class="badge category">${escape(n)}</span>`).join('')}</p></div>${r.doi?`<div class="detail-section"><h3>DOI / 编号</h3><p>${escape(r.doi)}</p></div>`:''}<p class="muted">加入于 ${formatTime(r.addedAt)}。自己收录的资料请对照原文核对后再引用。</p><div class="dialog-actions"><button class="button" data-close>关闭</button><button class="button" id="lib-detail-project">加入当前项目</button><button class="button" id="lib-detail-edit">编辑资料</button><button type="button" class="button" id="lib-attach-original">添加已有 PDF</button><button class="button" id="lib-detail-delete">从图书馆移除</button></div>`);
    window.ZhixuModules.mountEvidence($('lib-detail-edit').closest('.dialog-actions'),[r]);
    if(bookDetails||url||r.pmid||r.sourceRefs?.length){
      const metadata=document.createElement('p');
      metadata.className='meta';
      metadata.textContent=[bookDetails,r.pmid&&'PMID '+r.pmid,r.pmcid].filter(Boolean).join(' · ');
      const refs=r.sourceRefs?.length?r.sourceRefs:[{provider:r.provider,url}];
      for(const ref of refs){
        const href=sourceLink(ref.url);
        if(!href){
          if(providerNames[ref.provider])metadata.append(metadata.textContent?' · ':'',providerNames[ref.provider]);
          continue;
        }
        const link=document.createElement('a');
        link.href=href;link.target='_blank';link.rel='noopener noreferrer';link.textContent=providerNames[ref.provider]||'打开来源';
        if(metadata.textContent)metadata.append(' · ');
        metadata.append(link);
      }
      $('dialog-title').nextElementSibling.after(metadata);
    }
    const conflicts=conflictingDoi(state.library,r);
    if(conflicts.length)$('dialog-title').nextElementSibling.after(makeDoiConflictNote(r,conflicts));
    bindAttachmentRows($('dialog-content'),r,()=>showLibraryDetail(id));
    $('lib-attach-original').onclick=()=>originalDialog(r,undefined,sourceLink(r.url));
    $('lib-detail-project').onclick=()=>{$('dialog').close();addLibraryToProject(id)};
    $('lib-detail-edit').onclick=()=>{$('dialog').close();editLibraryRecord(id)};
    $('lib-detail-delete').onclick=async event=>{
      if(!confirm('仅从图书馆移除，不影响已加入项目的题录；收录的原始文件也会一并删除。确定继续？'))return;
      const button=event.currentTarget;
      button.disabled=true;
      const before=state.library;
      state.library=before.filter(x=>x.id!==id);
      if(!await commitRemoval(()=>{state.library=before},[id])){
        button.disabled=false;
        toast('保存失败，未从图书馆移除');
        return;
      }
      const refs=new Set(backupRefs(state).map(a=>a.id));
      for(const a of r.attachments||[])if(!refs.has(a.id))await FileStore.del(a.id);
      $('dialog').close();renderRecords();renderSideSources();renderPersonalDocs();
      toast('已从图书馆移除，其他文档引用的附件会保留');
    };
  }
  const manuscriptEditor = $('editor');
  let formattingHeadings = false;
  manuscriptEditor.addEventListener('input', () => {
    const project = current();
    if (!project || formattingHeadings) return;
    updateDocument();
    scheduleEditorSave();
    queueEditorSnapshot();
  });
  manuscriptEditor.addEventListener('blur', () => {
    if (editorAutosave.dirty()) flushPendingEditorSave();
  });
  window.initMarkdownEditor({
    editor: manuscriptEditor,
    getProject: current,
    async apply(fragment) {
      const project = current();
      const oldHtml = project.html;
      const oldNodes = [...manuscriptEditor.childNodes];
      const previousHistory = state.snapshots[project.id];
      const recovery = captureEditorSnapshot(project, false);
      const promptsByTitle = new Map();
      manuscriptEditor.querySelectorAll(headingSelector).forEach(heading => {
        const title = heading.textContent.trim();
        if (!promptsByTitle.has(title)) promptsByTitle.set(title, []);
        promptsByTitle.get(title).push({prompt:heading.dataset.chapterPrompt,section:heading.dataset.planSection});
      });
      fragment.querySelectorAll(headingSelector).forEach(heading => {
        const {prompt,section}=promptsByTitle.get(heading.textContent.trim())?.shift()||{};
        if (prompt) heading.dataset.chapterPrompt = prompt;
        if (section) heading.dataset.planSection = section;
      });
      manuscriptEditor.replaceChildren(fragment);
      updateDocument();
      project.html = manuscriptEditor.innerHTML;
      if (recovery.html !== project.html && previousHistory?.[0]?.html !== recovery.html) {
        state.snapshots[project.id] = [recovery, ...(previousHistory || [])].slice(0, 40);
      }
      if (!await saveAndWait()) {
        project.html = oldHtml;
        if (previousHistory) state.snapshots[project.id] = previousHistory;
        else delete state.snapshots[project.id];
        manuscriptEditor.replaceChildren(...oldNodes);
        updateDocument();
        return false;
      }
      selection = null;
      updateContext();
      queueEditorSnapshot();
      toast('Markdown 已保存到正文');
      return true;
    },
  });
  document.addEventListener('click',event=>{
    if(!settingUp||!setupIsDirty()||!event.target.closest('#nav-create-document,#new-project,#nav-plan-document,#projects'))return;
    event.preventDefault();event.stopImmediatePropagation();closeNewActions();setupExitHandler?.();
  },true);
  function updateContext(){const p=current();if(!p)return;let chapter='未选择';if(selection&&$('editor').contains(selection.startContainer)){let node=selection.startContainer.nodeType===1?selection.startContainer:selection.startContainer.parentElement;let block=node.closest('#editor > *');if(block){let sibling=block;while(sibling&&(!/^H[1-6]$/.test(sibling.tagName)||!cleanHeadingText(sibling)))sibling=sibling.previousElementSibling;if(sibling)chapter=cleanHeadingText(sibling)}}$('assistant-chapter').textContent='当前章节：'+chapter;let selected=selection&&!selection.collapsed?selection.toString().trim():'';$('assistant-selection').textContent=selected?'选中文本：'+selected.slice(0,100)+(selected.length>100?'…':''):'选中文本：无';}
  const editorFormat = $('editor-format');
  const editorCommands = document.querySelectorAll('[data-editor-command]');
  const editorToggles = Array.from(editorCommands).filter(button => !['undo', 'redo'].includes(button.dataset.editorCommand));
  function updateEditorTools() {
    const format = document.queryCommandValue('formatBlock').toLowerCase();
    const nextFmt = /^h[1-6]$/.test(format) ? format : 'p';
    if (editorFormat.value !== nextFmt) editorFormat.value = nextFmt;
    editorToggles.forEach(button => {
      const nextPressed = String(document.queryCommandState(button.dataset.editorCommand));
      if (button.getAttribute('aria-pressed') !== nextPressed) button.setAttribute('aria-pressed', nextPressed);
    });
  }
  let selectionUiRaf = 0;
  document.addEventListener('selectionchange', () => {
    const selected = window.getSelection();
    if (!selected.rangeCount || !manuscriptEditor.contains(selected.anchorNode) || !manuscriptEditor.contains(selected.focusNode)) return;
    selection = selected.getRangeAt(0).cloneRange();
    if (selectionUiRaf) return;
    selectionUiRaf = requestAnimationFrame(() => {
      selectionUiRaf = 0;
      if (!current()) return;
      updateContext();
      updateOutlineSelection();
      updateEditorTools();
    });
  });
  function runEditorCommand(command, value = null) {
    if(command==='undo' && $('ai-write-undo') && !$('ai-write-undo').hidden){
      window.workbenchUndoAI();return;
    }
    const range = selection;
    manuscriptEditor.focus({ preventScroll: true });
    if (range && manuscriptEditor.contains(range.commonAncestorContainer)) {
      const selected = window.getSelection();
      selected.removeAllRanges();
      selected.addRange(range);
    }
    const before = manuscriptEditor.innerHTML;
    if (command === 'formatBlock' && /^h[1-6]$/.test(value) && manuscriptEditor.querySelector('[data-chapter-prompt]')) {
      const prefix = document.createRange();
      const positionOf = heading => {
        prefix.selectNodeContents(manuscriptEditor);
        prefix.setEndBefore(heading);
        return `${prefix.toString().length}:${heading.textContent}`;
      };
      const prompts = new Map();
      manuscriptEditor.querySelectorAll(headingSelector).forEach(heading => {
        const position = positionOf(heading);
        if (!prompts.has(position)) prompts.set(position, []);
        prompts.get(position).push({prompt:heading.dataset.chapterPrompt,section:heading.dataset.planSection});
      });
      formattingHeadings = true;
      try {
        document.execCommand(command, false, value);
        manuscriptEditor.querySelectorAll(headingSelector).forEach(heading => {
          const {prompt,section}=prompts.get(positionOf(heading))?.shift()||{};
          if (prompt) heading.dataset.chapterPrompt = prompt;
          if (section) heading.dataset.planSection = section;
        });
      } finally {
        formattingHeadings = false;
      }
    } else {
      document.execCommand(command, false, value);
    }
    if (manuscriptEditor.innerHTML !== before && current().html !== manuscriptEditor.innerHTML) {
      manuscriptEditor.dispatchEvent(new Event('input'));
    }
    updateEditorTools();
  }
  editorToggles.forEach(button => button.setAttribute('aria-pressed', 'false'));
  editorCommands.forEach(button => {
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => runEditorCommand(button.dataset.editorCommand));
  });
  editorFormat.addEventListener('change', () => runEditorCommand('formatBlock', editorFormat.value));
  $('editor-cite').onclick = () => {
    if (mobileLayout.matches) openMobileAssistant();
    else revealAssistant();
    showPanel('library');
    $('add-record').focus({ preventScroll: true });
  };
  const switchProject=window.ZhixuModules.createProjectSwitcher({
    getState:()=>state, storage:storageEngine, flush:flushPendingEditorSave, dirty:editorAutosave.dirty, toast,
    activate(id){state.current=id;blankDraft=null;workspace();scheduleBackendLibrarySync()}
  });
  $('new-project').onclick=startBlankDocument;
  $('projects').onchange=async e=>{
    if(!await switchProject(e.target.value)){e.target.value=state.current;return}
    window.scrollTo(0,0);
    document.querySelector('.manuscript')?.scrollTo(0,0);
  };
  $('open-account-profile').onclick=openAccountProfile;
  const newActions=$('new-actions'),newTrigger=$('nav-new');
  function closeNewActions(){if(newActions.matches(':popover-open'))newActions.hidePopover()}
  function positionNewActions(){
    const anchor=newTrigger.getBoundingClientRect();
    if(!anchor.width||anchor.bottom<=0||anchor.top>=innerHeight){closeNewActions();return}
    const width=Math.min(260,innerWidth-16),below=innerHeight-anchor.bottom-14,above=anchor.top-14;
    const openAbove=below<220&&above>below;
    newActions.style.left=Math.max(8,Math.min(anchor.left,innerWidth-width-8))+'px';
    newActions.style.top=openAbove?'auto':anchor.bottom+6+'px';
    newActions.style.bottom=openAbove?innerHeight-anchor.top+6+'px':'auto';
    newActions.style.maxHeight=Math.max(0,openAbove?above:below)+'px';
  }
  newActions.addEventListener('beforetoggle',event=>{
    const open=event.newState==='open';
    newTrigger.setAttribute('aria-expanded',String(open));
    if(open)positionNewActions();
    else $('new-upload-options').open=false;
  });
  const repositionNewActions=()=>{if(newActions.matches(':popover-open'))positionNewActions()};
  window.addEventListener('resize',repositionNewActions);
  document.addEventListener('scroll',event=>{if(!newActions.contains(event.target))repositionNewActions()},{capture:true,passive:true});
  newActions.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    event.preventDefault();event.stopPropagation();closeNewActions();newTrigger.focus({preventScroll:true});
  });
  $('nav-create-document').onclick=()=>{
    closeNewActions();
    startBlankDocument();
  };
  $('nav-plan-document').onclick=()=>{closeNewActions();if(startBlankDocument())openWritingPlanner(current(),{resumeUnassigned:true});};
  $('nav-new-chat').onclick=()=>{closeNewActions();openChat()};
  $('nav-import-manuscript').onclick=()=>{
    closeNewActions();
    if(!settingUp)projectSetup();
    if(!settingUp)return;
    if(!$('import-docx'))$('edit-topic')?.click();
    $('import-docx')?.click();
  };
  $('nav-upload-library').onclick=()=>{closeNewActions();openPersonalDialog()};
  function markNavTransition(){const w=$('workspace');w.classList.add('nav-transition');clearTimeout(markNavTransition.timer);markNavTransition.timer=setTimeout(()=>w.classList.remove('nav-transition'),380)}
  const panelNavMap={'documents-panel':'nav-documents','sources-panel':'nav-library','find-panel':'nav-search'};
  function closeDocuments(){const nav=document.querySelector('.navigation');if(nav.classList.contains('detail-open'))markNavTransition();nav.classList.remove('detail-open');['documents-panel','sources-panel','find-panel'].forEach(id=>$(id).hidden=true);['nav-documents','nav-library','nav-search'].forEach(id=>$(id)?.removeAttribute('aria-current'));$('workspace').classList.remove('documents-open','find-open');document.querySelectorAll('.panel-quicknav [data-goto]').forEach(b=>b.removeAttribute('aria-current'));syncJumpState()}
  function openSidePanel(id){$('workspace').classList.remove('nav-collapsed');closeDocuments();markNavTransition();document.querySelector('.navigation').classList.add('detail-open');$('workspace').classList.add(id==='find-panel'?'find-open':'documents-open');$(id).hidden=false;$(panelNavMap[id])?.setAttribute('aria-current','page');document.querySelectorAll('.panel-quicknav [data-goto]').forEach(b=>{if(b.dataset.goto===id)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});syncJumpState();window.dispatchEvent(new CustomEvent('workbench-chat-surface',{detail:id}))}
  function renderDocuments(){const count=state.projects.length;$('documents-capacity').textContent=`我的文档 ${count} / ${maxDocuments()} 份 · 自动保存在此浏览器${count>=maxDocuments()?'；已达上限，可先将文档移入回收站':''}`;const q=$('documents-query').value.trim().toLocaleLowerCase();const projects=state.projects.filter(p=>p.title.toLocaleLowerCase().includes(q));$('documents-list').innerHTML=projects.length?projects.map(p=>`<div class="document-entry"><button type="button" class="document-row" data-project="${escape(p.id)}" ${p.id===state.current?'aria-current="page"':''}><span>${escape(p.title)}</span><small>${p.id===state.current?'当前文档':'打开文档'}</small></button><button type="button" class="text-button document-delete" data-document-delete="${escape(p.id)}" aria-label="删除文档 ${escape(p.title)}">删除</button></div>`).join(''):'<p class="documents-empty">没有找到文档</p>';$('documents-list').querySelectorAll('[data-project]').forEach(button=>button.onclick=async()=>{if(!await switchProject(button.dataset.project))return;renderDocuments();if(mobileLayout.matches)closeMobileNav(true)});$('documents-list').querySelectorAll('[data-document-delete]').forEach(b=>b.onclick=()=>deleteProject(b.dataset.documentDelete));renderPersonalDocs()}
  $('nav-documents').onclick=()=>{openSidePanel('documents-panel');$('documents-query').value='';renderDocuments();$('documents-query').focus({preventScroll:true})};
  $('compact-create').onclick=startBlankDocument;
  $('documents-back').onclick=()=>{closeDocuments();$('nav-documents').focus({preventScroll:true})};
  $('documents-create').onclick=projectSetup;
  $('documents-query').oninput=renderDocuments;
  function setAssistantOpen(open){
    $('workspace').classList.toggle('assistant-collapsed',!open);
    $('workspace-assistant').inert=!open;
    $('expand-assistant').hidden=open||mobileLayout.matches;
    $('mobile-assistant').setAttribute('aria-expanded',String(open&&mobileLayout.matches));
    syncChatEntry();
    if(typeof syncStudioUiState==='function')syncStudioUiState();
  }
  function syncChatEntry(){
    $('nav-chat').setAttribute('aria-expanded',String(panel==='assistant'&&!$('workspace-assistant').inert));
  }
  function revealAssistant(){setAssistantOpen(true)}
  function openChat(){
    showPanel('assistant');
    if(mobileLayout.matches)openMobileAssistant();else revealAssistant();
    $('assistant-draft').focus({preventScroll:true});
  }
  window.workbenchOpenChat=openChat;
  window.workbenchWorkflowBridge = {
    async read(id) {
      if (storageEngine.needsInitialHydration() || state._idbLibrary) await storageEngine.hydrateAll(state);
      if (id) await storageEngine.ensureProjectHydrated(id, state);
      flushEditorHtml();
      const draft = activeDraft();
      return draft ? { ...state, projects: [...state.projects, draft.project] } : state;
    },
    async write(id, prepare) {
      if (storageEngine.hasCrossTabConflict()) throw Error('工作台已在其他标签页更新，请刷新后再写入。');
      if (!flushPendingEditorSave()) throw Error('请先保存当前文档。');
      flushEditorSnapshots();
      await this.read(id);
      const currentState = activeDraft() && activeDraft().project.id === id
        ? { ...state, projects: [...state.projects, activeDraft().project] } : state;
      const { project, snapshot } = prepare(currentState);
      const prior=currentState.projects.find(item=>item.id===id);
      const changed=prior && prior.html!==project.html;
      if(changed)await window.workbenchPrepareAIUndo();
      const previous = { projects: state.projects, snapshots: state.snapshots, current: state.current, completed: state.completed, draft: blankDraft };
      state.projects = state.projects.some(item => item.id === project.id)
        ? state.projects.map(item => item.id === project.id ? project : item) : [...state.projects, project];
      if (snapshot) state.snapshots = { ...state.snapshots, [project.id]: [snapshot, ...(state.snapshots[project.id] || [])].slice(0, 40) };
      state.current = project.id;
      state.completed = true;
      blankDraft = null;
      storageEngine.markProjectDirty(project.id);
      if (!await saveAndWait()) {
        const { draft, ...saved } = previous;
        Object.assign(state, saved);
        blankDraft = draft;
        storageEngine.markProjectDirty(project.id);
        save();
        throw Error('写入正文失败，请重试。');
      }
      workspace();
      if(changed)window.workbenchTrackAIWrite(project,prior);
      await storageEngine.flushIdbWrites();
      return project;
    },
  };
  window.workbenchApplyWorkflowWrite = async id => {
    const project = await window.ZhixuStore.WorkspaceStore.get('projects', id);
    if (project) return window.workbenchWorkflowBridge.write(id, () => ({ project }));
  };
  const libraryStageApi = window.ZhixuModules.createLibraryStage({
    commitRemoval,
    saveAndWait,
    $,
    uid: () => uid(),
    escape,
    normalizeTitle,
    getState: () => state,
    current: () => current(),
    save: (...args) => save(...args),
    toast: (...args) => toast(...args),
    dialog: (...args) => dialog(...args),
    isSettingUp: () => settingUp,
    refTypes,
    materialTypes,
    materialLabel,
    materialOptions: v => materialOptions(v),
    categoryCheckboxes: sel => categoryCheckboxes(sel),
    selectedCategories: form => selectedCategories(form),
    isDuplicate,
    normalizeLibraryRecord: (r, cats) => normalizeLibraryRecord(r, cats),
    collectFiles: (input, rec) => collectFiles(input, rec),
    FileStore,
    backupRefs,
    sourceInfo,
    recordAvailability,
    availClass,
    categoryNames,
    searchableRecord,
    originalAction: r => originalAction(r),
    isPdfAttachment: a => isPdfAttachment(a),
    openPersonalDialog: opts => openPersonalDialog(opts),
    openImportDialog: opts => openImportDialog(opts),
    openBookSearch: () => openBookSearch(),
    openLibrarySettings: () => openLibrarySettings(),
    readRecord: (...args) => readRecord(...args),
    openSplitReadingForRecord: (r, cite) => openSplitReadingForRecord(r, cite),
    showRecordDetail: id => showRecordDetail(id),
    showLibraryDetail: id => showLibraryDetail(id),
    editLibraryRecord: id => editLibraryRecord(id),
    addLibraryToProject: id => addLibraryToProject(id),
    insertFromLibrary: id => insertFromLibrary(id),
    editRecord: id => editRecord(id),
    insertCitation: id => insertCitation(id),
    renderRecords: () => renderRecords(),
    renderSideSources: () => renderSideSources(),
    renderPersonalDocs: () => renderPersonalDocs(),
    setView: v => { view = v; },
    reference: (...args) => reference(...args),
    updateDocument: () => updateDocument(),
    closeReading: () => closeReading(),
    closeDocuments: () => closeDocuments(),
    updateContext: () => updateContext(),
    getSyncStudioUiState: () => syncStudioUiState,
  });
  const {
    libraryStage,
    hasManuscriptBody,
    hasLibraryOriginalFile,
    renderLibraryStageResults,
    renderLibraryStage,
    openLibraryStage,
    closeLibraryStage,
  } = libraryStageApi;

  function renderSideSources(){
    const p=current()||{records:[]};
    const q=$('sources-query').value.trim().toLocaleLowerCase();
    const records=p.records.filter(r=>`${r.title} ${r.author||''} ${r.year||''}`.toLocaleLowerCase().includes(q));
    const mine=state.library.filter(r=>r.sourceType==='personal').length;
    const jump=`<div class="library-drawer-tabs" role="tablist" aria-label="图书馆视图"><button type="button" role="tab" aria-selected="true" data-lib-drawer-tab="sources">图书馆</button><button type="button" role="tab" aria-selected="false" data-lib-drawer-tab="search">在线检索</button></div><div class="library-entry library-primary-actions"><button type="button" class="button small primary" id="side-add-material">＋ 收录我的文献</button><button type="button" class="button small" id="sources-expand-center" title="在中央宽屏区域展开全部图书馆与上传资料">居中展开</button></div><div class="library-entry library-jump-compact"><button type="button" class="button small" id="open-global-library">右侧浏览</button><button type="button" class="button small" id="open-archived-pdf">已收录原文</button><button type="button" class="button small" id="open-my-library">我的文献（${mine}）</button><button type="button" class="button small" id="open-catalog-search">检索文献</button></div><button type="button" class="button small" id="side-book-search" style="margin:0 8px 8px;width:calc(100% - 16px);">万方／书籍／开放期刊检索</button>`;
    $('sources-list').innerHTML=jump+(records.length?records.map(r=>`<article class="side-source"><h3>${escape(r.title)}</h3><p>${escape(r.author||'作者待补充')} · ${escape(r.year||'年份待补充')}</p><span class="badge ${recordAvailability(r)==='全文状态待确认'?'citation-only':availClass(r.availability)}">${recordAvailability(r)}</span>${r.origin?` <span class="badge sample-import">${escape(originLabel(r.origin))}</span>`:''}<div><button type="button" class="text-button" data-side-insert="${escape(r.id)}">插入引用</button><button type="button" class="text-button" data-side-detail="${escape(r.id)}">查看题录</button></div></article>`).join(''):q?'<p class="documents-empty">没有找到题录</p>':'<div class="sources-empty"><strong>暂无题录</strong><p>检索或收录资料后，可在正文中插入引用。</p><button type="button" id="sources-empty-add" class="button">录入题录</button></div>');
    $('sources-list').querySelector('[data-lib-drawer-tab="search"]')?.addEventListener('click',()=>{openSidePanel('find-panel');if(typeof renderFind==='function')renderFind();$('find-query')?.focus({preventScroll:true});});
    if($('sources-expand-center'))$('sources-expand-center').onclick=()=>openLibraryStage('all');
    for(const [id,nextView] of [['open-global-library','libraryAll'],['open-my-library','myLibrary'],['open-catalog-search','catalog']]){
      $(id).onclick=()=>{
        closeDocuments();view=nextView;showPanel('library');renderRecords();
        if(mobileLayout.matches)openMobileAssistant();else revealAssistant();
        if(view==='catalog')$('catalog-query').focus({preventScroll:true});
      };
    }
    $('side-book-search').onclick=openBookSearch;
    $('open-archived-pdf').onclick=()=>{
      $('open-global-library').click();
      const filter=$('library-originals-only');
      if(filter&&!filter.checked)filter.click();
    };
    if($('side-add-material'))$('side-add-material').onclick=openPersonalDialog;
    if($('sources-empty-add'))$('sources-empty-add').onclick=()=>current()?$('add-record').click():openPersonalDialog();
    $('sources-list').querySelectorAll('[data-side-insert]').forEach(b=>b.onclick=()=>insertCitation(b.dataset.sideInsert));
    $('sources-list').querySelectorAll('[data-side-detail]').forEach(b=>b.onclick=()=>showRecordDetail(b.dataset.sideDetail));
  }
  function openLibrary(){openSidePanel('sources-panel');$('sources-query').value='';renderSideSources();$('sources-query').focus({preventScroll:true})}
  $('nav-library').onclick=()=>{
    if(!hasManuscriptBody()){
      openLibraryStage('all');
      if(mobileLayout.matches)closeMobileNav(false);
      return;
    }
    openLibrary();
  };
  $('nav-search').onclick=()=>{
    openSidePanel('find-panel');
    if(mobileLayout.matches&&!$('workspace').classList.contains('mobile-nav-open'))openMobileNav();
    renderFind();
    $('find-query').focus({preventScroll:true});
  };
  $('sources-back').onclick=()=>{closeDocuments();$('nav-library').focus({preventScroll:true})};$('find-back').onclick=()=>{closeDocuments();$('nav-search').focus({preventScroll:true})};
  // 面板内快捷切换：回工作台 / 直接跳另一个面板，避免用户被困在子页面
  document.querySelectorAll('.panel-quicknav [data-goto]').forEach(b=>b.onclick=()=>{
    const target=b.dataset.goto;
    if(target==='main'){
      const active=Object.keys(panelNavMap).find(id=>!$(id).hidden);
      closeDocuments();
      const backNav=active?panelNavMap[active]:'nav-documents';
      if($(backNav))$(backNav).focus({preventScroll:true});
      return;
    }
    openSidePanel(target);
    if(target==='documents-panel'){renderDocuments()}
    else if(target==='sources-panel'){renderSideSources()}
    else if(typeof renderFind==='function'){renderFind()}
  });
  $('sources-query').oninput=renderSideSources;$('sources-add').onclick=()=>$('add-record').click();
  $('add-personal').onclick=openPersonalDialog;
  $('library-settings').onclick=openLibrarySettings;
  ['find-query','find-type','find-year'].forEach(id=>$(id).addEventListener('input',()=>{if(WF.mode==='live')scheduleRemote('find');else renderFind()}));
  ['catalog-query','catalog-type','catalog-year'].forEach(id=>$(id).addEventListener('input',()=>{if(view!=='catalog')return;if(WF.mode==='live')scheduleRemote('catalog');else renderCatalogInto('record-list')}));
  if($('find-more'))$('find-more').onclick=()=>loadMoreRemote('find');
  if($('catalog-more'))$('catalog-more').onclick=()=>loadMoreRemote('catalog');
  if($('find-add-all'))$('find-add-all').onclick=()=>addPageToLibrary('find');
  if($('catalog-add-all'))$('catalog-add-all').onclick=()=>addPageToLibrary('catalog');
  $('nav-chat').onclick=openChat;
  $('collapse-nav').onclick=()=>{closeNewActions();if(mobileLayout.matches){closeMobileNav(true);return}$('workspace').classList.add('nav-collapsed');$('expand-nav').focus({preventScroll:true});};
  $('expand-nav').onclick=()=>{$('workspace').classList.remove('nav-collapsed');$('collapse-nav').focus({preventScroll:true});};
  $('collapse-assistant').onclick=()=>{if(mobileLayout.matches){closeMobileAssistant(true);return}setAssistantOpen(false);$('expand-assistant').focus({preventScroll:true})};
  $('expand-assistant').onclick=()=>{revealAssistant();const delay=window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:340;setTimeout(()=>{if(!$('workspace').classList.contains('assistant-collapsed'))$('collapse-assistant').focus({preventScroll:true})},delay)};
  const mobileLayout=window.matchMedia('(max-width:760px)'),tabletLayout=window.matchMedia('(min-width:761px) and (max-width:1100px)');
  function setMobileBackdrop(open){$('mobile-backdrop').hidden=!open;$('workspace').classList.toggle('mobile-panel-open',open)}
  function closeMobileNav(returnFocus){closeNewActions();$('workspace').classList.remove('mobile-nav-open');$('workspace-navigation').inert=mobileLayout.matches;$('mobile-nav').setAttribute('aria-expanded','false');setMobileBackdrop(false);if(returnFocus)$('mobile-nav').focus({preventScroll:true})}
  function openMobileNav(){closeMobileAssistant(false);$('workspace').classList.add('mobile-nav-open');$('workspace-navigation').inert=false;$('mobile-nav').setAttribute('aria-expanded','true');setMobileBackdrop(true);const target=$('documents-panel').hidden?$('sources-panel').hidden?$('find-panel').hidden?$('collapse-nav'):$('find-back'):$('sources-query'):$('documents-query');target.focus({preventScroll:true})}
  function closeMobileAssistant(returnFocus){setAssistantOpen(false);setMobileBackdrop(false);if(returnFocus)$('mobile-assistant').focus({preventScroll:true})}
  function openMobileAssistant(){closeMobileNav(false);revealAssistant();setMobileBackdrop(true);$('collapse-assistant').focus({preventScroll:true})}
  function syncMobileLayout(){
    if(mobileLayout.matches){$('workspace').classList.remove('nav-collapsed');closeMobileNav(false);closeMobileAssistant(false)}
    else{$('workspace').classList.remove('mobile-nav-open');$('workspace-navigation').inert=false;setMobileBackdrop(false);setAssistantOpen(!$('workspace').classList.contains('assistant-collapsed'))}
  }
  $('mobile-nav').onclick=openMobileNav;$('mobile-assistant').onclick=openChat;$('mobile-backdrop').onclick=()=>{if($('workspace').classList.contains('mobile-nav-open'))closeMobileNav(true);else closeMobileAssistant(true)};mobileLayout.addEventListener('change',syncMobileLayout);syncMobileLayout();
  const resizeHandle=$('assistant-resize');let panelWidth=390,resizeDrag=null;
  function resizeAssistant(value){const navWidth=$('workspace-navigation').getBoundingClientRect().width;const max=Math.max(360,Math.min(800,window.innerWidth-navWidth-400));panelWidth=Math.round(Math.max(360,Math.min(max,value)));$('workspace').style.setProperty('--panel-size',panelWidth+'px');resizeHandle.setAttribute('aria-valuemax',String(Math.round(max)));resizeHandle.setAttribute('aria-valuenow',String(panelWidth))}
  resizeHandle.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();resizeAssistant(panelWidth);resizeDrag={x:e.clientX,width:panelWidth};resizeHandle.setPointerCapture(e.pointerId);$('workspace').classList.add('resizing-assistant')});
  resizeHandle.addEventListener('pointermove',e=>{if(resizeDrag)resizeAssistant(resizeDrag.width+resizeDrag.x-e.clientX)});
  function endResize(){resizeDrag=null;$('workspace').classList.remove('resizing-assistant')}
  resizeHandle.addEventListener('pointerup',endResize);resizeHandle.addEventListener('pointercancel',endResize);resizeHandle.addEventListener('lostpointercapture',endResize);
  resizeHandle.addEventListener('keydown',e=>{let next;if(e.key==='ArrowLeft')next=panelWidth+16;else if(e.key==='ArrowRight')next=panelWidth-16;else if(e.key==='Home')next=360;else if(e.key==='End')next=800;else return;e.preventDefault();resizeAssistant(next)});
  window.addEventListener('resize',()=>{if(!mobileLayout.matches&&!tabletLayout.matches)resizeAssistant(panelWidth)});if(!mobileLayout.matches&&!tabletLayout.matches)resizeAssistant(panelWidth);
  // 右侧「文档 / 图书馆」交互键：直接连通左侧真实面板与右侧图书馆视图
  function syncJumpState(){
    const active=!$('documents-panel').hidden?'document':!$('sources-panel').hidden?'library':null;
    syncChatEntry();

    if($('panel-documents'))$('panel-documents').setAttribute('aria-pressed',String(active==='document'));
    if($('panel-library'))$('panel-library').setAttribute('aria-pressed',String(active==='library'));
    $('panel-back-chat').hidden=!(active||panel!=='assistant');
    $('panel-chat-reader').hidden=panel!=='assistant'||!$('chat-reader')?.dataset.ready;
    $('panel-documents').hidden=panel==='chat-reader';
    $('panel-library').hidden=panel==='chat-reader';
    const docChip=document.querySelector('[data-chip=document]'),p=current();
    if(docChip)docChip.textContent='▤ 文档';
  }
  function openRealDocuments(){
    if(mobileLayout.matches){closeMobileAssistant(false);openMobileNav()}
    openSidePanel('documents-panel');$('documents-query').value='';renderDocuments();renderPersonalDocs();
    if(!mobileLayout.matches)$('documents-query').focus({preventScroll:true});
  }
  function openRealLibrary(nextView,switchRight){
    if(mobileLayout.matches){closeMobileAssistant(false);openMobileNav()}
    openSidePanel('sources-panel');$('sources-query').value='';renderSideSources();renderPersonalDocs();
    view=nextView||'libraryAll';
    if(switchRight!==false){if(!mobileLayout.matches)revealAssistant();showPanel('library');renderRecords()}
    else if(panel==='library')renderRecords();
    if(!mobileLayout.matches)$('sources-query').focus({preventScroll:true});
  }
  function openRealSearch(){
    if(mobileLayout.matches){closeMobileNav(false);openMobileAssistant()}
    else openSidePanel('find-panel');
    view='catalog';
    if(panel==='library')renderRecords();
    $('find-query').focus({preventScroll:true});
  }
  $('panel-documents').onclick=openRealDocuments;
  $('panel-library').onclick=()=>openRealLibrary('libraryAll',true);
  $('panel-back-chat').onclick=openChat;

  if($('documents-add-material'))$('documents-add-material').onclick=openPersonalDialog;
  if($('find-to-library'))$('find-to-library').onclick=()=>openRealLibrary('libraryAll',true);
  $('nav-review').onclick=()=>{$('review').click()};
  $('bar-export').onclick=()=>$('export').click();
  $('menu-rename').onclick=()=>{document.querySelector('.document-menu').open=false; $('rename-project').click()};
  document.addEventListener('click',e=>{const menu=document.querySelector('.document-menu'); if(menu && !menu.contains(e.target)) menu.open=false});
  document.addEventListener('keydown',e=>{if($('dialog').open)return;if(e.key==='Escape'){document.querySelector('.document-menu').open=false;if(mobileLayout.matches&&$('workspace').classList.contains('mobile-panel-open')){if($('workspace').classList.contains('mobile-nav-open'))closeMobileNav(true);else closeMobileAssistant(true);return}const target=!$('documents-panel').hidden?'nav-documents':!$('sources-panel').hidden?'nav-library':!$('find-panel').hidden?'nav-search':null;if(target){closeDocuments();$(target).focus({preventScroll:true})}}else if(e.key==='Tab'&&mobileLayout.matches&&$('workspace').classList.contains('mobile-panel-open')){const panel=$('workspace').classList.contains('mobile-nav-open')?$('workspace-navigation'):$('workspace-assistant');const items=[...panel.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')].filter(el=>el.getClientRects().length&&!el.closest('[hidden]'));if(items.length){const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}}});
  function showPanel(next){
    if(next==='library'&&panel!==next)window.dispatchEvent(new CustomEvent('workbench-chat-surface',{detail:'record-list'}));
    panel=next;
    const library=panel==='library',reader=panel==='chat-reader';
    $('literature-heading').textContent=library?'文献资料':reader?'阅读原文':'AI 聊天';
    $('library-header').hidden=!library;
    $('record-list').hidden=!library;
    $('assistant-panel').hidden=panel!=='assistant';
    if($('chat-reader'))$('chat-reader').hidden=!reader;
    $('show-library').setAttribute('aria-pressed',String(library));
    $('show-assistant').setAttribute('aria-pressed',String(panel==='assistant'));
    syncJumpState();
    if(typeof syncStudioUiState==='function')syncStudioUiState();
    const p=current();
    if(!p)return;
    p.assistantSources ||= [];
    $('assistant-sources').textContent=`已选 ${p.assistantSources.length} / ${p.records.length} 条题录`;
    $('assistant-source-list').innerHTML=p.records.length?p.records.map(r=>`<label class="source-choice"><input type="checkbox" data-source="${escape(r.id)}" ${p.assistantSources.includes(r.id)?'checked':''}><span>${escape(r.title)} <small>题录 · 未核验</small></span></label>`).join(''):'<span class="search-note">暂无题录，可在文献资料中添加。</span>';
    $('assistant-source-list').querySelectorAll('[data-source]').forEach(input=>input.onchange=()=>{
      p.assistantSources=[...$('assistant-source-list').querySelectorAll('[data-source]:checked')].map(x=>x.dataset.source);
      $('assistant-sources').textContent=`已选 ${p.assistantSources.length} / ${p.records.length} 条题录`;
      save();
    });
  }
  $('show-library').onclick=()=>{showPanel('library')};$('show-assistant').onclick=openChat;$('ai-chat').onclick=openChat;
  $('assistant-task').onchange=e=>{current().assistantTask=e.target.value;save()}; $('assistant-output').onchange=e=>{current().assistantOutput=e.target.value;save()};
  document.querySelectorAll('[data-question]').forEach(b=>b.onclick=()=>{const field=$('assistant-draft');if(field.value.trim()){toast('请先保留或清空现有草稿');field.focus();return}field.value=b.dataset.question;field.dispatchEvent(new Event('input'));field.focus()});
  $('review').onclick=()=>window.WorkbenchPaperReview.open({dialog,id:uid,importPaper:importReviewedPaper,currentProject:()=>{flushPendingEditorSave();return current();}});
  function importReviewedPaper(data){
    if(settingUp&&setupIsDirty())return '请先保存或关闭正在填写的新建项目，再导入待审文章。';
    const existing=state.projects.find(project=>project.paperReview?.id===data.paperReview.id);
    if(existing){
      const previous=state.current;
      state.current=existing.id;
      if(!save()){state.current=previous;return '无法打开已导入的文章，请检查存储后重试。';}
    }else{
      if(state.projects.length>=maxDocuments())return `文档已达 ${maxDocuments()} 份上限，请先从「文档」释放一个名额。`;
      if(!createProject(data))return '文章未导入，请检查浏览器存储后重试。';
    }
    $('dialog').close();
    closeDocuments();
    if(mobileLayout.matches){closeMobileNav(false);closeMobileAssistant(false);}
    workspace();
    setPaperReviewPanel(true);
    $('toggle-paper-review').focus({preventScroll:true});
  }
  $('rename-project').onclick = () => {
    const p = current();
    if (!p) return;
    dialog(`<h2>项目设置</h2><div class="form-stack word-profile-form">
      <label>项目名称<input id="name" value="${escape(p.title)}" maxlength="150"></label>
      <label>参考文献格式<select id="cite-style-edit">
        <option value="GB/T 7714" ${p.style === 'GB/T 7714' ? 'selected' : ''}>GB/T 7714-2015</option>
        <option value="APA 7th" ${p.style === 'APA 7th' ? 'selected' : ''}>APA 7th</option>
      </select></label>
      <label>基础排版<select id="layout-edit">
        <option value="generic" ${p.layout !== 'hnu' ? 'selected' : ''}>通用排版</option>
        <option value="hnu" ${p.layout === 'hnu' ? 'selected' : ''}>湖南科技大学学位论文</option>
      </select></label>
      <label>Word 排版 JSON<input type="file" id="layout-profile-file" accept=".json,application/json"></label>
      <label id="layout-profile-remove-row" ${p.wordProfile ? '' : 'hidden'}><input type="checkbox" id="layout-profile-remove">移除当前自定义配置</label>
      <p id="layout-profile-status" class="muted" role="status"></p>
      </div><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button primary" id="confirm-name">保存</button></div>`);
    const status = $('layout-profile-status');
    status.textContent = p.wordProfile?.name || '按基础排版和当前模板导出。';
    $('confirm-name').onclick = async event => {
      const button = event.currentTarget;
      const title = $('name').value.trim();
      if (!title) { toast('请输入项目名称'); return; }
      const layout = $('layout-edit').value;
      const style = $('cite-style-edit').value;
      const file = $('layout-profile-file').files[0];
      let wordProfile = $('layout-profile-remove').checked ? undefined : p.wordProfile;
      button.disabled = true;
      try {
        if (file) {
          if (file.size > 64 * 1024) throw new Error('Word 排版 JSON 不能超过 64 KB。');
          let overrides;
          try { overrides = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
          catch { throw new Error('无法读取 Word 排版 JSON，请检查文件内容。'); }
          if (overrides == null) throw new Error('Word 排版配置根节点必须是 JSON 对象。');
          window.workbenchWordProfile(layout, overrides);
          wordProfile = { name: file.name, overrides };
        }
        if (current() !== p || !$('dialog').open || !button.isConnected) return;
        const previous = { title: p.title, style: p.style, layout: p.layout, wordProfile: p.wordProfile };
        Object.assign(p, { title, style, layout, wordProfile });
        if (!await saveAndWait()) {
          Object.assign(p, previous);
          status.textContent = '项目设置保存失败，请重试。';
          return;
        }
        $('dialog').close();
        workspace();
        updateDocument();
      } catch (error) {
        status.textContent = error.message;
      } finally { button.disabled = false; }
    };
  };
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;renderRecords()});
  $('add-record').onclick=()=>{dialog(`<h2>手动录入题录</h2><p class="muted">请以原始文献为准；保存后仍可核对。</p><form id="record-form" class="form-stack"><label>题名（必填）<input name="title" required></label><label>文献类型<select name="type"><option value="J">期刊[J]</option><option value="D">学位论文[D]</option><option value="M">专著[M]</option><option value="C">会议论文[C]</option><option value="R">报告[R]</option><option value="S">标准[S]</option><option value="P">专利[P]</option><option value="N">报纸[N]</option><option value="Z">其他[Z]</option></select></label><label>作者<input name="author"></label><div class="form-row"><label>年份<input name="year"></label><label>来源<input name="source"></label></div><div class="form-row"><label>卷<input name="volume" placeholder="如 36"></label><label>期<input name="issue" placeholder="如 4"></label><label>页码<input name="pages" placeholder="如 12-20"></label></div><label>DOI<input name="doi"></label><div class="dialog-actions"><button class="button" type="button" id="open-import">导入文件</button><button class="button" type="button" id="check-dups">查重</button><button class="button" type="button" data-close>取消</button><button class="button primary">保存题录</button></div></form>`);$('open-import').onclick=()=>{$('dialog').close();openImportDialog()};$('check-dups').onclick=()=>{$('dialog').close();checkDuplicates()};$('record-form').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target),title=String(f.get('title')).trim();if(!title)return;current().records.push({id:uid(),title,type:String(f.get('type')||'J').trim(),author:String(f.get('author')).trim(),year:String(f.get('year')).trim(),source:String(f.get('source')).trim(),volume:String(f.get('volume')).trim(),issue:String(f.get('issue')).trim(),pages:String(f.get('pages')).trim(),doi:String(f.get('doi')).trim()});save();$('dialog').close();view='library';renderRecords();if(!$('sources-panel').hidden)renderSideSources()}};
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.isComposing||!(event.ctrlKey||event.metaKey)||event.altKey||event.shiftKey||$('workspace').hidden||document.querySelector('dialog[open]'))return;
    if(event.key===','){event.preventDefault();openConnectionSettings()}
    if(event.key.toLowerCase()==='s'&&current()&&!settingUp){event.preventDefault();$('save-document').click()}
  });
  studioShell = window.ZhixuModules.createStudioShell({
    $,
    escape,
    getState: () => state,
    current: () => current(),
    save: (...args) => save(...args),
    isSettingUp: () => settingUp,
    closeDocuments: () => closeDocuments(),
    closeReading: () => closeReading(),
    openLibrary: () => openLibrary(),
    openLibraryStage: t => openLibraryStage(t),
    closeLibraryStage: restore => closeLibraryStage(restore),
    openChat: () => openChat(),
    setAssistantOpen: open => setAssistantOpen(open),
    getPanel: () => panel,
    getReadingUrl: () => readingUrl,
    getReadingName: () => readingName,
    renderReadingQuickPicker: () => renderReadingQuickPicker(),
    getReadingQuickPicker: () => readingQuickPicker,
    resumeReading: () => resumeStudioReading(),
    setReadingSplit: on => setReadingSplit(on),
    getSplitReadingBtn: () => splitReadingBtn,
    getStudioSplitResizer: () => studioSplitResizer,
    syncEditorToReading: () => syncEditorToReading(),
    toast: (...args) => toast(...args),
    libraryStage,
  });
  syncStudioUiState = studioShell.syncStudioUiState;
  window.ZhixuModules.createPreSubmission({
    $, current, dialog, escape, sourceLink, manuscriptReferences, mergeWritingFollowups,
    draftGapMarker, getGlobalTerms: () => state.terms,
    findLibraryRecord: record => matchingSource(state.library, record),
    getExportLayout: exportSnapshots.getExportLayout,
    checkAttachments: FileStore.checkAvailability,
    findTermAliases: window.workbenchSettings.findTermAliases,
    prepareReviewLocator: window.WorkbenchPaperReview.prepareLocator,
    showEditor: () => {
      if ($('manuscript-content').hidden) $('studio-layout-switch').querySelector('[data-studio-mode="editor"]').click();
    },
    commitEditorView: studioShell.commitEditorView,
  });
  window.workbenchSettings.applyPreferences(state.preferences);
  renderAccountProfile();
  initCatalogFilters();
  if(state.completed&&current())workspace();else if(state.completed)projectSetup();else onboarding();
  if(new URLSearchParams(location.search).get('reading-demo')==='1'){
    readingPreviewOnly=true;
    $('workspace').classList.add('reading-preview-only');$('workspace').hidden=false;$('onboarding').hidden=true;
    $('setup-screen').hidden=true;$('manuscript-content').hidden=true;
    openReadingSample();
  }
  async function loadWorkspaceData(){
    if (storageEngine.needsMigration()) await storageEngine.migrateLegacyWorkspaceToIdb(state);
    else if (storageEngine.needsInitialHydration()) await storageEngine.hydrateAll(state);
    await hydrateLibraryFromBackend();
  }
  loadWorkspaceData().catch(showSaveFailure);
  detectWanfang();
  AutoBackup.resume().catch(()=>{});
})();
