'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../论文写作工作台-HTML版/store.js'),'utf8');

function fixture(){
  const memory=new Map();
  let offline=false,revision=1;
  const items=[{id:'a',title:'甲'},{id:'b',title:'乙'}];
  async function fetch(url,options){
    if(offline)throw Error('offline');
    if(url.endsWith('sync')){
      const changes=JSON.parse(options.body);
      if(changes.baseRevision!==String(revision))return {status:409};
      for(const row of changes.items)Object.assign(items.find(r=>r.id===row.id),row);
      for(const id of changes.deletedIds)items.splice(items.findIndex(r=>r.id===id),1);
      revision++;
    }
    return Response.json({items,revision:String(revision),categories:[],ok:true});
  }
  const state={library:structuredClone(items),categories:[]};
  function reopen(){
    const window={};
    vm.runInNewContext(source,{window,location:{protocol:'http:'},fetch,structuredClone,AbortSignal});
    const {WorkspaceStore,LibraryBackend}=window.ZhixuStore;
    WorkspaceStore.get=async(_,key)=>structuredClone(memory.get(key));
    WorkspaceStore.put=async(_,row)=>memory.set(row.key,structuredClone(row));
    return ()=>LibraryBackend.synchronize(state,{active:()=>true,normalize:r=>r,matching:()=>false,persist:async()=>{}});
  }
  return {items,state,reopen,network:v=>offline=!v,remote:(i,title)=>{items[i].title=title;revision++}};
}
test('offline delete survives restart and merges an unrelated remote edit',async()=>{
  const f=fixture(),sync=f.reopen();
  await sync();
  f.network(false);
  f.state.library.shift();f.state._libraryDeletes=['a'];
  await assert.rejects(sync());
  f.remote(1,'乙修订');
  f.network(true);
  await f.reopen()();
  assert.deepEqual(f.items,[{id:'b',title:'乙修订'}]);
  assert.equal(f.state.library[0].title,'乙修订');
  assert.equal(f.state._libraryDeletes.length,0);
});
test('409 rebases distinct records but preserves both versions on collision',async()=>{
  const f=fixture(),sync=f.reopen();
  await sync();
  f.state.library[0].title='甲本机';
  f.remote(1,'乙远端');
  await sync();
  assert.deepEqual(f.items.map(x=>x.title),['甲本机','乙远端']);
  assert.equal(f.state.library[1].title,'乙远端');
  f.state.library[0].title='本机再改';
  f.remote(0,'远端再改');
  await assert.rejects(sync(),/版本冲突/);
  await assert.rejects(f.reopen()(),/版本冲突/);
  assert.equal(f.items[0].title,'远端再改');
  assert.equal(f.state.library[0].title,'本机再改');
});
test('remote delete does not resurrect, unconfirmed local absence never deletes',async()=>{
  const f=fixture(),sync=f.reopen();
  await sync();
  f.state.library.shift();
  await sync();
  assert.equal(f.items.length,2);
  f.items.pop();
  await f.reopen()();
  assert.deepEqual(Array.from(f.state.library,r=>r.id),['a']);
});
test('offline delete cannot erase a record edited by another client',async()=>{
  const f=fixture();
  await f.reopen()();
  f.state.library.shift();
  f.state._libraryDeletes=['a'];
  f.remote(0,'甲远端修订');
  await assert.rejects(f.reopen()(),/版本冲突/);
  assert.equal(f.items[0].title,'甲远端修订');
  assert.deepEqual(f.state._libraryDeletes,['a']);
});
