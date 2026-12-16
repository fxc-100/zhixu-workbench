'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const {launch} = require('puppeteer-core');
const sha = s=>crypto.createHash('sha256').update(s).digest('hex');

test('isolated local accounts, documents, sessions, assets and backups',{timeout:45000},async t=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'zhixu-team-'));
  const children=[];
  let browser;
  async function stop(c){
    if(c.exitCode==null && c.signalCode==null){const exit=once(c,'exit');c.kill();await exit}
  }
  t.after(async()=>{
    await browser?.close();
    await Promise.all(children.map(stop));
    fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
  });
  async function start(id=crypto.randomBytes(16).toString('hex'),token=crypto.randomBytes(32).toString('hex'),port=0){
    const child=spawn(process.execPath,['server.cjs'],{cwd:__dirname,windowsHide:true,env:{
      SystemRoot:process.env.SystemRoot,TEMP:root,TMP:root,PORT:String(port),
      ZHIXU_TEAM_ROOT:root,ZHIXU_SEAT_ID:id,ZHIXU_SEAT_HASH:sha(token)}});
    children.push(child);
    child.stderr.on('data',d=>process.stderr.write(d));
    const origin=String((await once(child.stdout,'data'))[0]).match(/http:\/\/[^\s]+/)[0];
    return {origin,id,token,child};
  }
  const a=await start(), b=await start();
  browser=await launch({executablePath:require('./test-browser.cjs'),pipe:true,headless:true,args:['--no-sandbox','--no-proxy-server']});
  const p=await browser.newPage(), q=await browser.newPage();
  for(const [page,seat] of [[p,a],[q,b]]){
    page.setDefaultTimeout(7000);
    const response=await page.goto(seat.origin);
    assert.equal(response.status(),200,(await response.text()).slice(0,160));
    await page.waitForSelector('[name=token]');
    if(page===p && process.env.ZHIXU_LOGIN_SCREENSHOT){
      await page.screenshot({path:process.env.ZHIXU_LOGIN_SCREENSHOT});
      await page.setViewport({width:390,height:690});
      await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}]);
      await page.screenshot({path:process.env.ZHIXU_LOGIN_SCREENSHOT.replace('.png','-dark.png')});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  }
  const request=(page,url,init)=>page.evaluate(async(url,init)=>{
    const r=await fetch(url,init);return {status:r.status,body:await r.text()};
  },url,init);
  const login=(page,token)=>request(page,'/session',{method:'POST',body:'token='+token});
  const state='/api/library/state';
  assert.equal((await request(p,state)).status,401);
  assert.equal((await login(q,a.token)).status,401);
  for (const [page,seat,name] of [[p,a,'甲'],[q,b,'乙']]){
    await page.bringToFront();
    await page.type('[name=token]',seat.token);
    assert.equal(await page.$eval('[name=token]',el=>el.value.length),64);
    await Promise.all([page.waitForNavigation(),page.click('button')]);
    await page.waitForFunction(()=>!!window.ZhixuStorageEngine);
    assert.equal(await page.evaluate(()=>document.cookie.includes('zhixu_session')),false);
    assert.equal((await request(page,'/api/ai/memory')).status,403);
    assert.equal((await request(page,state,{headers:{'x-zhixu-user':'another'}})).status,403);
    const remote=JSON.parse((await request(page,state)).body);
    assert.equal(remote.items.length,0);
    assert.equal((await request(page,'/api/library/sync',{method:'POST',body:JSON.stringify({
      baseRevision:remote.revision,items:[{id:'same',title:name}]
    })})).status,200);
    assert.equal((await request(page,'/api/library/assets',{method:'POST',body:name,headers:{'X-Asset-Id':'same','X-File-Name':'sample.txt','Content-Type':'text/plain'}})).status,200);
    const snapshot=await page.evaluate(async name=>{
      const s=window.workbenchChatState();
      if(s.projects.length)throw Error('另一账号的文稿可见');
      Object.assign(s,{completed:true,current:'p',projects:[{id:'p',title:'测试',html:name,records:[]}]});
      await window.ZhixuStorageEngine.persistWorkspace(s);
      return {state:s,files:[],extra:null};
    },name);
    const body=JSON.stringify({...snapshot,checksum:sha(JSON.stringify(snapshot)),format:'zhixu-workspace-backup',version:1});
    assert.equal((await request(page,'/api/workspace/backup',{method:'POST',body,headers:{'X-Zhixu-Backup':'1'}})).status,200);
    const dir=path.join(root,seat.id,'workspace-backups');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]))).state.projects[0].html,name);
  }
  for (const [page,name] of [[p,'甲'],[q,'乙']]){
    await page.reload();
    assert.equal(await page.evaluate(()=>window.workbenchChatState().projects[0].html),name);
    assert.equal((await request(page,'/api/library/assets/same')).body,name);
    assert.equal(JSON.parse((await request(page,state)).body).items[0].title,name);
  }
  await stop(a.child);
  await start(a.id,a.token,new URL(a.origin).port);
  assert.equal((await request(p,state)).status,401);
  assert.equal((await login(p,a.token)).status,200);
  assert.equal((await request(p,'/api/library/assets/same')).body,'甲');
  assert.equal((await request(p,'/logout',{method:'POST'})).status,204);
  assert.equal((await request(p,state)).status,401);
  for(let i=0;i<7;i++)assert.equal((await login(p,b.token)).status,401);
  assert.equal((await login(p,b.token)).status,429);
});
