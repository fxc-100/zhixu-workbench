'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {test} = require('node:test');
const {launch} = require('puppeteer-core');

test('real IDB failure, recovery, rollback and local backup', {timeout:40000}, async t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'zhixu-local-'));
  const service=spawn(process.execPath,['server.cjs'], {cwd:__dirname,windowsHide:true,
    env:{PORT:'0',ZHIXU_DATA_DIR:dir,WORKBENCH_DISABLE_LOCAL_INTEGRATIONS:'1',AI_QUOTA_ENABLED:'0',
      SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir}});
  let browser;
  t.after(async()=>{
    await browser?.close();
    if(service.exitCode==null){ const exit=once(service,'exit');service.kill();await exit; }
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const origin=String((await once(service.stdout,'data'))[0]).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const url=origin+'/api/library/state';
  assert.equal((await fetch(url,{headers:{'x-zhixu-user':'other'}})).status,403);
  assert.equal((await fetch(url,{headers:{origin:'https://example.org'}})).status,403);
  assert.equal((await fetch(url)).status,200);
  const openBrowser=()=>launch({userDataDir:path.join(dir,'test-profile'),executablePath:require('./test-browser.cjs'),pipe:true,headless:true,args:['--no-sandbox']});
  browser=await openBrowser();
  const page=await browser.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.evaluateOnNewDocument(()=>{
    if(!localStorage.getItem('zhixu-workspace-v1'))localStorage.setItem('zhixu-workspace-v1',JSON.stringify({
      completed:true,current:'local',projects:[{id:'local',title:'隔离验证',html:'<p>原稿</p>',records:[]}],library:[]
    }));
  });
  await page.goto(origin);
  const check=await page.evaluate(async()=>{
    const engine=window.ZhixuStorageEngine, chat=window.workbenchChatStorage;
    const s=window.workbenchChatState();
    await engine.flushIdbWrites();
    s.projects.push({id:'second',title:'另一篇',html:'第二篇',records:[],assistantDraft:'旧草稿'});
    chat.saveDraft('local','新草稿');
    chat.selectConversation('local');
    await engine.flushIdbWrites();
    return [chat.readDraft('second'),chat.readDraft('local'),s.chatConversationId];
  });
  assert.deepEqual(check,['旧草稿','新草稿','local']);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#projects option[value=second]'));
  await page.select('#projects','second');
  await page.waitForFunction(()=>window.workbenchActiveProject().id==='second');
  await page.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());
  await page.select('#projects','local');
  await page.waitForFunction(()=>window.workbenchActiveProject().id==='local');
  assert.equal(await page.evaluate(()=>window.workbenchChatStorage.readDraft('local')),'新草稿');
  const refused=await page.evaluate(async()=>{
    const engine=window.ZhixuStorageEngine, db=window.ZhixuStore.WorkspaceStore;
    await engine.flushIdbWrites();
    const run=db.runBatch;
    db.runBatch=()=>Promise.reject(Error('simulated refusal'));
    const project=window.workbenchActiveProject();
    const summary=await window.workbenchChatStorage.saveSectionSummaries(project,{sample:'未提交'});
    const select=document.getElementById('projects');
    select.value='second';
    await select.onchange({target:select});
    await engine.flushIdbWrites().catch(()=>{});
    db.runBatch=run;
    document.getElementById('save-document').click();
    await engine.flushIdbWrites();
    return [summary,window.workbenchActiveProject().id,select.value];
  });
  assert.deepEqual(refused,[false,'local','local']);
  const result=await page.evaluate(async()=>{
    const engine=window.ZhixuStorageEngine, db=window.ZhixuStore.WorkspaceStore;
    await engine.flushIdbWrites();
    const run=db.runBatch;
    db.runBatch=()=>Promise.reject(Error('simulated I/O'));
    const editor=document.getElementById('editor');
    editor.textContent='新稿'+'文'.repeat(220001);
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    document.getElementById('save-document').click();
    let failed=false;
    try{await engine.flushIdbWrites()}catch{failed=true}
    const note=document.getElementById('save-status').textContent;
    db.runBatch=run;
    document.getElementById('save-document').click();
    await engine.flushIdbWrites();
    const saved=await db.get('projects','local');
    const old=localStorage.getItem('zhixu-workspace-v1');
    const orig=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k==='zhixu-workspace-v1'&&v!==old)throw new DOMException('quota','QuotaExceededError');
      return orig.call(this,k,v);
    };
    let aborted=false;
    try{await engine.replaceAllWorkspace({current:'local',projects:[{...saved,html:'replacement'}],library:[],trash:[]})}
    catch{aborted=true}
    finally{Storage.prototype.setItem=orig}
    const same=old===localStorage.getItem('zhixu-workspace-v1')&&(await db.get('projects','local')).html===saved.html;
    return {failed,note,aborted,same,html:saved.html.includes('新稿')};
  });
  assert.match(result.note,/保存失败/);
  assert.ok(result.failed && result.aborted && result.same && result.html,JSON.stringify(result));
  await page.reload();
  await page.waitForFunction(()=>document.getElementById('editor').textContent.startsWith('新稿'));
  await page.evaluate(()=>document.getElementById('library-backup').click());
  await page.click('#backup-create');
  await page.waitForFunction(()=>document.getElementById('backup-status').textContent.includes('磁盘副本已保存'));
  const folder=path.join(dir,'workspace-backups');
  const saved=fs.readdirSync(folder).filter(n=>n.endsWith('.json'));
  assert.ok(saved.length);
  assert.ok(JSON.parse(fs.readFileSync(path.join(folder,saved.at(-1)))).state.projects[0].html.includes('新稿'));
  if(process.env.ZHIXU_TEST_SCREENSHOT) await page.screenshot({path:process.env.ZHIXU_TEST_SCREENSHOT});
  await page.setViewport({width:390,height:844});
  assert.equal(await page.$eval('#dialog',el=>el.scrollWidth-el.clientWidth),0,'备份操作不应超出窄屏');
  assert.deepEqual(errors,[]);
  const file=fs.readFileSync(path.join(folder,saved.at(-1)));
  fs.writeFileSync(path.join(folder,'keep.json'),'{}');
  for(let i=0;i<6;i++){
    assert.equal((await fetch(origin+'/api/workspace/backup',{method:'POST',headers:{'X-Zhixu-Backup':'1'},body:file})).status,200);
  }
  assert.equal(fs.readdirSync(folder).filter(n=>n.startsWith('workspace-')).length,5);
  assert.ok(fs.existsSync(path.join(folder,'keep.json')));
  const fresh=await browser.createBrowserContext();
  const reader=await fresh.newPage();
  reader.setDefaultTimeout(7000);
  reader.on('dialog',dialog=>dialog.accept());
  await reader.goto(origin);
  await reader.evaluate(()=>document.getElementById('library-backup').click());
  const latest=fs.readdirSync(folder).filter(n=>n.startsWith('workspace-')).sort().at(-1);
  await (await reader.$('#backup-input')).uploadFile(path.join(folder,latest));
  await reader.waitForSelector('#backup-file-restore');
  await Promise.all([reader.waitForNavigation(),reader.click('#backup-file-restore')]);
  await reader.waitForFunction(()=>document.getElementById('editor').textContent.startsWith('新稿'));
  const legacy=JSON.parse(file);
  delete legacy.checksum;
  delete legacy.extra;
  legacy.state.projects[0].html='<p>旧版恢复验证</p>';
  const legacyPath=path.join(dir,'legacy.json');
  fs.writeFileSync(legacyPath,JSON.stringify(legacy));
  await reader.evaluate(()=>{
    localStorage.setItem('zhixu-node-workflows-v1','{"flows":[{"id":"existing"}]}');
    document.getElementById('library-backup').click();
  });
  await (await reader.$('#backup-input')).uploadFile(legacyPath);
  await reader.waitForSelector('#backup-file-restore');
  await Promise.all([reader.waitForNavigation(),reader.click('#backup-file-restore')]);
  await reader.waitForFunction(()=>document.getElementById('editor').textContent.includes('旧版恢复验证'));
  assert.match(await reader.evaluate(()=>localStorage.getItem('zhixu-node-workflows-v1')),/existing/);
  await fresh.close();

  await page.setOfflineMode(true);
  await page.evaluate(async()=>{
    await window.ZhixuStore.FileStore.put('offline',new File(['重传'],'offline.txt',{type:'text/plain'}));
  });
  await page.setOfflineMode(false);
  await page.reload();
  const assetUrl=origin+'/api/library/assets/offline';
  await page.waitForFunction(async()=>(await fetch('/api/library/assets/offline')).ok,{timeout:3500,polling:150});
  assert.equal(await (await fetch(assetUrl)).text(),'重传');
  await page.setOfflineMode(true);
  await page.evaluate(()=>window.ZhixuStore.FileStore.del('offline'));
  await page.setOfflineMode(false);
  await page.waitForFunction(async()=>(await fetch('/api/library/assets/offline')).status===404,{timeout:3500,polling:150});
  // Exhaust real localStorage capacity, then check that retry works after freeing space.
  assert.ok(await page.evaluate(async()=>{
    const engine=window.ZhixuStorageEngine, s=window.workbenchChatState(), key='zhixu-workspace-v1';
    const old=localStorage.getItem(key);
    let n=0;
    for(let size=65536;size>0;size>>=1){
      try{while(true)localStorage.setItem('fill'+n++,'x'.repeat(size))}
      catch(e){if(e.name!=='QuotaExceededError')throw e}
    }
    let rejected=false;
    try{await engine.persistWorkspace({...s,profile:{role:'x'.repeat(1000000)}})}
    catch{rejected=true}
    for(let i=0;i<n;i++)localStorage.removeItem('fill'+i);
    const intact=old===localStorage.getItem(key);
    await engine.persistWorkspace(s);
    return rejected&&intact;
  }));
  // Terminate the renderer between localStorage publication and IDB commit.
  const client=await page.createCDPSession();
  const crashed=once(page,'error');
  await page.exposeFunction('interruptCommit',()=>{client.send('Page.crash').catch(()=>{});});
  page.evaluate(async()=>{
    const engine=window.ZhixuStorageEngine;
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      set.call(this,k,v);
      if(k==='zhixu-workspace-v1'){
        window.interruptCommit();
        const end=Date.now()+5000;
        while(Date.now()<end){}
      }
    };
    await engine.replaceAllWorkspace({completed:true,current:'other',projects:[{id:'other',title:'中断',html:'未提交',records:[]}],library:[],trash:[]},
      {workflows:'{"flows":[{"id":"interrupted"}]}'});
  }).catch(()=>{});
  await crashed;
  await browser.close();
  browser=await openBrowser();
  const reopened=await browser.newPage();
  reopened.setDefaultTimeout(6000);
  await reopened.goto(origin,{waitUntil:'domcontentloaded'});
  await reopened.waitForFunction(()=>window.workbenchActiveProject?.()?.html?.includes('新稿'));
  const recovered=await reopened.evaluate(async()=>{
    await window.ZhixuStorageEngine.flushIdbWrites();
    const store=window.ZhixuStore.WorkspaceStore;
    return !await store.get('projects','other') && (await store.get('projects','local')).html.includes('新稿')
      && !localStorage.getItem('zhixu-node-workflows-v1')?.includes('interrupted');
  });
  assert.ok(recovered);
});
