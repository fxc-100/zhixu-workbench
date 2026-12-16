/* 存储层：IndexedDB 附件库 + 冷热分级快照库 + 审阅大文稿库 + 工作区全量分表库 + 本机备份库。
 * 挂载 window.ZhixuStore；不依赖 state / DOM，失败时安全降级。
 */
(() => {
  'use strict';
  const createIndexedDb = (dbName, version, onUpgrade) => () => new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('当前浏览器不支持 IndexedDB'));
    const req = indexedDB.open(dbName, version);
    req.onupgradeneeded = () => onUpgrade(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error(`${dbName} 打开失败`));
  });

  const isHttp = () => typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:');

  const FileStore = (() => {
    const STORE = 'files';
    const open = createIndexedDb('zhixu-local-files', 1, db => {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    });
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
        t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
        t.onerror = () => { db.close(); reject(t.error || new Error('本地文件库写入失败')); };
        t.onabort = () => { db.close(); reject(t.error || new Error('本地文件库操作被中止')); };
      });
    };
    const uploadBackend = async (id, file, meta = {}) => {
      if (!isHttp() || !file) return null;
      try {
        const fileName = String(file.name || meta.fileName || 'original.pdf');
        const headers = {
          'Content-Type': file.type || 'application/octet-stream',
          'X-Asset-Id': String(id),
          'X-Work-Id': String(meta.workId || ''),
          'X-File-Name': encodeURIComponent(fileName),
          'X-File-Format': String(meta.fileFormat || ''),
          'X-Storage-Scope': meta.storageScope === 'shared_oa' ? 'shared_oa' : 'user_private',
        };
        if (meta.sourceUrl) headers['X-Source-Url'] = encodeURIComponent(String(meta.sourceUrl));
        if (meta.license) headers['X-License'] = String(meta.license);
        const resp = await fetch('/api/library/assets', { method: 'POST', headers, body: file, signal:AbortSignal.timeout(60000) });
        if (!resp.ok) return null;
        const data = await resp.json().catch(() => null);
        return data?.ok ? data.asset : null;
      } catch (_) {
        return null;
      }
    };
    const fetchBackend = async id => {
      if (!isHttp()) return null;
      try {
        const resp = await fetch('/api/library/assets/' + encodeURIComponent(String(id)), { cache: 'no-store' });
        if (!resp.ok) return null;
        const blob = await resp.blob();
        const disp = resp.headers.get('content-disposition') || '';
        const match = disp.match(/filename\*=UTF-8''([^;]+)/i);
        const name = match ? decodeURIComponent(match[1]) : String(id);
        const entry = {
          id,
          name,
          type: blob.type || resp.headers.get('content-type') || 'application/octet-stream',
          size: blob.size,
          addedAt: Date.now(),
          blob: new File([blob], name, { type: blob.type || 'application/octet-stream' }),
        };
        await tx('readwrite', s => s.put(entry, id)).catch(() => {});
        return entry;
      } catch (_) {
        return null;
      }
    };
    // Array keys cannot collide with the string IDs used by attachment blobs.
    const jobKey=id=>['pending',id];
    async function invalidateIndex(id){
      await WorkspaceStore.del('meta','fulltext:'+id);
      window.dispatchEvent(new CustomEvent('zhixu-file-changed',{detail:id}));
    }
    const locked=(id,fn)=>window.navigator?.locks
      ? window.navigator.locks.request('zhixu-file-'+id,fn):fn();
    async function deliver(id,job,entry){
      if(!job)return;
      let result;
      if(job.remove){
        const resp=await fetch('/api/library/assets/'+encodeURIComponent(id),{method:'DELETE',signal:AbortSignal.timeout(15000)});
        if(!resp.ok && resp.status!==404)return;
        result=true;
      }else{
        entry ||= await tx('readonly',s=>s.get(id));
        result=await uploadBackend(id,entry?.blob,job.meta);
      }
      if(result)await tx('readwrite',s=>s.delete(jobKey(id)));
      return result;
    }
    return {
      put: (id,file,meta={})=>locked(id,async()=>{
        const entry={id,name:file.name||meta.fileName||'附件',type:file.type||'',size:file.size,addedAt:Date.now(),blob:file};
        const job={kind:'sync',meta};
        try{
          await tx('readwrite',s=>{
            s.put(entry,id);
            if(isHttp())s.put(job,jobKey(id));
          });
        }catch(error){
          const asset=await uploadBackend(id,file,meta);
          if(!asset)throw error;
          return asset;
        }
        await invalidateIndex(id);
        return (isHttp() && await deliver(id,job,entry)) || entry;
      }),
      async replay(){
        if(!isHttp())return;
        const keys=await tx('readonly',s=>s.getAllKeys(IDBKeyRange.bound(['pending'],['pending',[]])));
        let failed=false;
        for(const [,id] of keys){
          await locked(id,async()=>{
            const job=await tx('readonly',s=>s.get(jobKey(id)));
            if(job && !await deliver(id,job).catch(()=>false))failed=true;
          });
        }
        if(failed)throw Error('附件尚未同步');
      },
      get: async id => {
        const local = await tx('readonly', s => s.get(id)).catch(() => null);
        if (local?.blob) return local;
        return fetchBackend(id);
      },
      async checkAvailability(ids, signal) {
        const localKeys = new Set(await tx('readonly', s => s.getAllKeys()).catch(() => []));
        const availability = new Map();
        const remote = ids.filter(id => {
          if (!localKeys.has(id) && isHttp()) return true;
          availability.set(id, localKeys.has(id));
          return false;
        });
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        async function checkRemote() {
          while (remote.length && !deadline.aborted) {
            const id = remote.pop();
            try {
              const response = await fetch('/api/library/assets/' + encodeURIComponent(id), { method: 'HEAD', cache: 'no-store', signal: deadline });
              availability.set(id, response.ok ? response.headers.has('X-Parse-Status') || null : response.status === 404 ? false : null);
            } catch { availability.set(id, null); }
          }
        }
        await Promise.all(Array.from({ length: Math.min(4, remote.length) }, checkRemote));
        return availability;
      },
      del:id=>locked(id,async()=>{
        const job={kind:'sync',remove:true};
        await tx('readwrite',s=>{
          s.delete(id);
          if(isHttp())s.put(job,jobKey(id));
        });
        await invalidateIndex(id);
        if(isHttp())await deliver(id,job).catch(()=>{}); // durable job retried after library sync
      }),
    };
  })();

  const SnapshotStore = (() => {
    const STORE = 'snapshots';
    const open = createIndexedDb('zhixu-local-snapshots', 1, db => {
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: 'id' });
        os.createIndex('byProject', 'projectId', { unique: false });
      }
    });
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        let req;
        try {
          req = fn(t.objectStore(STORE), t);
        } catch (err) {
          db.close();
          reject(err);
          return;
        }
        t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
        t.onerror = () => { db.close(); reject(t.error || new Error('快照库写入失败')); };
        t.onabort = () => { db.close(); reject(t.error || new Error('快照库操作被中止')); };
      });
    };
    return {
      put: entry => tx('readwrite', s => s.put(entry)),
      putMany: entries => tx('readwrite', s => {
        for (const item of entries) s.put(item);
      }),
      get: id => tx('readonly', s => s.get(id)),
      getByProject: projectId => tx('readonly', s => s.index('byProject').getAll(projectId)),
      del: id => tx('readwrite', s => s.delete(id)),
      deleteProject: async projectId => {
        const rows = await tx('readonly', s => s.index('byProject').getAllKeys(projectId));
        if (!rows?.length) return;
        return tx('readwrite', s => {
          for (const k of rows) s.delete(k);
        });
      },
    };
  })();

  const ReviewStore = (() => {
    const STORE = 'reviews';
    const open = createIndexedDb('zhixu-local-reviews', 1, db => {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'storeKey' });
    });
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
        t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
        t.onerror = () => { db.close(); reject(t.error || new Error('审阅库写入失败')); };
        t.onabort = () => { db.close(); reject(t.error || new Error('审阅库操作被中止')); };
      });
    };
    return {
      put: (storeKey, entry) => tx('readwrite', s => s.put({ storeKey, updatedAt: Date.now(), entry })),
      get: storeKey => tx('readonly', s => s.get(storeKey)).then(row => row?.entry || null),
      del: storeKey => tx('readwrite', s => s.delete(storeKey)),
    };
  })();

  const signatures = items => new Map(items.map(r=>[r.id,JSON.stringify(r)]));
  const baseKey='library-sync-base';
  let baseline, syncing=Promise.resolve();
  function conflict() {
    throw Error('文献库版本冲突，已保留两端内容。请先导出备份，核对冲突条目。');
  }
  async function exchange(payload) {
    const resp=await fetch(payload?'/api/library/sync':'/api/library/state',{
      cache:'no-store',signal:AbortSignal.timeout(15000),
      ...(payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{})
    });
    if(resp.status===409)return null;
    if(!resp.ok)throw Error('文献服务不可用');
    const data=await resp.json();
    if(!data.ok || !Array.isArray(data.items) || !data.revision)throw Error('文献响应无效');
    return data;
  }
  async function remember(data,local,categories) {
    const row={key:baseKey,revision:data.revision,remote:signatures(data.items),
      local,remoteCats:JSON.stringify(data.categories),categories:JSON.stringify(categories)};
    await WorkspaceStore.put('meta',row);
    baseline=row;
  }
  async function reconcile(state,ctx) {
    const prev=baseline || await WorkspaceStore.get('meta',baseKey);
    const remote=await exchange();
    if(!remote || !ctx.active())return false;
    const removed=new Set(state._libraryDeletes);
    const rows=new Map(state.library.map(r=>[r.id,r]));
    const incoming=signatures(remote.items);
    const local=new Map();
    let changed=false;
    let cats=state.categories;
    if(prev && JSON.stringify(remote.categories)!==prev.remoteCats){
      if(JSON.stringify(cats)!==prev.categories && JSON.stringify(cats)!==JSON.stringify(remote.categories))conflict();
      cats=remote.categories;
      changed=true;
    }else if(!prev && !rows.size && remote.categories?.length){
      cats=remote.categories;
      changed=true;
    }
    for(const item of remote.items){
      const id=item.id, row=rows.get(id);
      const remoteChanged=prev && prev.remote.get(id)!==incoming.get(id);
      if(removed.has(id) && !row){
        if(!prev || remoteChanged)conflict();
        continue;
      }
      if(row && prev?.local.has(id) && !remoteChanged){
        local.set(id,prev.local.get(id));
        continue;
      }
      const next=structuredClone(item);
      ctx.normalize(next,cats);
      if(row && remoteChanged && JSON.stringify(row)!==prev.local.get(id) &&
          JSON.stringify(row)!==JSON.stringify(next) && JSON.stringify(row)!==incoming.get(id))conflict();
      if(!row && ctx.matching([...rows.values()],next))continue;
      if(!row || remoteChanged){
        rows.set(id,next);
        changed=true;
      }
      local.set(id,JSON.stringify(rows.get(id)));
    }
    for(const [id,row] of rows){
      if(!incoming.has(id) && prev?.remote.has(id) && prev.local.has(id)){
        if(JSON.stringify(row)!==prev.local.get(id))conflict();
        rows.delete(id);
        changed=true;
      }
    }
    const currentCats=prev && prev.remoteCats===JSON.stringify(remote.categories)
      ? JSON.parse(prev.categories) : cats;
    if(changed){
      state.library=[...rows.values()];
      state.categories=cats;
      await ctx.persist();
    }
    if(!ctx.active())return false;
    await remember(remote,local,currentCats);
    return true;
  }
  const LibraryBackend = {
    synchronize(state,ctx,refresh=false){
      const run=async()=>{
        if(!isHttp() || !ctx.active())return;
        if((refresh || !baseline) && !await reconcile(state,ctx))return;
        for(let attempt=0;attempt<2;attempt++){
          if(!ctx.active())return;
          const snapshot=signatures(state.library);
          const items=state.library.filter(r=>baseline.local.get(r.id)!==snapshot.get(r.id));
          const pending=new Set(state._libraryDeletes);
          const deletedIds=[...pending].filter(id=>baseline.remote.has(id)&&!snapshot.has(id));
          const categories=structuredClone(state.categories);
          const changedCats=JSON.stringify(categories)!==baseline.categories;
          if(items.length||deletedIds.length||changedCats){
            const data=await exchange({baseRevision:baseline.revision,items,deletedIds,categories:changedCats?categories:undefined});
            if(!ctx.active())return;
            if(!data){
              if(attempt)conflict();
              if(!await reconcile(state,ctx))return;
              continue;
            }
            await remember(data,snapshot,categories);
          }
          if(pending.size && ctx.active()){
            state._libraryDeletes=(state._libraryDeletes||[]).filter(id=>!pending.has(id));
            await ctx.persist();
          }
          return;
        }
      };
      syncing=syncing.then(run,run);
      return syncing;
    },
    async fetchOriginal(record) {
      if (!isHttp() || !record) return null;
      try {
        const resp = await fetch('/api/library/fetch-original', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ record }),
        });
        const data = await resp.json().catch(() => null);
        return resp.ok && data?.ok ? data : null;
      } catch (_) {
        return null;
      }
    },
  };

  const BackupStore = (() => {
    const STORE = 'backups';
    const open = createIndexedDb('zhixu-workspace-backups', 1, db => {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    });
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
        t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
        t.onerror = () => { db.close(); reject(t.error || new Error('备份库操作失败')); };
        t.onabort = () => { db.close(); reject(t.error || new Error('备份库操作被中止')); };
      });
    };
    return {
      list: () => tx('readonly', s => s.getAll()),
      put: x => tx('readwrite', s => s.put(x)),
      remove: id => tx('readwrite', s => s.delete(id)),
    };
  })();

  const WorkspaceStore = (() => {
    const STORES = ['meta', 'projects', 'library', 'reading', 'trash', 'chat'];
    const KEY_PATHS = { meta: 'key', projects: 'id', library: 'key', reading: 'docKey', trash: 'id', chat: 'key' };
    const stats = { projectWrites: 0, libraryWrites: 0, readingWrites: 0, trashWrites: 0, metaWrites: 0, chatWrites: 0 };
    const open = createIndexedDb('zhixu-workspace-db', 1, db => {
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: KEY_PATHS[name] });
        }
      }
    });
    const bumpWriteStat = (storeName, count = 1) => {
      if (storeName === 'projects') stats.projectWrites += count;
      else if (storeName === 'library') stats.libraryWrites += count;
      else if (storeName === 'reading') stats.readingWrites += count;
      else if (storeName === 'trash') stats.trashWrites += count;
      else if (storeName === 'meta') stats.metaWrites += count;
      else if (storeName === 'chat') stats.chatWrites += count;
    };
    const tx = async (storeNames, mode, fn, publish) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(storeNames, mode);
        let req;
        try {
          req = fn(t);
          // Last request runs while the transaction is still abortable.
          if (publish) {
            const barrier = t.objectStore('meta').get('manifest');
            barrier.onsuccess = () => {
              try {
                const checkpoint = publish();
                if (checkpoint) t.objectStore('meta').put(checkpoint);
              }
              catch (err) { t.abort(); reject(err); }
            };
          }
        } catch (err) {
          t.abort();
          db.close();
          reject(err);
          return;
        }
        t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
        t.onerror = () => { db.close(); reject(t.error || new Error('工作区数据库操作失败')); };
        t.onabort = () => { db.close(); reject(t.error || new Error('工作区数据库操作被中止')); };
      });
    };
    return {
      stores: STORES,
      indexedFiles:async()=>{
        const prefix='fulltext:';
        const keys=await tx('meta','readonly',t=>t.objectStore('meta').getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff')));
        return new Set(keys.map(k=>k.slice(prefix.length)));
      },
      stats,
      resetStats() {
        stats.projectWrites = 0;
        stats.libraryWrites = 0;
        stats.readingWrites = 0;
        stats.trashWrites = 0;
        stats.metaWrites = 0;
        stats.chatWrites = 0;
      },
      get: (storeName, key) => tx(storeName, 'readonly', t => t.objectStore(storeName).get(key)),
      getAll: storeName => tx(storeName, 'readonly', t => t.objectStore(storeName).getAll()),
      put: (storeName, value) => tx(storeName, 'readwrite', t => {
        bumpWriteStat(storeName, 1);
        return t.objectStore(storeName).put(value);
      }),
      putMany: (storeName, list = []) => {
        if (!list.length) return Promise.resolve();
        return tx(storeName, 'readwrite', t => {
          const os = t.objectStore(storeName);
          for (const item of list) os.put(item);
          bumpWriteStat(storeName, list.length);
        });
      },
      del: (storeName, key) => tx(storeName, 'readwrite', t => t.objectStore(storeName).delete(key)),
      delMany: (storeName, keys = []) => {
        if (!keys.length) return Promise.resolve();
        return tx(storeName, 'readwrite', t => {
          const os = t.objectStore(storeName);
          for (const k of keys) os.delete(k);
        });
      },
      clear: storeName => tx(storeName, 'readwrite', t => t.objectStore(storeName).clear()),
      runBatch: async (ops, publish) => {
        const touched = [...new Set(['meta', ...ops.map(op => op.store).filter(Boolean)])];
        if (!touched.length) return;
        await tx(touched, 'readwrite', t => {
          for (const op of ops) {
            const os = t.objectStore(op.store);
            if (op.type === 'put') {
              os.put(op.value);
              bumpWriteStat(op.store, 1);
            } else if (op.type === 'del') {
              os.delete(op.key);
            } else if (op.type === 'clear') {
              os.clear();
            }
          }
        }, publish);
      },
      replaceAll: async ({ meta, projects = [], library, reading = [], trash = [], chat } = {}, publish) => {
        await tx(STORES, 'readwrite', t => {
          for (const name of STORES) t.objectStore(name).clear();
          if (meta) {
            t.objectStore('meta').put({ key: 'manifest', ...meta });
            bumpWriteStat('meta', 1);
          }
          if (projects.length) {
            const os = t.objectStore('projects');
            for (const p of projects) if (p?.id) os.put(p);
            bumpWriteStat('projects', projects.length);
          }
          if (Array.isArray(library)) {
            t.objectStore('library').put({ key: 'all', items: library, updatedAt: Date.now() });
            bumpWriteStat('library', 1);
          }
          if (reading.length) {
            const os = t.objectStore('reading');
            for (const r of reading) if (r?.docKey) os.put(r);
            bumpWriteStat('reading', reading.length);
          }
          if (trash.length) {
            const os = t.objectStore('trash');
            for (const item of trash) {
              const id = item?.project?.id || item?.id;
              if (id) os.put({ id, deletedAt: item.deletedAt || Date.now(), project: item.project });
            }
            bumpWriteStat('trash', trash.length);
          }
          if (chat !== undefined) {
            t.objectStore('chat').put({ key: 'history', value: chat, updatedAt: Date.now() });
            bumpWriteStat('chat', 1);
          }
        }, publish);
      },
      readAll: async () => {
        const db = await open();
        return new Promise((resolve, reject) => {
          const t = db.transaction(STORES, 'readonly');
          const rMeta = t.objectStore('meta').get('manifest');
          const rProj = t.objectStore('projects').getAll();
          const rLib = t.objectStore('library').get('all');
          const rRead = t.objectStore('reading').getAll();
          const rTrash = t.objectStore('trash').getAll();
          const rChat = t.objectStore('chat').get('history');
          t.oncomplete = () => {
            db.close();
            resolve({
              meta: rMeta.result || null,
              projects: rProj.result || [],
              library: rLib.result?.items || null,
              reading: rRead.result || [],
              trash: rTrash.result || [],
              chat: rChat.result ? rChat.result.value : undefined,
            });
          };
          t.onerror = () => { db.close(); reject(t.error || new Error('读取工作区失败')); };
          t.onabort = () => { db.close(); reject(t.error || new Error('读取工作区被中止')); };
        });
      },
    };
  })();

  window.ZhixuStore = { FileStore, SnapshotStore, ReviewStore, LibraryBackend, BackupStore, WorkspaceStore };
})();
