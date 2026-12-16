'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {launch}=require('puppeteer-core');
const path=require('node:path');
const origin='http://127.0.0.1:'+ (process.env.WORKBENCH_GATE_PORT||8766);
async function fixture(t){
  const browser=await launch({executablePath:require('./test-browser.cjs'),headless:true,pipe:true,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.evaluateOnNewDocument(()=>{
    const key='zhixu-workspace-v1';
    if(localStorage.getItem(key))return;
    const records=[{id:'a',title:'只有题录',availability:'fulltext',availabilityConfirmed:true},
      {id:'b',title:'分页验证',attachments:[{id:'pdf',type:'application/pdf',name:'sample.pdf'}]}];
    localStorage.setItem(key,JSON.stringify({completed:true,current:'doc',library:records,
      projects:[{id:'doc',title:'验证文稿',records,html:'<p>测试内容<span data-cite="a">[1]</span>另一处<span data-cite="b">[2]</span></p>'}]}));
  });
  await page.goto(origin);
  await page.evaluate(async()=>{
    await window.ZhixuStorageEngine.flushIdbWrites();
    const file=await (await fetch('/reading-sample.pdf')).blob();
    await window.ZhixuStore.FileStore.put('pdf',new File([file],'sample.pdf',{type:'application/pdf'}));
  });
  t.after(()=>assert.deepEqual(errors,[]));
  return page;
}
const open=async(p,i)=>{
  await p.evaluate(i=>document.querySelectorAll('#pending-reference-list [data-reference-verify]')[i].click(),i);
  await p.waitForSelector('#verify-save',{visible:true});
};
const snap=async(p,name)=>{if(process.env.N04_SHOTS)await p.screenshot({path:path.resolve(__dirname,'../tmp/n04-'+name+'.png')})};
test('unsupported manual verification cannot pass',async t=>{
  const p=await fixture(t);
  await open(p,0);
  await p.evaluate(()=>{
    document.querySelector('#cite-claim').value='观点';
    document.querySelector('#cite-quote').value='任意填写';
    document.querySelector('#cite-location').value='PDF 第 2 页';
    document.querySelector('[name=verify-level][value=checked]').checked=true;
    document.querySelector('#verify-save').click();
  });
  assert.notEqual(await p.$eval('#editor [data-cite]',e=>e.dataset.verify),'checked');
  assert.match(await p.$eval('#cite-evidence-status',e=>e.textContent),/原文|附件|PDF/);
});
test('AI insertion is staged before the manuscript changes',async t=>{
  const p=await fixture(t);
  const original=await p.$eval('#editor',e=>e.innerHTML);
  const stage=()=>p.evaluate(()=>{
    const range=document.createRange();
    range.selectNodeContents(document.querySelector('#editor p'));range.collapse(false);
    window.result=window.workbenchChatReferences.insertReply([{text:'拟写的内容'},{record:{id:'added',title:'引用记录',attachments:[{id:'pdf'}]},
      evidence:{text:'摘录',location:'PDF 第 1 页',attachmentId:'pdf'}}],range);
  });
  await stage();
  assert.equal(await p.$eval('#editor',e=>e.innerHTML),original);
  await p.waitForSelector('#ai-write-confirm');
  await snap(p,'preview');
  await p.evaluate(()=>document.getElementById('editor').dataset.paper='dark');
  await p.setViewport({width:390,height:844});
  await snap(p,'preview-dark');
  assert.ok(await p.$eval('.ai-write-preview',d=>d.scrollWidth<=d.clientWidth));
  await p.click('#ai-write-cancel');
  assert.equal(await p.evaluate(()=>window.result),false);
  assert.equal(await p.$eval('#editor',e=>e.innerHTML),original);
  await stage();
  await p.click('#ai-write-confirm');
  assert.ok(await p.evaluate(()=>window.result));
  assert.equal(await p.evaluate(()=>window.workbenchActiveProject().records.length),3);
  await p.evaluate(()=>{
    const db=window.ZhixuStore.WorkspaceStore;window.oldRun=db.runBatch;db.runBatch=async()=>{throw Error('拒写')};
  });
  assert.equal(await p.evaluate(()=>window.workbenchUndoAI()),false);
  assert.equal(await p.evaluate(()=>window.workbenchActiveProject().records.length),3);
  assert.match(await p.$eval('#editor',e=>e.textContent),/拟写的内容/);
  await p.evaluate(()=>window.ZhixuStore.WorkspaceStore.runBatch=window.oldRun);
  await p.click('#ai-write-undo');
  await p.waitForFunction(()=>!document.getElementById('ai-write-undo')?.getClientRects().length);
  assert.equal(await p.$eval('#editor',e=>e.innerHTML),original);
  assert.equal(await p.evaluate(()=>window.workbenchActiveProject().records.length),2);
  await p.reload();
  assert.equal(await p.$eval('#editor',e=>e.innerHTML),original);
});
test('real PDF search, page jump, mismatch rejection, author check, reopen and replacement',async t=>{
  const p=await fixture(t);
  await p.setViewport({width:1360,height:920});
  await p.click('#studio-layout-switch [data-studio-mode="library"]');
  await p.waitForSelector('#library-fulltext',{visible:true});
  await p.click('#library-fulltext');
  const find=async query=>{
    await p.waitForSelector('.evidence-controls input');
    await p.$eval('.evidence-controls input',(e,q)=>{e.value=q;e.nextElementSibling.click()},query);
    await p.waitForFunction(()=>!document.querySelector('.evidence-controls button').disabled);
  };
  await find('2');
  assert.match(await p.$eval('.evidence-jump',e=>e.textContent),/PDF 第 2 页/);
  const quote=await p.$eval('.evidence-hits p',e=>e.textContent.slice(0,45));
  await find(quote.slice(0,18));
  assert.ok(await p.$$eval('.evidence-jump',els=>els.some(e=>e.textContent.includes('第 2 页'))));
  await find('2');
  await p.click('.evidence-jump');
  await p.waitForFunction(()=>window.ReadingWorkbench.getCurrentPage()===2);
  await p.waitForSelector('.rw-page-slot[data-page="2"] .textLayer span');
  await snap(p,'page');
  await p.click('#reading-back');
  await p.waitForSelector('#editor',{visible:true});
  await p.reload();
  await open(p,1);
  await p.waitForFunction(()=>document.querySelector('.evidence-head strong')?.textContent==='已提取全文');
  await find('2');
  await p.click('.evidence-hits section button:last-child');
  await p.type('#cite-claim','验证原文与论点的对应关系');
  await p.click('input[name=verify-level][value=checked]');
  await p.$eval('#cite-location',node=>node.value='PDF 第 88 页');
  await p.click('#verify-save');
  await p.waitForFunction(()=>document.querySelector('#cite-evidence-status').textContent.includes('未找到'));
  await p.$eval('#cite-location',node=>node.value='PDF 第 2 页');
  await p.$eval('#cite-quote',node=>node.value='任意不存在的摘录');
  await p.click('#verify-save');
  await p.waitForFunction(()=>document.querySelector('#cite-evidence-status').textContent.includes('未找到'));
  await p.$eval('#cite-quote',(node,text)=>node.value=text,quote);
  await p.$eval('.evidence-index',e=>e.scrollIntoView({block:'start'}));
  await snap(p,'evidence');
  await p.setViewport({width:390,height:844});
  await p.$eval('.evidence-index',e=>e.scrollIntoView({block:'start'}));
  await snap(p,'mobile');
  assert.ok(await p.$eval('#dialog',d=>d.scrollWidth<=d.clientWidth));
  await p.click('#verify-save');
  await p.waitForFunction(()=>!document.getElementById('dialog').open);
  await p.reload();
  await p.waitForFunction(()=>document.querySelectorAll('#pending-reference-list [data-reference-verify]').length===1);
  assert.equal(await p.$eval('#editor [data-cite=b]',node=>node.dataset.verify),'checked');
  await p.setViewport({width:1360,height:920});
  await p.click('#studio-layout-switch [data-studio-mode="library"]');
  await p.waitForFunction(()=>document.querySelector('[data-stage-card=b] [data-evidence-stage]')?.textContent==='已核对证据');
  assert.equal(await p.$eval('[data-stage-card=a] [data-evidence-stage]',el=>el.textContent),'已收录');
  await snap(p,'shelf');
  await p.evaluate(()=>document.getElementById('editor').dataset.paper='dark');
  await snap(p,'shelf-dark');
  await p.evaluate(()=>window.ZhixuStore.FileStore.put('pdf',new File(['invalid'],'sample.pdf',{type:'application/pdf'})));
  await p.waitForFunction(()=>document.querySelector('#editor [data-cite=b]').dataset.verify==='exists');
  assert.equal(await p.$$eval('#pending-reference-list [data-reference-verify]',nodes=>nodes.length),2);
});

test('writeback rejects stale targets, rolls back a failed save and protects later edits',async t=>{
  const p=await fixture(t);
  async function preview(){
    await p.evaluate(()=>{
      const r=document.createRange();
      r.selectNodeContents(document.querySelector('#editor p'));r.collapse(false);
      window.result=window.workbenchChatReferences.insertReply([{text:'不能误写'}],r);
    });
    await p.waitForSelector('#ai-write-confirm',{visible:true});
  }
  await preview();
  await p.evaluate(()=>document.querySelector('#editor p').append('已变化'));
  await p.click('#ai-write-confirm');
  assert.equal(await p.evaluate(()=>window.result),false);
  await preview();
  await p.evaluate(()=>{
    const db=window.ZhixuStore.WorkspaceStore; window.batch=db.runBatch;
    db.runBatch=async()=>{throw Error('拒写')};
  });
  await p.click('#ai-write-confirm');
  assert.equal(await p.evaluate(()=>window.result),false);
  assert.doesNotMatch(await p.$eval('#editor',e=>e.textContent),/不能误写/);
  await p.evaluate(()=>window.ZhixuStore.WorkspaceStore.runBatch=window.batch);
  await preview();
  await p.click('#ai-write-confirm');
  assert.ok(await p.evaluate(()=>window.result));
  assert.ok(await p.evaluate(()=>window.workbenchChatState().snapshots.doc[0].html.includes('已变化')));
  await p.evaluate(()=>{const el=document.querySelector('#editor');el.append('手工补写');el.dispatchEvent(new Event('input',{bubbles:true}))});
  assert.equal(await p.evaluate(()=>window.workbenchUndoAI()),false);
  assert.match(await p.$eval('#editor',e=>e.textContent),/不能误写.*手工补写/);
});

test('archived HTML, article XML and TXT are verified by paragraph, never by invented page',async t=>{
  const p=await fixture(t);
  const statuses=await p.evaluate(async()=>{
    const api=await import('/modules/fulltext-index.js');
    const statuses=[];
    for(const [ext,type,text] of [['html','text/html','<p>简介</p><p>分段证据</p><script>错误内容</script>'],
      ['xml','application/xml','<article><body><p>简介</p><p>分段证据</p></body></article>'],
      ['txt','text/plain','简介\n分段证据']]){
      const name='source.'+ext;
      await window.ZhixuStore.FileStore.put(ext,new File([text],name,{type}));
      const record={attachments:[{id:ext,name,type}]};
      const result=await api.verify(record,ext,'第 2 段','分段证据');
      statuses.push(result.location);
      for(const [location,quote] of [['第 2 页','分段证据'],['第 2 段','错误内容']]){
        if(await api.verify(record,ext,location,quote).then(()=>true,()=>false))throw Error('虚假证据通过核对');
      }
    }
    return statuses;
  });
  assert.deepEqual(statuses,['HTML 第 2 段','XML 第 2 段','TXT 第 2 段']);
});

test('repeated excerpts jump to the requested paragraph beyond the first 30 hits',async t=>{
  const p=await fixture(t);
  await p.evaluate(async()=>{
    const record=window.workbenchChatState().library.find(r=>r.id==='a');
    const file={id:'long',name:'long.txt',type:'text/plain'};
    record.attachments=[file];
    await window.ZhixuStore.FileStore.put(file.id,new File(['相同摘录\n'.repeat(35)],file.name,{type:file.type}));
  });
  await p.click('#studio-layout-switch [data-studio-mode="library"]');
  await p.waitForSelector('#library-fulltext',{visible:true});
  await p.click('#library-fulltext');
  await p.waitForSelector('.evidence-controls input');
  await p.type('.evidence-controls input','相同摘录');
  await p.keyboard.press('Enter');
  await p.waitForFunction(()=>!document.querySelector('.evidence-controls button').disabled);
  assert.equal(await p.$$eval('.evidence-jump',els=>els.length),30);
  await p.click('.evidence-more');
  await p.$eval('.evidence-hits section:last-of-type .evidence-jump',el=>el.click());
  await p.waitForSelector('#txt-original-text mark');
  assert.equal(await p.$eval('#txt-original-text mark',mark=>mark.previousSibling.textContent.trim().split('\n').length),34);
});

test('unreadable PDFs never produce indexed evidence',async t=>{
  const p=await fixture(t);
  const failures=await p.evaluate(async()=>{
    const api=await import('/modules/fulltext-index.js');
    const record=window.workbenchActiveProject().records.find(r=>r.id==='b');
    const attempt=()=>api.verify(record,'pdf','第 1 页','文字').then(()=>'通过',e=>e.message);
    const {WorkspaceStore,FileStore}=window.ZhixuStore;
    await FileStore.put('pdf',new File(['corrupt'],'sample.pdf',{type:'application/pdf'}));
    const broken=await attempt();
    window.ReadingWorkbench.readArticleText=async()=>[{number:1,lines:[]}];
    const blank=await attempt();
    return [broken,blank,!!await WorkspaceStore.get('meta','fulltext:pdf')];
  });
  assert.match(failures[0],/无法解析 PDF/);
  assert.match(failures[1],/没有可提取文字/);
  assert.equal(failures[2],false);
});
