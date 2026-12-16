const puppeteer=require('puppeteer-core'),assert=require('assert');
(async()=>{const b=await puppeteer.launch({executablePath:require('./test-browser.cjs'),headless:'new',args:['--no-sandbox']});try{
 const p=await b.newPage();await p.setViewport({width:1440,height:900});await p.goto(process.env.WORKBENCH_TEST_URL||'http://127.0.0.1:8765/',{waitUntil:'networkidle0'});
 await p.evaluate(()=>localStorage.setItem('zhixu-workspace-v1',JSON.stringify({completed:true,profile:{role:'本科生',stage:''},current:'p',projects:[{id:'p',title:'测试',html:'<p>正文</p>',records:[]}],library:[],trash:[]})));await p.reload({waitUntil:'networkidle0'});
 await p.type('#assistant-draft','保存的聊天草稿');
 for(const target of ['#panel-documents','#panel-library','[data-chip=document]','[data-chip=library]']){
   await p.click(target);assert(await p.$eval('#panel-back-chat',e=>!e.hidden));await p.click('#panel-back-chat');
   assert(await p.$eval('#assistant-panel',e=>!e.hidden));assert(await p.$eval('#documents-panel',e=>e.hidden));assert(await p.$eval('#sources-panel',e=>e.hidden));assert.equal(await p.$eval('#assistant-draft',e=>e.value),'保存的聊天草稿');
 }
 assert.equal(await p.$$eval('[data-chip=search]',x=>x.length),0);assert.equal(await p.$eval('.context-chips .chip',e=>e.tagName),'SPAN');
 await p.click('#panel-library');await p.click('#panel-documents');await p.click('#panel-back-chat');assert(await p.$eval('#assistant-panel',e=>!e.hidden));
 console.log('PASS 文档与图书馆返回聊天、草稿保留、网络不交互');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
