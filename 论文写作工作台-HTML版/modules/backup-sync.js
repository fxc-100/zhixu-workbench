/* 备份、校验、自动备份策略与恢复弹窗模块。
 * 通过 window.ZhixuModules.createBackupSync(deps) 注入依赖。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createBackupSync(deps) {
    const {
      $,
      uid,
      formatTime,
      escape,
      getState,
      savedWorkspace,
      maxDocuments,
      flushEditorSnapshots,
      storageEngine,
      FileStore,
      BackupStore,
      dialog,
      clearPendingSnapshots,
      clearSaveFailed,
      reviewHistoryKey = 'zhixu-review-history-v1',
      chatHistoryKey = 'zhixu-ai-chat-history-v1',
    } = deps;

    function backupRefs(value, result = []) {
      if (!value || typeof value !== 'object') return result;
      if (Array.isArray(value)) {
        value.forEach(v => backupRefs(v, result));
        return result;
      }
      if (Array.isArray(value.attachments)) {
        value.attachments.forEach(a => {
          if (a && typeof a.id === 'string') result.push(a);
        });
      }
      Object.values(value).forEach(v => backupRefs(v, result));
      return result;
    }

    function remapCitationAttachments(value, map) {
      if (!value || typeof value !== 'object') return;
      if (typeof value.html === 'string' && value.html.includes('data-evidence-attachment')) {
        const root = document.createElement('template');
        root.innerHTML = value.html;
        for (const cite of root.content.querySelectorAll('[data-evidence-attachment]')) {
          const id = map.get(cite.dataset.evidenceAttachment);
          if (id) cite.dataset.evidenceAttachment = id;
        }
        value.html = root.innerHTML;
      }
      Object.values(value).forEach(item => remapCitationAttachments(item, map));
    }

    const encodeBackupBlob = blob => new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });

    async function checksumBackup(b) {
      try {
        if (!window.crypto || !crypto.subtle) return '';
        const payload = JSON.stringify({ state: b.state, files: b.files, extra: b.extra ?? null });
        const bytes = new TextEncoder().encode(payload);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
      } catch (_) {
        return '';
      }
    }

    async function readChatHistoryRaw() {
      const raw = localStorage.getItem(chatHistoryKey);
      if (raw != null) return raw;
      const chatStore = window.ZhixuStore?.WorkspaceStore;
      if (chatStore) {
        try {
          const row = await chatStore.get('chat', 'history');
          if (row?.value != null) {
            return typeof row.value === 'string' ? row.value : JSON.stringify(row.value);
          }
        } catch (_) {}
      }
      return null;
    }

    async function readAiMemoryMeta() {
      try {
        const r = await fetch('/api/ai/memory', { cache: 'no-store' });
        if (!r.ok) return null;
        const data = await r.json().catch(() => null);
        if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
        if (data.profile == null && !Array.isArray(data.items)) return null;
        return {
          enabled: data.enabled !== false,
          profile: data.profile && typeof data.profile === 'object' ? data.profile : {},
          items: Array.isArray(data.items) ? data.items : [],
        };
      } catch (_) {
        return null;
      }
    }

    async function restoreAiMemoryMeta(aiMemory) {
      if (!aiMemory || typeof aiMemory !== 'object' || Array.isArray(aiMemory)) return false;
      try {
        const r = await fetch('/api/ai/memory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'replaceAll', memory: aiMemory }),
        });
        if (r.ok) {
          window.dispatchEvent(new Event('workbench-memory-changed'));
          return true;
        }
      } catch (_) {}
      return false;
    }

    function requireComplete(state, workflows) {
      const projects = [...state.projects, ...(state.trash || []).map(t => t.project)];
      if (state._idbLibrary || state._idbReading ||
          projects.some(p => !p?.id || p._idbBody || p._idbRecords || typeof p.html !== 'string') ||
          Object.values(state.snapshots || {}).some(list => !Array.isArray(list) || list.some(s => typeof s?.html !== 'string'))) {
        throw Error('正文、文献或历史版本未完整读取，请检查存储并重试。');
      }
      if (workflows != null && (typeof workflows !== 'string' || !Array.isArray(JSON.parse(workflows)?.flows))) {
        throw Error('工作流备份格式无效。');
      }
    }

    async function buildWorkspaceBackup(includeChat = true, reason = 'manual') {
      if (deps.flushPendingEditorSave?.() === false) throw Error('请先保存文稿。');
      flushEditorSnapshots();
      await storageEngine.flushIdbWrites();
      if (storageEngine.needsInitialHydration()) await storageEngine.hydrateAll(getState());
      else await storageEngine.hydrateSnapshotsFromColdStore(getState());
      const snapshot = JSON.parse(JSON.stringify(savedWorkspace()));
      delete snapshot._libraryDeletes;
      const extra = { reviewHistory: localStorage.getItem(reviewHistoryKey), workflows: localStorage.getItem('zhixu-node-workflows-v1') };
      requireComplete(snapshot, extra.workflows);
      if (reason.startsWith('auto-') && !snapshot.projects.length && !snapshot.trash.length && !snapshot.library.length && !extra.workflows) return null;
      const review = await window.ZhixuStore?.ReviewStore?.get('submitted-paper');
      if (review) {
        const history = JSON.parse(extra.reviewHistory || '{}');
        history['submitted-paper'] ??= review;
        extra.reviewHistory = JSON.stringify(history);
      }
      if (includeChat) {
        extra.chatHistory = await readChatHistoryRaw();
      } else {
        delete snapshot.chatDrafts;
        delete snapshot.chatConversationId;
        delete snapshot.independentAssistantDraft;
        for (const project of [...snapshot.projects, ...snapshot.trash.map(item => item.project)].filter(Boolean)) {
          delete project.assistantDraft;
        }
      }
      const aiMemory = await readAiMemoryMeta();
      if (aiMemory) extra.aiMemory = aiMemory;
      const ids = new Set(backupRefs(snapshot).map(attachment => attachment.id));
      const files = [];
      for (const id of ids) {
        const item = await FileStore.get(id);
        if (!item?.blob) throw new Error('存在缺失附件，请检查后重试。');
        files.push({ id, name: item.name, type: item.type, data: await encodeBackupBlob(item.blob) });
      }
      const backup = {
        id: uid() + '-' + uid(),
        format: 'zhixu-workspace-backup',
        version: 1,
        createdAt: new Date().toISOString(),
        reason,
        state: snapshot,
        files,
        extra,
      };
      backup.checksum = await checksumBackup(backup);
      return backup;
    }

    async function mirrorBackup(b) {
      if (location.protocol !== 'http:' || !/^(?:127\.0\.0\.1|localhost|zhixu-[a-f0-9]{32}\.localhost)$/.test(location.hostname) || !b.checksum) return false;
      try {
        const resp = await fetch('/api/workspace/backup', {
          method:'POST', headers:{'Content-Type':'application/json','X-Zhixu-Backup':'1'},
          body:JSON.stringify(b), signal:AbortSignal.timeout(60000)
        });
        if (resp.ok && (await resp.json()).checksum === b.checksum) return true;
      } catch { /* Browser copy remains available. */ }
      window.workbenchOperations?.record('磁盘备份','失败','请导出独立 JSON 副本');
      return false;
    }

    const AutoBackup = (() => {
      const CFG_KEY = 'zhixu-autobackup-cfg-v1';
      const FLAG_KEY = 'zhixu-autobackup-pending-v1';
      const DEFAULTS = { enabled: true, intervalMinutes: 30, changeThreshold: 12, keepCount: 20 };
      let cfg = loadCfg();
      let changeCount = 0;
      let timer = null;
      let running = false;

      function loadCfg() {
        try {
          const raw = localStorage.getItem(CFG_KEY);
          return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
        } catch (_) {
          return { ...DEFAULTS };
        }
      }

      function persist() {
        try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (_) {}
      }

      function get() { return { ...cfg }; }

      function set(patch) {
        cfg = { ...cfg, ...patch };
        persist();
        schedule();
        return get();
      }

      async function prune() {
        const all = await BackupStore.list();
        const auto = all.filter(b => b.reason === 'auto-change' || b.reason === 'auto-timer' || b.reason === 'auto-resume');
        if (auto.length <= cfg.keepCount) return;
        const sorted = [...auto].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        const keepIds = new Set(sorted.slice(0, cfg.keepCount).map(b => b.id));
        const daySeen = new Set();
        const weekSeen = new Set();
        for (const b of sorted) {
          const d = new Date(b.createdAt);
          const day = d.toISOString().slice(0, 10);
          const wk = (() => {
            const t = new Date(d);
            t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
            return t.toISOString().slice(0, 10);
          })();
          if (!daySeen.has(day)) { daySeen.add(day); keepIds.add(b.id); }
          if (!weekSeen.has(wk)) { weekSeen.add(wk); keepIds.add(b.id); }
        }
        for (const b of auto) {
          if (!keepIds.has(b.id)) {
            try { await BackupStore.remove(b.id); } catch (_) {}
          }
        }
      }

      async function create(reason) {
        if (running) return;
        running = true;
        try {
          const b = await buildWorkspaceBackup(false, reason);
          if (!b) return;
          await BackupStore.put(b);
          await mirrorBackup(b);
          await prune();
          try { localStorage.removeItem(FLAG_KEY); } catch (_) {}
          window.workbenchOperations?.record('自动备份', '成功', `${reason} · ${b.state.projects.length} 个项目`);
          return b;
        } catch (e) {
          window.workbenchOperations?.record('自动备份', '失败', e.message);
          throw e;
        } finally {
          running = false;
        }
      }

      function schedule() {
        if (timer) clearInterval(timer);
        if (!cfg.enabled) return;
        timer = setInterval(() => {
          if (document.visibilityState === 'visible') create('auto-timer').catch(() => {});
        }, Math.max(1, cfg.intervalMinutes) * 60 * 1000);
      }

      function onSave() {
        if (!cfg.enabled) return;
        changeCount++;
        if (changeCount >= cfg.changeThreshold) {
          changeCount = 0;
          create('auto-change').catch(() => {});
        }
      }

      function onHide() {
        if (!cfg.enabled) return;
        try { localStorage.setItem(FLAG_KEY, new Date().toISOString()); } catch (_) {}
      }

      async function resume() {
        let pending = null;
        try { pending = localStorage.getItem(FLAG_KEY); } catch (_) {}
        if (pending) await create('auto-resume').catch(() => {});
        schedule();
      }

      return { get, set, create, onSave, onHide, resume };
    })();

    function openBackupDialog() {
      const state = getState();
      dialog(`<div class="backup-space"><p class="backup-eyebrow">数据存储</p><h2>备份与恢复</h2><section class="backup-section"><h3>当前工作台</h3><div id="backup-overview" class="backup-overview"></div><label class="backup-chat-option"><input type="checkbox" id="backup-include-chat" checked> 包含 AI 聊天与草稿</label><button type="button" class="button primary" id="backup-create">创建本机备份</button><p class="backup-note">备份保存在浏览器。本机服务另存最近 5 份到 data/workspace-backups，清理浏览器不会删除磁盘副本。</p></section><section class="backup-section"><h3>我的备份</h3><p>选择一个副本，查看内容、恢复或导出。</p><div id="backup-list"></div><div id="backup-detail"></div></section><section class="backup-section"><h3>从文件恢复</h3><p>选择工作台备份文件（JSON），检查内容再恢复。</p><input type="file" id="backup-input" accept=".json,application/json"><div id="backup-file-detail"></div></section><p id="backup-status" role="status" aria-live="polite"></p><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button></div></div>`);
      const root = $('dialog-content');
      const status = $('backup-status');
      let backups = [];
      let selected = null;
      const overview = (s, n) => `<div class="backup-tile"><strong>项目与文稿</strong><span>${s.projects.length} 个项目 · 含正文、项目文献和版本</span><small>${escape(s.projects.map(p => p.title || '未命名项目').join('、') || '暂无项目')}</small></div><div class="backup-tile"><strong>图书馆与分类</strong><span>${s.library.length} 条文献 · ${s.categories.length} 个分类</span><small>${escape(s.categories.map(c => c.name || '未命名分类').join('、') || '暂无分类')}</small></div><div class="backup-tile"><strong>原始附件</strong><span>${n} 个关联文件</span><small>包含已保存的 PDF、文档等</small></div><div class="backup-tile"><strong>其他工作台资料</strong><span>个人设置、回收站与结构化审阅记录</span><small>与项目和文献一起保存</small></div>`;
      $('backup-overview').innerHTML = overview(state, new Set(backupRefs(state).map(a => a.id)).size);
      const busy = on => root.querySelectorAll('button,input').forEach(e => { e.disabled = on; });
      const details = b => `<p class="backup-note">${escape(formatTime(b.createdAt))} · ${b.reason === 'before-restore' ? '恢复前自动副本' : '工作台备份'}${b.extra?.chatHistory != null ? ' · 含 AI 聊天' : ''}${b.extra?.aiMemory ? ` · 含 AI 记忆库（${Array.isArray(b.extra.aiMemory.items) ? b.extra.aiMemory.items.length : 0} 条）` : ''}。恢复前会自动保留当前工作台副本。</p><div class="backup-overview">${overview(b.state, b.files.length)}</div>`;

      function validate(b) {
        if (!b || b.format !== 'zhixu-workspace-backup' || b.version !== 1 || !b.state || !Array.isArray(b.state.projects) || !Array.isArray(b.state.library) || !Array.isArray(b.state.categories) || !Array.isArray(b.files)) {
          throw new Error('备份格式无效或版本不受支持。');
        }
        requireComplete(b.state, b.extra?.workflows);
        const limit = Math.max(maxDocuments(), Math.min(200, Number(b.state.preferences?.maxDocuments) || 0));
        if (b.state.projects.length > limit) {
          throw new Error(`备份中有 ${b.state.projects.length} 份文档，超过 ${limit} 份上限。请先在设置中调整文稿容量。`);
        }
        if (b.extra && (typeof b.extra !== 'object' || (b.extra.reviewHistory != null && typeof b.extra.reviewHistory !== 'string'))) {
          throw new Error('审阅记录格式无效。');
        }
        if (b.extra?.reviewHistory) {
          try {
            const h = JSON.parse(b.extra.reviewHistory);
            if (!h || Array.isArray(h) || typeof h !== 'object') throw Error();
          } catch {
            throw new Error('审阅记录格式无效。');
          }
        }
        if (b.extra?.chatHistory != null) {
          try {
            const h = JSON.parse(b.extra.chatHistory);
            if (!h || Array.isArray(h) || typeof h !== 'object' || Object.values(h).some(x => !Array.isArray(x))) throw Error();
          } catch {
            throw new Error('聊天记录格式无效。');
          }
        }
        if (b.extra?.aiMemory != null) {
          const mem = b.extra.aiMemory;
          if (typeof mem !== 'object' || Array.isArray(mem) || (mem.profile != null && (typeof mem.profile !== 'object' || Array.isArray(mem.profile))) || (mem.items != null && !Array.isArray(mem.items))) {
            throw new Error('AI 记忆库数据格式无效。');
          }
        }
        const refs = backupRefs(b.state);
        const files = new Map();
        for (const f of b.files) {
          if (!f || typeof f.id !== 'string' || typeof f.data !== 'string' || files.has(f.id)) throw new Error('附件数据无效。');
          files.set(f.id, f);
        }
        if (refs.some(a => !files.has(a.id))) throw new Error('备份缺少关联附件。');
        return { refs, files };
      }

      async function verifyChecksum(b) {
        if (!b.checksum) return true;
        const actual = await checksumBackup(b);
        return actual === b.checksum;
      }

      async function restore(original) {
        busy(true);
        let created = [];
        try {
          const curState = getState();
          const b = JSON.parse(JSON.stringify(original));
          const { refs, files } = validate(b);
          if (!(await verifyChecksum(b))) {
            throw new Error('备份校验失败：文件内容与校验值不符，可能已损坏或被修改，已拒绝恢复。');
          }
          if (!confirm(`恢复会替换当前项目和文献。备份包含 ${b.state.projects.length} 个项目、${b.state.library.length} 条文献、${files.size} 个附件。继续恢复？`)) {
            status.textContent = '已取消恢复。';
            return;
          }
          if (curState.projects.length || curState.library.length || curState.trash.length ||
              localStorage.getItem(chatHistoryKey) || localStorage.getItem('zhixu-node-workflows-v1')) {
            status.textContent = '正在创建恢复前副本…';
            await BackupStore.put(await buildWorkspaceBackup(true, 'before-restore'));
            window.workbenchOperations.record('恢复前备份', '成功');
          }
          status.textContent = '正在恢复附件…';
          const map = new Map();
          for (const [oldId, f] of files) {
            const raw = atob(f.data);
            const bytes = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
            const id = uid() + '-' + uid();
            await FileStore.put(id, new File([bytes], f.name || '附件', { type: f.type || '' }));
            created.push(id);
            map.set(oldId, id);
          }
          refs.forEach(a => { a.id = map.get(a.id); });
          remapCitationAttachments(b.state, map);
          delete b.state._libraryDeletes;
          await storageEngine.replaceAllWorkspace(b.state, b.extra || {});
          created = [];
          const memoryOK = !b.extra?.aiMemory || await restoreAiMemoryMeta(b.extra.aiMemory);
          if (!memoryOK) alert('工作区已恢复，AI 记忆未同步，请检查本地服务。');
          clearPendingSnapshots();
          clearSaveFailed();
          window.WorkbenchPaperReview.reset();
          window.workbenchOperations.record('恢复工作台', '成功', `已恢复 ${b.state.projects.length} 份文稿、${files.size} 个附件`);
          status.textContent = '恢复成功，正在重新加载…';
          location.reload();
        } catch (e) {
          for (const id of created) {
            try { await FileStore.del(id); } catch (_) {}
          }
          window.workbenchOperations.record('恢复工作台', '失败', '请在备份与恢复页面查看失败原因');
          status.textContent = '恢复失败：' + e.message + ' 请检查工作台数据。';
        } finally {
          busy(false);
        }
      }

      function showSelected() {
        const b = backups.find(x => x.id === selected);
        const el = $('backup-detail');
        if (!b) { el.innerHTML = ''; return; }
        el.innerHTML = `<div class="backup-detail"><h4>备份内容</h4>${details(b)}<div class="backup-actions"><button class="button" id="backup-export">导出备份文件</button><button class="button" id="backup-delete">删除此备份</button><button class="button primary" id="backup-restore">恢复此备份</button></div></div>`;
        $('backup-export').onclick = () => {
          window.workbenchOperations.download(b, '论文工作台备份-' + b.createdAt.slice(0, 10) + '.json');
          window.workbenchOperations.record('导出备份', '已发起', '浏览器已收到下载请求');
          status.textContent = '已生成备份文件，请确认下载完成。';
        };
        $('backup-delete').onclick = async () => {
          if (!confirm('确定删除这份本机备份？当前工作台内容不会删除。')) return;
          try {
            await BackupStore.remove(b.id);
            selected = null;
            showSelected();
            await renderList();
            status.textContent = '已删除本机备份。';
          } catch (e) {
            status.textContent = '删除失败：' + e.message;
          }
        };
        $('backup-restore').onclick = () => restore(b);
      }

      async function renderList() {
        backups = (await BackupStore.list()).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        $('backup-list').innerHTML = backups.length
          ? backups.map(b => `<button type="button" class="backup-item" data-backup-id="${escape(b.id)}" aria-pressed="${selected === b.id}"><span><strong>${escape(formatTime(b.createdAt))}</strong><small>${b.state.projects.length} 个项目 · ${b.state.library.length} 条文献 · ${b.files.length} 个附件</small></span><span>查看 ›</span></button>`).join('')
          : '<p class="backup-empty">还没有本机备份。创建备份后，可在这里查看与恢复。</p>';
        root.querySelectorAll('[data-backup-id]').forEach(button => {
          button.onclick = () => {
            selected = button.dataset.backupId;
            showSelected();
            renderList().catch(e => { status.textContent = e.message; });
          };
        });
      }

      $('backup-create').onclick = async () => {
        busy(true);
        status.textContent = '正在保存工作台与附件…';
        try {
          const b = await buildWorkspaceBackup($('backup-include-chat').checked);
          await BackupStore.put(b);
          const mirrored = await mirrorBackup(b);
          window.workbenchOperations.record('创建备份', '成功', `已保存 ${b.state.projects.length} 份文稿、${b.files.length} 个附件`);
          selected = b.id;
          await renderList();
          showSelected();
          status.textContent = mirrored ? '本机备份已创建，磁盘副本已保存。' : '本机备份已创建。磁盘副本未确认，请导出备份文件。';
        } catch (e) {
          window.workbenchOperations.record('创建备份', '失败', '无法创建本机备份');
          status.textContent = '备份失败：' + e.message;
        } finally {
          busy(false);
        }
      };

      $('backup-input').onchange = async e => {
        const el = $('backup-file-detail');
        const file = e.target.files[0];
        el.innerHTML = '';
        if (!file) return;
        try {
          const b = JSON.parse(await file.text());
          validate(b);
          if (!(await verifyChecksum(b))) throw new Error('备份校验失败：内容已损坏或被修改，拒绝载入。');
          el.innerHTML = `<div class="backup-detail"><h4>文件内容</h4>${details(b)}<div class="backup-actions"><button class="button primary" id="backup-file-restore">恢复此文件</button></div></div>`;
          $('backup-file-restore').onclick = () => restore(b);
          status.textContent = '已检查备份文件并通过完整性校验，请核对内容。';
        } catch (err) {
          status.textContent = '无法读取备份文件：' + err.message;
        }
      };

      renderList().catch(e => { status.textContent = '无法读取本机备份：' + e.message; });
    }

    return {
      backupRefs,
      remapCitationAttachments,
      encodeBackupBlob,
      checksumBackup,
      buildWorkspaceBackup,
      AutoBackup,
      openBackupDialog,
    };
  }

  window.ZhixuModules.createBackupSync = createBackupSync;
})();
