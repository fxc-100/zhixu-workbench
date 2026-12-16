/* 统一双层冷热存储引擎（IndexedDB 主库 + localStorage 轻量 Manifest + 跨标签页防覆盖）。
 * 通过 window.ZhixuModules.createStorageEngine(deps) 注入依赖，不直接绑定外部闭包。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createStorageEngine(deps) {
    const {
      storageKey = 'zhixu-workspace-v1',
      chatHistoryKey = 'zhixu-ai-chat-history-v1',
      reviewHistoryKey = 'zhixu-review-history-v1',
      defaultCategories = [],
      uid,
      normalizeLibraryRecord,
      migrateAvailability,
      onCrossTabConflict,
      onHydrated,
    } = deps;

    const storeApi = window.ZhixuStore || {};
    const WorkspaceStore = storeApi.WorkspaceStore || null;
    const SnapshotStore = storeApi.SnapshotStore || null;

    const HOT_SNAPSHOT_BUDGET = 260000;
    const MAX_HOT_SNAPSHOT_LEN = 180000;
    const MAX_HOT_PROJECT_LEN = 220000;
    const INLINE_SMALL_HTML_LEN = 4096;
    const MAX_MANIFEST_LIBRARY_COUNT = 150;
    const MAX_MANIFEST_LIBRARY_BYTES = 140000;
    const MAX_MANIFEST_READING_BYTES = 25000;
    const INACTIVE_RECORDS_BUDGET = 90000;

    const tabId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const persistedColdSnaps = new WeakSet();

    // 脏键追踪缓存
    const lastProjectCache = new Map();
    const lastReadingCache = new Map();
    const lastTrashCache = new Map();
    let lastLibrarySig = '';
    let lastMetaSig = '';
    let needsFullMigration = false;
    let needsHydration = false;
    let hydrationPromise = null;
    let writeChain = Promise.resolve();
    let crossTabConflict = false;
    let stateProvider = null;

    function setStateProvider(fn) {
      stateProvider = fn;
    }

    function ensureSnapshotColdId(pid, snap) {
      if (!snap.coldId) snap.coldId = `${pid}:${snap.ts || Date.now()}:${uid().slice(0, 6)}`;
      return snap.coldId;
    }

    function computeProjectMetaSig(p) {
      const { html, _hotMirror, _idbBody, _idbRecords, ...meta } = p;
      return JSON.stringify(meta);
    }

    function computeReadingEntry(docKey, annotations, summary) {
      const annos = Array.isArray(annotations) ? annotations : [];
      const sum = summary && typeof summary === 'object' ? summary : (typeof summary === 'string' ? { text: summary, updatedAt: 0 } : null);
      return {
        docKey,
        annotations: annos,
        summary: sum,
        updatedAt: Math.max(Number(sum?.updatedAt) || 0, Number(annos[0]?.createdAt) || 0),
      };
    }

    function computeReadingSig(entry) {
      return JSON.stringify({ annotations: entry.annotations, summary: entry.summary });
    }

    function computeLibrarySig(library) {
      if (!Array.isArray(library) || !library.length) return '0';
      return JSON.stringify(library);
    }

    function computeMetaPayload(stored) {
      return {
        key: 'manifest',
        _storageVersion: 2,
        profile: stored.profile || { role: '', stage: '' },
        current: stored.current || '',
        completed: Boolean(stored.completed),
        categories: Array.isArray(stored.categories) ? stored.categories : defaultCategories.map(c => ({ ...c })),
        customTemplates: Array.isArray(stored.customTemplates) ? stored.customTemplates : [],
        preferences: stored.preferences || undefined,
        terms: Array.isArray(stored.terms) ? stored.terms : undefined,
        chatDrafts: stored.chatDrafts || undefined,
        chatConversationId: stored.chatConversationId || undefined,
        independentAssistantDraft: stored.independentAssistantDraft || undefined,
        updatedAt: Date.now(),
      };
    }

    let baseRevision = '';
    let sequence = 0;
    let readBlocked = false;
    let pending = 0;
    let restoring = false;
    let retryOps = [];
    const workflowKey = 'zhixu-node-workflows-v1';
    const revisionOf = value => value?._revision || value?._tabId || '';
    function checkRevision() {
      if (readBlocked) throw Error('工作区读取失败，写入已暂停。');
      const disk = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (crossTabConflict || (disk?._tabId !== tabId && revisionOf(disk) !== baseRevision)) {
        if (!crossTabConflict) handleIncomingSync({tabId: disk?._tabId});
        throw Error('其他页面已修改工作台，请先导出当前文稿，再刷新。');
      }
    }
    function enqueueIdb(task, restore = false) {
      pending++;
      const run = () => window.navigator?.locks
        ? window.navigator.locks.request(storageKey, task) : task();
      const next = writeChain.then(run, run).finally(() => { pending--; });
      // Callers may use the synchronous acceptance API. flush always observes rejection.
      if (restore) {
        // The dialog reports restore errors. A rolled-back import does not dirty the old manuscript.
        writeChain = next.then(() => undefined, () => undefined);
      } else {
        next.catch(err => deps.onWriteError?.(err));
        writeChain = next;
      }
      return next;
    }

    function flushIdbWrites() {
      if (!restoring) deps.beforeFlush?.();
      return writeChain;
    }

    function seedDirtyCachesFromState(s) {
      lastProjectCache.clear();
      for (const p of s.projects || []) {
        if (!p?.id || p._idbBody || p._idbRecords) continue;
        lastProjectCache.set(p.id, {
          htmlRef: typeof p.html === 'string' ? p.html : '',
          metaSig: computeProjectMetaSig(p),
        });
      }
      lastTrashCache.clear();
      for (const t of s.trash || []) {
        const pid = t?.project?.id || t?.id;
        if (!pid || t?.project?._idbBody) continue;
        lastTrashCache.set(pid, `${t.deletedAt || 0}:${(t.project?.html || '').length}`);
      }
      lastReadingCache.clear();
      const allKeys = new Set([
        ...Object.keys(s.readingAnnotations || {}),
        ...Object.keys(s.readingSummaries || {}),
      ]);
      for (const dk of allKeys) {
        if (dk.startsWith('_')) continue;
        const entry = computeReadingEntry(dk, s.readingAnnotations?.[dk], s.readingSummaries?.[dk]);
        lastReadingCache.set(dk, computeReadingSig(entry));
      }
      if (!s._idbLibrary) {
        lastLibrarySig = computeLibrarySig(s.library || []);
      }
      lastMetaSig = JSON.stringify({ ...computeMetaPayload(s), updatedAt: 0 });
    }

    function loadInitialState() {
      const base = {
        profile: { role: '', stage: '' },
        projects: [],
        current: '',
        completed: false,
        snapshots: {},
        trash: [],
        categories: defaultCategories.map(c => ({ ...c })),
        library: [],
        customTemplates: [],
      };
      let saved = null;
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) saved = JSON.parse(raw);
        if (raw && !Array.isArray(saved?.projects)) throw Error('项目索引格式无效');
      } catch (error) {
        readBlocked = true;
        deps.onReadError?.(error);
      }

      baseRevision = revisionOf(saved);
      if (saved && Array.isArray(saved.projects)) {
        Object.assign(base, saved);
        if (saved._storageVersion === 2) {
          needsHydration = true;
        } else if (WorkspaceStore) {
          needsFullMigration = true;
        }
      }
      base.profile ||= { role: '', stage: '' };
      base.snapshots ||= {};
      base.trash ||= [];
      if (!Array.isArray(base.categories) || !base.categories.length) {
        base.categories = defaultCategories.map(c => ({ ...c }));
      }
      if (!Array.isArray(base.library)) base.library = [];
      if (!Array.isArray(base.customTemplates)) base.customTemplates = [];
      if (typeof normalizeLibraryRecord === 'function') base.library.forEach(r => normalizeLibraryRecord(r, base.categories));
      if (typeof migrateAvailability === 'function') {
        base.projects.forEach(p => (p.records || []).forEach(migrateAvailability));
        base.trash.forEach(t => (t.project?.records || []).forEach(migrateAvailability));
      }

      if (!needsHydration && !needsFullMigration) {
        seedDirtyCachesFromState(base);
      }
      return base;
    }

    async function hydrateSnapshotsFromColdStore(targetState = stateProvider?.()) {
      if (!SnapshotStore || !targetState?.snapshots) return;
      const jobs = [];
      for (const [pid, list] of Object.entries(targetState.snapshots)) {
        if (!Array.isArray(list)) continue;
        const missing = list.filter(s => s && typeof s.html !== 'string' && s.coldId);
        if (!missing.length) continue;
        jobs.push(SnapshotStore.getByProject(pid).then(rows => {
          if (!Array.isArray(rows) || !rows.length) return;
          const byId = new Map(rows.map(r => [r.id, r]));
          for (const s of list) {
            const cid = s.coldId;
            const hit = cid && byId.get(cid);
            if (hit && typeof hit.html === 'string') {
              if (typeof s.html !== 'string') s.html = hit.html;
              persistedColdSnaps.add(s);
            }
          }
        }).catch(() => {}));
      }
      if (jobs.length) await Promise.all(jobs);
    }

    async function ensureProjectHydrated(projectId, targetState = stateProvider?.()) {
      if (!WorkspaceStore || !projectId || !targetState) return null;
      const proj = (targetState.projects || []).find(p => p.id === projectId);
      if (!proj) return null;
      if (!proj._idbBody && !proj._idbRecords && typeof proj.html === 'string') return proj;
      try {
        const storedProj = await WorkspaceStore.get('projects', projectId);
        if (!storedProj || typeof storedProj.html !== 'string' || (proj._idbRecords && !Array.isArray(storedProj.records))) {
          throw Error('文稿尚未完整载入。');
        }
        if (storedProj) {
          if (typeof proj.html !== 'string' || proj._idbBody) {
            proj.html = typeof storedProj.html === 'string' ? storedProj.html : '';
          }
          if (proj._idbRecords && Array.isArray(storedProj.records)) {
            proj.records = storedProj.records;
          }
          proj.sectionSummaries ??= storedProj.sectionSummaries;
          delete proj._idbBody;
          delete proj._idbRecords;
          delete proj._hotMirror;
          if (typeof migrateAvailability === 'function') {
            (proj.records || []).forEach(migrateAvailability);
          }
          lastProjectCache.set(proj.id, {
            htmlRef: proj.html,
            metaSig: computeProjectMetaSig(proj),
          });
        }
      } catch (error) {
        deps.onReadError?.(error);
        return null;
      }
      return proj;
    }

    async function ensureTrashHydrated(projectId, targetState = stateProvider?.()) {
      if (!WorkspaceStore || !projectId || !targetState) return null;
      const entry = (targetState.trash || []).find(t => (t?.project?.id || t?.id) === projectId);
      if (!entry) return null;
      if (!entry.project?._idbBody && typeof entry.project?.html === 'string') return entry;
      try {
        const stored = await WorkspaceStore.get('trash', projectId);
        if (typeof stored?.project?.html === 'string') {
          entry.project = stored.project;
          delete entry.project._idbBody;
          delete entry.project._idbRecords;
          if (typeof migrateAvailability === 'function') {
            (entry.project.records || []).forEach(migrateAvailability);
          }
        }
      } catch (error) { deps.onReadError?.(error); }
      return entry.project?._idbBody ? null : entry;
    }

    async function hydrateAll(targetState = stateProvider?.()) {
      if (!targetState) return;
      if (hydrationPromise) return hydrationPromise;
      hydrationPromise = (async () => {
        try {
          if (WorkspaceStore) {
            const all = await WorkspaceStore.readAll();
            let changed = false;

            if (Array.isArray(all.projects) && all.projects.length) {
              const byId = new Map(all.projects.map(p => [p.id, p]));
              for (const proj of targetState.projects || []) {
                const full = byId.get(proj.id);
                if (!full || typeof full.html !== 'string' || (proj._idbRecords && !Array.isArray(full.records))) continue;
                if (proj._idbBody || typeof proj.html !== 'string') {
                  proj.html = typeof full.html === 'string' ? full.html : '';
                  changed = true;
                }
                if (proj._idbRecords && Array.isArray(full.records)) {
                  proj.records = full.records;
                  changed = true;
                }
                if (proj.sectionSummaries == null && full.sectionSummaries) {
                  proj.sectionSummaries = full.sectionSummaries;
                  changed = true;
                }
                delete proj._idbBody;
                delete proj._idbRecords;
                delete proj._hotMirror;
                if (typeof migrateAvailability === 'function') (proj.records || []).forEach(migrateAvailability);
                lastProjectCache.set(proj.id, { htmlRef: proj.html || '', metaSig: computeProjectMetaSig(proj) });
              }
            }

            if (Array.isArray(all.library) && targetState._idbLibrary) {
              targetState.library = all.library;
              if (typeof normalizeLibraryRecord === 'function') targetState.library.forEach(r => normalizeLibraryRecord(r, targetState.categories));
              delete targetState._idbLibrary;
              lastLibrarySig = computeLibrarySig(targetState.library);
              changed = true;
            }

            if (Array.isArray(all.reading) && (all.reading.length || targetState._idbReading)) {
              targetState.readingAnnotations ||= {};
              targetState.readingSummaries ||= {};
              for (const row of all.reading) {
                if (!row?.docKey) continue;
                if (targetState._idbReading || !Array.isArray(targetState.readingAnnotations[row.docKey])) {
                  targetState.readingAnnotations[row.docKey] = Array.isArray(row.annotations) ? row.annotations : [];
                  changed = true;
                }
                if (row.summary && (targetState._idbReading || !targetState.readingSummaries[row.docKey])) {
                  targetState.readingSummaries[row.docKey] = row.summary;
                  changed = true;
                }
                lastReadingCache.set(row.docKey, computeReadingSig(computeReadingEntry(row.docKey, targetState.readingAnnotations[row.docKey], targetState.readingSummaries[row.docKey])));
              }
              delete targetState._idbReading;
            }

            if (Array.isArray(all.trash) && all.trash.length) {
              const byId = new Map(all.trash.map(t => [t.id, t]));
              for (const t of targetState.trash || []) {
                const pid = t?.project?.id || t?.id;
                const full = pid && byId.get(pid);
                if (typeof full?.project?.html === 'string' && (t.project?._idbBody || typeof t.project?.html !== 'string')) {
                  t.project = full.project;
                  delete t.project._idbBody;
                  delete t.project._idbRecords;
                  if (typeof migrateAvailability === 'function') (t.project.records || []).forEach(migrateAvailability);
                  changed = true;
                }
                if (pid) lastTrashCache.set(pid, `${t.deletedAt || 0}:${(t.project?.html || '').length}`);
              }
            }

            if (targetState._idbLibrary || targetState._idbReading ||
                (targetState.projects || []).some(p => p._idbBody || p._idbRecords) ||
                (targetState.trash || []).some(t => t.project?._idbBody)) {
              throw Error('本地数据库缺少工作区内容。');
            }
            if (changed && typeof onHydrated === 'function') {
              onHydrated(targetState);
            }
          }
          await hydrateSnapshotsFromColdStore(targetState);
        } catch (err) {
          readBlocked = true;
          deps.onReadError?.(err);
          throw err;
        }
      })();
      try {
        await hydrationPromise;
        needsHydration = false;
        readBlocked = false;
      } finally {
        hydrationPromise = null;
      }
    }

    function migrateLegacyWorkspaceToIdb(s) {
      if (!WorkspaceStore || !s) return Promise.resolve();
      return persistWorkspace(s);
    }

    function queueDeltaIdbWrites(stored) {
      const ops = [];

      // 1. Projects (only write created/modified projects, delete removed projects)
      const currentProjectIds = new Set();
      for (const p of stored.projects || []) {
        if (!p?.id) continue;
        currentProjectIds.add(p.id);
        if (p._idbBody || p._idbRecords) continue;
        const htmlRef = typeof p.html === 'string' ? p.html : '';
        const metaSig = computeProjectMetaSig(p);
        const prev = lastProjectCache.get(p.id);
        if (!prev || prev.htmlRef !== htmlRef || prev.metaSig !== metaSig) {
          const cleanProj = { ...p };
          delete cleanProj._hotMirror;
          delete cleanProj._idbBody;
          delete cleanProj._idbRecords;
          ops.push({ store: 'projects', type: 'put', value: cleanProj });
          lastProjectCache.set(p.id, { htmlRef, metaSig });
        }
      }
      for (const oldId of [...lastProjectCache.keys()]) {
        if (!currentProjectIds.has(oldId)) {
          ops.push({ store: 'projects', type: 'del', key: oldId });
          lastProjectCache.delete(oldId);
        }
      }

      // 2. Library
      if (!stored._idbLibrary) {
        const lib = stored.library || [];
        const libSig = computeLibrarySig(lib);
        if (libSig !== lastLibrarySig) {
          ops.push({ store: 'library', type: 'put', value: { key: 'all', items: lib, updatedAt: Date.now() } });
          lastLibrarySig = libSig;
        }
      }

      // 3. Reading annotations & summaries (per PDF docKey)
      if (!stored._idbReading) {
        const docKeys = new Set([
          ...Object.keys(stored.readingAnnotations || {}),
          ...Object.keys(stored.readingSummaries || {}),
        ]);
        const activeKeys = new Set();
        for (const dk of docKeys) {
          if (!dk || dk.startsWith('_')) continue;
          activeKeys.add(dk);
          const entry = computeReadingEntry(dk, stored.readingAnnotations?.[dk], stored.readingSummaries?.[dk]);
          const sig = computeReadingSig(entry);
          if (lastReadingCache.get(dk) !== sig) {
            ops.push({ store: 'reading', type: 'put', value: entry });
            lastReadingCache.set(dk, sig);
          }
        }
        for (const oldKey of [...lastReadingCache.keys()]) {
          if (!activeKeys.has(oldKey)) {
            ops.push({ store: 'reading', type: 'del', key: oldKey });
            lastReadingCache.delete(oldKey);
          }
        }
      }

      // 4. Trash
      const trashIds = new Set();
      for (const t of stored.trash || []) {
        const pid = t?.project?.id || t?.id;
        if (!pid) continue;
        trashIds.add(pid);
        if (t.project?._idbBody) continue;
        const tSig = JSON.stringify(t);
        if (lastTrashCache.get(pid) !== tSig) {
          ops.push({ store: 'trash', type: 'put', value: { id: pid, deletedAt: t.deletedAt || Date.now(), project: t.project } });
          lastTrashCache.set(pid, tSig);
        }
      }
      for (const oldTid of [...lastTrashCache.keys()]) {
        if (!trashIds.has(oldTid)) {
          ops.push({ store: 'trash', type: 'del', key: oldTid });
          lastTrashCache.delete(oldTid);
        }
      }

      // 5. Meta manifest
      const meta = computeMetaPayload(stored);
      const metaSig = JSON.stringify({ ...meta, updatedAt: 0 });
      if (metaSig !== lastMetaSig) {
        ops.push({ store: 'meta', type: 'put', value: meta });
        lastMetaSig = metaSig;
      }

      return structuredClone(ops);
    }

    function buildLocalStorageWorkspace(stored, stripAllHot = false, cold = []) {
      const rawSnaps = stored.snapshots || {};
      const tieredSnaps = {};
      let budget = stripAllHot ? 0 : HOT_SNAPSHOT_BUDGET;

      for (const [pid, list] of Object.entries(rawSnaps)) {
        if (!Array.isArray(list)) {
          tieredSnaps[pid] = list;
          continue;
        }
        tieredSnaps[pid] = list.map((snap, idx) => {
          if (!snap || typeof snap !== 'object') return snap;
          const cid = ensureSnapshotColdId(pid, snap);
          const hasHtml = typeof snap.html === 'string';
          if (hasHtml && SnapshotStore && !persistedColdSnaps.has(snap)) {
            cold.push({ ref: snap, row: { id: cid, projectId: pid, ts: snap.ts, title: snap.title, chars: snap.chars, manual: Boolean(snap.manual), html: snap.html } });
          }
          const canKeepHot = !stripAllHot && idx === 0 && hasHtml && snap.html.length <= MAX_HOT_SNAPSHOT_LEN && (!SnapshotStore || budget >= snap.html.length);
          if (canKeepHot) {
            budget -= snap.html.length;
            return { ...snap, coldId: cid };
          }
          if (SnapshotStore) {
            const summary = snap.summary || (hasHtml ? snap.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) : '');
            const { html: _drop, ...rest } = snap;
            return { ...rest, coldId: cid, summary };
          }
          return snap;
        });
      }
      const hasIdb = Boolean(WorkspaceStore);
      const activeId = stored.current || '';
      let inactiveRecordsBudget = stripAllHot ? 0 : INACTIVE_RECORDS_BUDGET;
      const compactProjects = (stored.projects || []).map(p => {
        if (!p || typeof p !== 'object') return p;
        const isActive = p.id === activeId;
        const htmlStr = typeof p.html === 'string' ? p.html : '';
        if (hasIdb && !stripAllHot && htmlStr.length <= INLINE_SMALL_HTML_LEN) {
          if (!isActive && Array.isArray(p.records) && p.records.length) {
            const estBytes = p.records.length * 420;
            if (inactiveRecordsBudget < estBytes) {
              return { ...p, records: [], _idbRecords: true };
            }
            inactiveRecordsBudget -= estBytes;
          }
          return p;
        }
        if (hasIdb && (!isActive || stripAllHot || htmlStr.length > MAX_HOT_PROJECT_LEN)) {
          const { html: _dropHtml, ...rest } = p;
          const nextProj = {
            ...rest,
            chars: Number(p.chars) || htmlStr.replace(/<[^>]+>/g, '').replace(/\s/g, '').length,
            _idbBody: true,
          };
          if (!isActive && Array.isArray(p.records) && p.records.length) {
            const estBytes = p.records.length * 420;
            if (stripAllHot || inactiveRecordsBudget < estBytes) {
              nextProj.records = [];
              nextProj._idbRecords = true;
            } else {
              inactiveRecordsBudget -= estBytes;
            }
          }
          return nextProj;
        }
        if (hasIdb && isActive) {
          return { ...p, _hotMirror: true };
        }
        return p;
      });

      const compactTrash = (stored.trash || []).map(item => {
        if (!item?.project || !hasIdb) return item;
        const { html: _dropTrashHtml, ...restProj } = item.project;
        return {
          ...item,
          project: {
            ...restProj,
            _idbBody: true,
            ...(stripAllHot ? { records: [], _idbRecords: true } : {}),
          },
        };
      });

      let compactLibrary = stored.library || [];
      let idbLibrary = Boolean(stored._idbLibrary);
      if (hasIdb) {
        if (stripAllHot || compactLibrary.length > MAX_MANIFEST_LIBRARY_COUNT) {
          compactLibrary = [];
          idbLibrary = true;
        } else if (compactLibrary.length) {
          try {
            if (JSON.stringify(compactLibrary).length > MAX_MANIFEST_LIBRARY_BYTES) {
              compactLibrary = [];
              idbLibrary = true;
            }
          } catch (_) {
            compactLibrary = [];
            idbLibrary = true;
          }
        }
      }

      let compactAnnos = stored.readingAnnotations;
      let compactSums = stored.readingSummaries;
      let idbReading = Boolean(stored._idbReading);
      if (hasIdb && (compactAnnos || compactSums)) {
        if (stripAllHot) {
          compactAnnos = {};
          compactSums = {};
          idbReading = true;
        } else {
          try {
            const size = JSON.stringify({ a: compactAnnos || {}, s: compactSums || {} }).length;
            if (size > MAX_MANIFEST_READING_BYTES) {
              compactAnnos = {};
              compactSums = {};
              idbReading = true;
            }
          } catch (_) {
            compactAnnos = {};
            compactSums = {};
            idbReading = true;
          }
        }
      }

      return {
        ...stored,
        _storageVersion: 2,
        _tabId: tabId,
        projects: compactProjects,
        trash: compactTrash,
        library: compactLibrary,
        ...(idbLibrary ? { _idbLibrary: true } : {}),
        ...(compactAnnos ? { readingAnnotations: compactAnnos } : {}),
        ...(compactSums ? { readingSummaries: compactSums } : {}),
        ...(idbReading ? { _idbReading: true } : {}),
        snapshots: tieredSnaps,
      };
    }

    // The marker is removed only after IDB commits. Both possible outcomes
    // of a renderer crash have a matching index in the same DB as the bodies.
    const marker = storageKey + '-publishing';
    const checkpointKey = 'workspace-checkpoint';
    let checkpointReady = false;
    function recoverInterrupted() {
      if (!WorkspaceStore?.get) return null;
      try { if (!localStorage.getItem(marker)) return null; }
      catch { return null; } // loadInitialState reports unavailable storage.
      readBlocked = true;
      const recover = async () => {
        const id = localStorage.getItem(marker);
        if (!id) return;
        const row = await WorkspaceStore.get('meta', checkpointKey);
        if (!row?.values || !Object.hasOwn(row.values,storageKey)) throw Error('缺少可恢复的索引');
        if (id !== localStorage.getItem(marker)) return;
        const keys = [storageKey,workflowKey,chatHistoryKey,reviewHistoryKey].filter(k=>Object.hasOwn(row.values,k));
        for (const key of keys) localStorage.removeItem(key);
        for (const key of keys) if (row.values[key]!=null) localStorage.setItem(key,row.values[key]);
        localStorage.removeItem(marker);
      };
      return window.navigator?.locks ? window.navigator.locks.request(storageKey,recover) : recover();
    }

    // Publish the small manifest at the end of the IDB transaction. Roll back
    // synchronous mirrors if any write fails or the transaction subsequently aborts.
    async function commit(manifest, minimal, write, extra = {}) {
      checkRevision();
      const previous = new Map();
      const revision = tabId + '-' + (++sequence);
      const journal = WorkspaceStore?.put && WorkspaceStore?.get;
      if (journal && (!checkpointReady || Object.keys(extra).length)) {
        const values = Object.fromEntries([storageKey,...Object.keys(extra)].map(k=>[k,localStorage.getItem(k)]));
        await WorkspaceStore.put('meta',{key:checkpointKey,values});
        checkRevision();
      }
      let published = false;
      function put(key, value) {
        if (!previous.has(key)) previous.set(key, localStorage.getItem(key));
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
      function publish() {
        checkRevision();
        if (journal) put(marker,revision);
        for (const [key, value] of Object.entries(extra)) put(key, value);
        try { put(storageKey, JSON.stringify({...manifest, _revision: revision})); }
        catch (err) {
          if (!minimal) throw err;
          put(storageKey, JSON.stringify({...minimal(), _revision: revision}));
        }
        published = true;
        if (journal) return {key:checkpointKey,values:{...extra,[storageKey]:localStorage.getItem(storageKey)}};
      }
      try {
        await write(publish);
        if (!published) publish();
      } catch (err) {
        try {
          for (const key of previous.keys()) localStorage.removeItem(key);
          for (const [key, value] of previous) if (value != null) localStorage.setItem(key, value);
        } catch {
          throw Error('本地回滚未完成，请停止编辑并保留恢复前副本。');
        }
        throw err;
      }
      if (journal) {
        checkpointReady = true;
        localStorage.removeItem(marker);
      }
      baseRevision = revision;
      broadcastSaved(manifest.current || '');
    }

    async function saveCold(cold) {
      if (!cold.length) return;
      await SnapshotStore.putMany(cold.map(item => item.row));
      cold.forEach(item => persistedColdSnaps.add(item.ref));
    }

    function persistWorkspace(stored) {
      if (restoring) throw Error('工作区正在恢复，请稍后重试。');
      checkRevision();
      const cold = [];
      if (stored.projects?.some(p=>p.id===stored.current && (p._idbBody || p._idbRecords))) {
        throw Error('请等待当前文稿读取完成。');
      }
      const manifest = buildLocalStorageWorkspace(stored, false, cold);
      const ops = WorkspaceStore ? queueDeltaIdbWrites(stored) : [];
      needsFullMigration = false;
      return enqueueIdb(async () => {
        const batch = retryOps.concat(ops);
        try {
          checkRevision();
          await saveCold(cold);
          await commit(manifest, WorkspaceStore && (() => buildLocalStorageWorkspace(manifest, true)),
            publish => WorkspaceStore ? WorkspaceStore.runBatch(batch, publish) : publish());
          retryOps = [];
        } catch (error) {
          retryOps = batch;
          throw error;
        }
      });
    }

    async function replaceAllWorkspace(nextState, extra = {}) {
      if (restoring) throw Error('已有恢复任务正在执行。');
      restoring = true;
      try {
        await flushIdbWrites();
        await enqueueIdb(async () => {
          checkRevision();
          // New IDs keep existing cold rows reachable if publishing fails.
          for (const list of Object.values(nextState.snapshots || {})) {
            for (const snap of list) snap.coldId = tabId + '-' + uid();
          }
          const cold = [];
          const manifest = buildLocalStorageWorkspace(nextState, false, cold);
          await saveCold(cold);
          const annotations = nextState.readingAnnotations || {};
          const summaries = nextState.readingSummaries || {};
          const reading = [...new Set([...Object.keys(annotations), ...Object.keys(summaries)])]
            .filter(k => k && !k.startsWith('_')).map(k => computeReadingEntry(k, annotations[k], summaries[k]));
          const data = { meta: computeMetaPayload(nextState), projects: nextState.projects || [],
            library: nextState.library || [], reading, trash: nextState.trash || [], chat: extra.chatHistory ?? undefined };
          const mirrors = {[reviewHistoryKey]: extra.reviewHistory ?? null, [chatHistoryKey]: extra.chatHistory ?? null};
          if (Object.hasOwn(extra, 'workflows')) mirrors[workflowKey] = extra.workflows;
          await commit(manifest, WorkspaceStore && (() => buildLocalStorageWorkspace(nextState, true)),
            publish => WorkspaceStore ? WorkspaceStore.replaceAll(data, publish) : publish(), mirrors);
          seedDirtyCachesFromState(nextState);
        }, true);
      } finally { restoring = false; }
    }

    // 跨标签页防覆盖同步监听
    let bc = null;
    function handleIncomingSync(payload) {
      if (!payload || payload.tabId === tabId) return;
      crossTabConflict = true;
      if (typeof onCrossTabConflict === 'function') {
        onCrossTabConflict(payload);
      }
    }

    try {
      if (typeof BroadcastChannel === 'function') {
        bc = new BroadcastChannel('zhixu-workspace-sync-v1');
        bc.onmessage = event => {
          if (event?.data?.type === 'workspace-saved') {
            handleIncomingSync(event.data);
          }
        };
      }
    } catch (_) {}

    window.addEventListener('storage', event => {
      if (event.key !== storageKey || !event.newValue) return;
      try {
        const next = JSON.parse(event.newValue);
        if (next?._tabId && next._tabId !== tabId) {
          handleIncomingSync({ type: 'workspace-saved', tabId: next._tabId, projectId: next.current || '', ts: Date.now() });
        }
      } catch (_) {}
    });

    function broadcastSaved(projectId) {
      if (!bc) return;
      try {
        bc.postMessage({ type: 'workspace-saved', tabId, projectId, ts: Date.now() });
      } catch (_) {}
    }

    async function measureStorageFootprint(targetState = stateProvider?.()) {
      let localBytes = 0;
      try {
        localBytes = new Blob([
          localStorage.getItem(storageKey) || '',
          localStorage.getItem(chatHistoryKey) || '',
          localStorage.getItem(reviewHistoryKey) || '',
        ]).size;
      } catch (_) {}

      let idbBytes = 0;
      try {
        const jsonParts = [
          JSON.stringify(targetState?.projects || []),
          JSON.stringify(targetState?.library || []),
          JSON.stringify(targetState?.readingAnnotations || {}),
          JSON.stringify(targetState?.readingSummaries || {}),
          JSON.stringify(targetState?.trash || []),
        ];
        idbBytes = new Blob(jsonParts).size;
      } catch (_) {}

      let quotaUsage = 0;
      try {
        if (navigator.storage?.estimate) {
          const est = await navigator.storage.estimate();
          quotaUsage = Number(est?.usage) || 0;
        }
      } catch (_) {}

      return {
        localBytes,
        idbBytes: Math.max(idbBytes, quotaUsage ? 0 : idbBytes),
        quotaUsage,
      };
    }

    function storeSnapshot(id, snapshot, targetState, saveFn, isManualDraft = false) {
      ensureSnapshotColdId(id, snapshot);
      const previous = targetState.snapshots[id];
      const last = previous?.[0];
      if (!snapshot.manual && last && (last.html === snapshot.html || snapshot.ts - last.ts < 60000)) return true;
      targetState.snapshots[id] = [snapshot, ...(previous || [])].slice(0, 40);
      if (saveFn(isManualDraft)) return true;
      if (previous) targetState.snapshots[id] = previous;
      else delete targetState.snapshots[id];
      return false;
    }

    return {
      tabId,
      persistedColdSnaps,
      setStateProvider,
      recoverInterrupted,
      loadInitialState,
      persistWorkspace,
      hydrateAll,
      ensureProjectHydrated,
      ensureTrashHydrated,
      hydrateSnapshotsFromColdStore,
      buildLocalStorageWorkspace,
      ensureSnapshotColdId,
      storeSnapshot,
      replaceAllWorkspace,
      flushIdbWrites,
      migrateLegacyWorkspaceToIdb,
      measureStorageFootprint,
      needsMigration: () => needsFullMigration,
      needsInitialHydration: () => needsHydration,
      hasPendingWrites: () => pending > 0 || restoring,
      hasCrossTabConflict: () => crossTabConflict,
      clearCrossTabConflict: () => { crossTabConflict = false; },
      markProjectDirty: pid => { if (pid) lastProjectCache.delete(pid); },
    };
  }

  function createEditorAutosave({$,current,activeDraft,save,failed}){
    let editorHtmlDirty=false,editorSaveTimer=0,editorSaveMaxTimer=0;
    function flushEditorHtml(){
      if(!editorHtmlDirty)return false;
      editorHtmlDirty=false;
      const p=current(),editor=$('editor');
      if(!p||!editor)return false;
      if(editor.querySelector('.flow-ghost')){
        const manuscript=editor.cloneNode(true);
        manuscript.querySelectorAll('.flow-ghost').forEach(ghost=>ghost.remove());
        p.html=manuscript.innerHTML;
      }else{
        p.html=editor.innerHTML;
      }
      return true;
    }
    function cancelPendingEditorSave(){
      if(editorSaveTimer){clearTimeout(editorSaveTimer);editorSaveTimer=0;}
      if(editorSaveMaxTimer){clearTimeout(editorSaveMaxTimer);editorSaveMaxTimer=0;}
    }
    function flushPendingEditorSave(){
      cancelPendingEditorSave();
      const hadDirty=flushEditorHtml();
      if(hadDirty||failed())return save();
      return true;
    }
    function scheduleEditorSave(){
      editorHtmlDirty=true;
      const status=$('save-status');
      if(status&&!activeDraft())status.textContent='编辑中…';
      if(editorSaveTimer)clearTimeout(editorSaveTimer);
      editorSaveTimer=setTimeout(flushPendingEditorSave,220);
      if(!editorSaveMaxTimer)editorSaveMaxTimer=setTimeout(flushPendingEditorSave,1200);
    }
    return {
      flushEditorHtml,cancelPendingEditorSave,flushPendingEditorSave,scheduleEditorSave,
      dirty:()=>editorHtmlDirty,
      reset(){cancelPendingEditorSave();editorHtmlDirty=false}
    };
  }

  function createChatStorage({getState,current,save,saveAndWait}){
    return {
      readDraft(id){
        const stored=getState().chatDrafts?.[id];
        if(typeof stored==='string')return stored;
        if(id==='__independent__')return getState().independentAssistantDraft||'';
        const project=getState().projects.find(item=>item.id===id)||getState().trash.find(item=>item.project?.id===id)?.project;
        return project?.assistantDraft||'';
      },
      saveDraft(id,value){getState().chatDrafts={...getState().chatDrafts,[id]:value};save()},
      selectConversation(id){getState().chatConversationId=id;save()},
      async saveSectionSummaries(project,summaries){
        if(current()!==project)return false;
        const previous=project.sectionSummaries;
        project.sectionSummaries=summaries;
        if(await saveAndWait())return true;
        if(project.sectionSummaries===summaries)project.sectionSummaries=previous;
        return false;
      }
    };
  }

  Object.assign(window.ZhixuModules,{createStorageEngine,createEditorAutosave,createChatStorage});
})();
