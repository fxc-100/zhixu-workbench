'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {Readable} = require('node:stream');
const front = path.join(__dirname, '../论文写作工作台-HTML版');
const key = 'zhixu-workspace-v1';
function open(store, map = new Map(), refuse = () => false) {
  const window = {ZhixuStore:{WorkspaceStore:store}, crypto, addEventListener(){}};
  const localStorage = {
    getItem:k=>map.get(k)??null,
    setItem(k,v){if(refuse(k,v)) throw Error('quota'); map.set(k,v)},
    removeItem:k=>map.delete(k)
  };
  const context=vm.createContext({window,localStorage,crypto,TextEncoder,structuredClone,console});
  for (const f of ['storage-engine','backup-sync']) {
    vm.runInContext(fs.readFileSync(path.join(front,'modules',f+'.js'),'utf8'),context);
  }
  const engine=window.ZhixuModules.createStorageEngine({uid:()=>crypto.randomUUID()});
  const state=engine.loadInitialState();
  const backup=window.ZhixuModules.createBackupSync({uid:()=>crypto.randomUUID(),getState:()=>state,
    savedWorkspace:()=>state,storageEngine:engine,flushEditorSnapshots(){}});
  return {engine,state,backup,map,save(){engine.persistWorkspace(state);return engine.flushIdbWrites()}};
}
function seed(x,html='body'){
  Object.assign(x.state,{current:'p',projects:[{id:'p',title:'示例',html,records:[]}]});
}
test('failed transaction rejects flush and unchanged retry writes full body', async()=>{
  let attempts=0,body;
  const x=open({async runBatch(ops){if(!attempts++)throw Error('abort');body=ops.find(o=>o.store==='projects').value.html}});
  seed(x,'文'.repeat(220001));
  await assert.rejects(x.save());
  assert.equal(x.map.has(key),false);
  await x.save();
  assert.equal(body.length,220001);
});
test('stale tab cannot publish even before storage event',async()=>{
  const map=new Map(),store={async runBatch(){}};
  const a=open(store,map),b=open(store,map);
  seed(a,'A');seed(b,'B');await a.save();
  await assert.rejects(async()=>b.save());
  assert.equal(JSON.parse(map.get(key)).projects[0].html,'A');
});
test('equal length edit in large library survives reload',async()=>{
  let library;
  const x=open({async runBatch(ops){for(const op of ops)if(op.store==='library')library=structuredClone(op.value.items)},
    async readAll(){return {library}}});
  x.state.library=Array.from({length:151},(_,id)=>({id:String(id),title:'文',note:'甲'}));
  await x.save(); x.state.library[70].note='乙';await x.save();
  const fresh=x.engine.loadInitialState();await x.engine.hydrateAll(fresh);
  assert.equal(fresh.library[70].note,'乙');
});
test('missing cold body and missing snapshots prevent backup',async()=>{
  const x=open({async readAll(){return {projects:[]}}});
  seed(x); const p=x.state.projects[0];delete p.html;p._idbBody=true;
  await assert.rejects(x.backup.buildWorkspaceBackup(false));
  delete p._idbBody;p.html='ok';x.state.snapshots.p=[{coldId:'missing'}];
  await assert.rejects(x.backup.buildWorkspaceBackup(false));
});
test('canvas survives backup and restore',async()=>{
  const f='zhixu-node-workflows-v1',value='{"flows":[{"id":"a","nodes":[]}]}';
  const x=open(null,new Map([[f,value]]));seed(x);
  const b=await x.backup.buildWorkspaceBackup(false);
  x.map.delete(f);await x.engine.replaceAllWorkspace(b.state,b.extra);
  assert.equal(x.map.get(f),value);
});
test('restore quota failure leaves original database and manifest',async()=>{
  let body='old';
  const map=new Map([[key,JSON.stringify({projects:[]})]]);
  const old=map.get(key);
  const x=open({async readAll(){return {projects:[{id:'p',html:body}]}},
    async replaceAll(data,publish){publish?.();body=data.projects[0].html}},map,(k,v)=>k===key&&v!==old);
  seed(x);await assert.rejects(x.engine.replaceAllWorkspace(x.state));
  assert.equal(body,'old');assert.equal(map.get(key),old);
});
test('UTF-8 JSON split in a Chinese character is lossless',async()=>{
  const src=fs.readFileSync(path.join(__dirname,'server.cjs'),'utf8');
  const read=vm.runInNewContext('('+src.slice(src.indexOf('function readJson('),src.indexOf('function readBuffer('))+')',{Buffer});
  const bytes=Buffer.from('{"title":"论文标题"}'),pos=bytes.indexOf('文')+1;
  const parsed=await read(Readable.from([bytes.subarray(0,pos),bytes.subarray(pos)]));
  assert.equal(parsed.title,'论文标题');
});
test('SQLite sync rejects stale revision and does not infer deletes',t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'zhixu-test-'));
  process.env.ZHIXU_DATA_DIR=dir;
  const db=require('./library-store.cjs');
  t.after(()=>{db.close?.();fs.rmSync(dir,{recursive:true,force:true})});
  const user='local-default';
  const before=db.getUserState(user);
  const items=['a','b','c'].map(id=>({id,title:id}));
  const full=db.syncUserState(user,{items,baseRevision:before.revision});
  assert.equal(db.syncUserState(user,{items:[],baseRevision:full.revision}).items.length,3);
  assert.throws(()=>db.syncUserState(user,{items:[],deletedIds:['b'],baseRevision:before.revision}),{status:409});
  assert.equal(db.syncUserState(user,{items:[],deletedIds:['b'],baseRevision:full.revision}).items.length,2);
  db.saveAsset(user,{assetId:'linked',fileName:'sample.txt',mimeType:'text/plain',buffer:Buffer.from('测试附件')});
  const linked=db.syncUserState(user,{baseRevision:db.getUserState(user).revision,
    items:[{id:'a',title:'甲',attachments:[{id:'linked'}]}]});
  assert.throws(()=>db.deleteAssetForUser(user,'linked'),{status:409});
  assert.equal(db.getAssetForUser(user,'linked').buffer.toString(),'测试附件');
  db.syncUserState(user,{items:[],deletedIds:['a'],baseRevision:linked.revision});
  assert.equal(db.deleteAssetForUser(user,'linked').deleted,true);
});
