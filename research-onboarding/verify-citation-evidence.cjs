'use strict';
const {launch}=require('puppeteer-core');
const assert=require('node:assert/strict');

(async()=>{
  const b=await launch({executablePath:require('./test-browser.cjs'),headless:true,args:['--no-sandbox']});
  try{
    const p=await b.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.evaluateOnNewDocument(()=>{
      const key='zhixu-workspace-v1';
      if(localStorage.getItem(key))return;
      const records=[{id:'a',title:'测试文献',author:'作者',type:'J',attachments:[{id:'text',name:'sample.txt',type:'text/plain'}]}];
      localStorage.setItem(key,JSON.stringify({completed:true,profile:{},current:'p',projects:[{
        id:'p',title:'隔离证据测试',html:'<p>测试论点<span data-cite="a" contenteditable="false">[1]</span></p>',records
      }],library:records,trash:[]}));
    });
    await p.goto(process.env.WORKBENCH_TEST_URL||'http://127.0.0.1:'+(process.env.WORKBENCH_GATE_PORT||8766)+'/');
    await p.evaluate(async()=>{
      await window.ZhixuStorageEngine.flushIdbWrites();
      await window.ZhixuStore.FileStore.put('text',new File(['说明\n来源中的原文摘录'],'sample.txt',{type:'text/plain'}));
    });
    const open=async()=>{
      await p.$eval('#editor [data-cite]',e=>e.click());
      await p.$eval('.manuscript-citation-review',e=>e.click());
    };
    await open();
    await p.click('[name=verify-level][value=checked]');
    await p.click('#verify-save');
    assert.match(await p.$eval('#cite-evidence-status',e=>e.textContent),/填写/);
    await p.type('#cite-claim','测试论点');
    await p.type('#cite-quote','来源中的原文摘录');
    await p.type('#cite-location','第 2 段');
    await p.evaluate(()=>{
      const db=window.ZhixuStore.WorkspaceStore,old=db.runBatch;
      db.runBatch=async()=>{throw Error('模拟失败')};
      window.restoreStorage=()=>{db.runBatch=old};
    });
    await p.click('#verify-save');
    await p.waitForFunction(()=>document.querySelector('#cite-evidence-status').textContent.includes('保存失败'));
    assert.notEqual(await p.$eval('#editor [data-cite]',e=>e.dataset.verify),'checked');
    assert.equal(await p.$eval('#cite-quote',e=>e.value),'来源中的原文摘录');
    await p.evaluate(()=>window.restoreStorage());
    await p.click('#verify-save');
    await p.waitForFunction(()=>!document.querySelector('#dialog').open);
    await p.reload();
    await p.waitForFunction(()=>window.ZhixuModules.isCheckedCitation(document.querySelector('#editor [data-cite]')));
    await open();
    assert.equal(await p.$eval('#cite-claim',e=>e.value),'测试论点');
    assert.equal(await p.$eval('#cite-quote',e=>e.value),'来源中的原文摘录');
    assert.equal(await p.$eval('#cite-location',e=>e.value),'TXT 第 2 段');
    assert.ok(await p.$eval('[name=verify-level][value=checked]',e=>e.checked));
    await p.$eval('#dialog-content [data-close]',e=>e.click());
    await p.$eval('#show-library',e=>e.click());
    await p.$eval('[data-edit="a"]',e=>e.click());
    await p.$eval('#edit-record-form [name=title]',e=>e.value='修改后文献');
    await p.$eval('#edit-record-form',e=>e.requestSubmit());
    await p.waitForFunction(()=>document.querySelector('#editor [data-cite]').dataset.verify==='exists');
    assert.equal(await p.$eval('#editor [data-cite]',e=>e.dataset.evidenceStale),'1');
    await open();
    assert.match(await p.$eval('#dialog-content',e=>e.textContent),/原记录需重新核对/);
    assert.equal(await p.$eval('#cite-quote',e=>e.value),'来源中的原文摘录');
    assert.deepEqual(errors,[]);
    console.log('PASS 每处引用证据必填校验、拒写回滚、保存恢复、题录变更后旧证据待复核');
  }finally{await b.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
