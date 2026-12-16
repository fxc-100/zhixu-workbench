const puppeteer=require('puppeteer-core');
const assert=require('assert');
const path=require('path');
const url='http://127.0.0.1:8765/';
(async()=>{
 const b=await puppeteer.launch({executablePath:require('./test-browser.cjs'),headless:'new',args:['--no-sandbox']});
 try{
  const p=await b.newPage();await p.setViewport({width:1440,height:900});
  const records=[{id:'a',title:'无来源',author:'作者',type:'Z',year:'2024',sourceType:'personal',availability:'fulltext',attachments:[{id:'f',name:'test.txt'}]},{id:'b',title:'无年份',author:'作者',type:'J',source:'期刊',availability:'citation'},{id:'c',title:'均缺失',author:'作者',type:'Z',availability:'citation'}];
  const state={completed:true,profile:{role:'本科生',stage:''},current:'p',projects:[{id:'p',title:'测试',style:'GB/T 7714',html:records.map(r=>`<span data-cite="${r.id}">[1]</span>`).join(''),records}],library:[records[0]]};
  await p.evaluateOnNewDocument(s=>{if(!localStorage.getItem('zhixu-workspace-v1'))localStorage.setItem('zhixu-workspace-v1',JSON.stringify(s))},state);
  await p.goto(url,{waitUntil:'networkidle0'});
  const refs=await p.$$eval('#references li',xs=>xs.map(x=>x.innerText));
  assert(refs[0].includes('无来源[Z]. 2024.')&&!refs[0].includes('.,'));assert(refs[1].includes('期刊.'));assert(!refs[2].includes('..'));
  const check=await p.evaluate(()=>({text:document.querySelector('#find-source-note').textContent,before:!!(document.querySelector('#find-source-note').compareDocumentPosition(document.querySelector('#find-query'))&Node.DOCUMENT_POSITION_FOLLOWING)}));
  assert(check.before && check.text.includes('示例'));
  await p.click('#panel-library');
  assert((await p.$eval('#record-list',x=>x.innerText)).includes('全文状态待确认'));
  await p.evaluate(()=>document.querySelector('#library-all-tab').click());
  await p.click('[data-lib-detail="a"]'); await p.click('#lib-detail-edit');await p.select('#edit-library-form [name=availability]','fulltext');
  await p.$eval('#edit-library-form',form=>form.requestSubmit());
  await p.waitForFunction(()=>!document.querySelector('#dialog').open);
  await p.reload({waitUntil:'networkidle0'});
  const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')));
  assert.equal(saved.library[0].availability,'fulltext');assert.equal(saved.library[0].availabilityConfirmed,true);assert.equal(saved.projects[0].records[0].availability,'fulltext');
  console.log('PASS 缺字段引用、旧附件待确认、人工确认并刷新、离线提示位置');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
