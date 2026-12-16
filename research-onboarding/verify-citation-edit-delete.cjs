const {launch}=require('puppeteer-core'),assert=require('assert');
(async()=>{
  const b=await launch({executablePath:require('./test-browser.cjs'),headless:true,args:['--no-sandbox']});
  try{
    const p=await b.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('dialog',d=>d.accept());
    await p.evaluateOnNewDocument(()=>{
      const key='zhixu-workspace-v1';
      if(window.top!==window||localStorage.getItem(key))return;
      localStorage.setItem(key,JSON.stringify({
        completed:true,profile:{},current:'p',library:[],trash:[],
        projects:[{
          id:'p',title:'隔离测试',
          html:'<p>正文<span data-cite="a" data-verify="checked" contenteditable="false">[1]</span></p>',
          records:[{id:'a',title:'原题',author:'作者',type:'J'}]
        }]
      }));
    });
    await p.goto(process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766/',{waitUntil:'networkidle0'});
    await p.$eval('#show-library',e=>e.click());
    await p.$eval('[data-edit="a"]',e=>e.click());
    await p.$eval('#edit-record-form [name=title]',e=>{e.value='新题'});
    await p.$eval('#edit-record-form',e=>e.requestSubmit());
    assert.equal(await p.$eval('#editor [data-cite]',e=>e.dataset.verify),'exists');
    assert((await p.$eval('#references',e=>e.textContent)).includes('新题'));

    await p.reload({waitUntil:'networkidle0'});
    assert.equal(await p.$eval('#editor [data-cite]',e=>e.dataset.verify),'exists');
    await p.$eval('#show-library',e=>e.click());
    await p.$eval('[data-detail="a"]',e=>e.click());
    await p.$eval('#detail-delete',e=>e.click());
    assert((await p.$eval('#pending-reference-list',e=>e.textContent)).includes('题录缺失'));
    assert.equal(await p.$eval('#editor [data-cite]',e=>e.title),'引用题录缺失，请核对');
    await p.reload({waitUntil:'networkidle0'});
    assert((await p.$eval('#pending-reference-list',e=>e.textContent)).includes('题录缺失'));
    assert.deepEqual(errors,[]);
    console.log('PASS 修改题录降级核验、参考文献更新；删除后缺失提示及刷新恢复');
  }finally{await b.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
