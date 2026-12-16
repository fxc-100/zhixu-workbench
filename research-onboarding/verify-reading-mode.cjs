const puppeteer=require('puppeteer-core'),assert=require('assert'),fs=require('fs'),http=require('http'),os=require('os'),path=require('path');
const root=path.resolve(__dirname,'../论文写作工作台-HTML版');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.pdf':'application/pdf','.woff2':'font/woff2'};
function startStaticServer(){
  const srv=http.createServer((req,res)=>{
    const route=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const file=path.resolve(root,route==='/'?'index.html':'.'+route);
    if(!file.startsWith(root+path.sep)&&file!==root)return res.writeHead(404).end();
    fs.readFile(file,(err,data)=>{
      if(err)return res.writeHead(404).end();
      res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
      res.end(data);
    });
  });
  return new Promise(resolve=>srv.listen(0,'127.0.0.1',()=>resolve({srv,url:`http://127.0.0.1:${srv.address().port}/`})));
}
(async()=>{
const hosted=process.env.WORKBENCH_TEST_URL?{srv:null,url:process.env.WORKBENCH_TEST_URL}:await startStaticServer();
const browser=await puppeteer.launch({executablePath:require('./test-browser.cjs'),headless:'new',args:['--no-sandbox']});const pdf=path.join(os.tmpdir(),'workbench-reading-test.pdf');
try{const p=await browser.newPage();await p.setViewport({width:1440,height:900});await p.setContent('<h1>Reading Test</h1><p>Original text</p>');await p.pdf({path:pdf});await p.goto(hosted.url,{waitUntil:'networkidle0'});
await p.evaluate(()=>localStorage.setItem('zhixu-workspace-v1',JSON.stringify({completed:true,profile:{role:'本科生',stage:''},current:'p',projects:[{id:'p',title:'测试论文',html:'<p>保留的正文</p>',records:[]}],library:[],trash:[]})));
await p.reload({waitUntil:'networkidle0'});const chips=await p.$$eval('.context-chips .chip',xs=>xs.map(x=>x.textContent.trim()));assert.deepEqual(chips,['网络','图书馆','▤ 文档']);
await p.click('#nav-search');assert.equal(await p.$eval('#find-title',e=>e.textContent),'文献检索');await p.click('#find-back');
await p.click('#nav-documents');await p.click('#documents-add-material');await p.type('#personal-record-form [name=title]','测试原文');await (await p.$('#personal-files')).uploadFile(pdf);await p.$eval('#personal-record-form',e=>e.requestSubmit());await p.waitForFunction(()=>!document.querySelector('#dialog').open);
await p.evaluate(()=>{const s=window.workbenchChatState();const rec=s.library.find(r=>r.title==='测试原文');s.readingEvidence ||= [];s.readingEvidence.push({id:'ev-1',key:'k-1',title:rec.title,kind:'evidence',attachments:[{id:rec.attachments[0].id}],entry:{type:'quote',page:1,quote:'Original text'}});});
await p.click('#studio-tab-lib');await p.waitForSelector('[data-stage-layout="list"]',{visible:true});await p.click('[data-stage-layout="list"]');await p.waitForSelector('[data-stage-insert]');await p.$eval('[data-stage-insert]',e=>e.click());await p.waitForSelector('[data-citation-note="0"]',{visible:true});await p.click('[data-citation-note="0"]');await p.click('#citation-note-confirm');await p.waitForSelector('#editor [data-cite]',{visible:true});await p.$eval('#editor [data-cite]',e=>e.click());await p.$eval('.manuscript-citation-review',e=>e.click());await p.click('#cite-read');await p.waitForFunction(()=>!document.querySelector('#reading-mode').hidden);assert(await p.$eval('#reading-frame',e=>e.src.startsWith('blob:')));assert.equal(await p.$eval('#reading-title',e=>e.textContent),'测试原文');assert(await p.$eval('#manuscript-content',e=>e.hidden));
await new Promise(r=>setTimeout(r,2000));await p.screenshot({path:path.join(__dirname,'reading-mode-check.png')});await p.click('#reading-back');assert((await p.$eval('#editor',e=>e.innerText)).includes('保留的正文'));assert(await p.$('#editor [data-cite]'));await p.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());await p.reload({waitUntil:'networkidle0'});assert((await p.$eval('#editor',e=>e.innerText)).includes('保留的正文'));
await p.$eval('#editor [data-cite]',e=>e.click());await p.$eval('.manuscript-citation-review',e=>e.click());await p.click('#cite-read');await p.waitForFunction(()=>!document.querySelector('#reading-mode').hidden);await p.setViewport({width:390,height:844});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert(await p.$eval('#reading-back',e=>e.getBoundingClientRect().right<=innerWidth));await p.setViewport({width:1440,height:900});await p.select('#projects','p');await p.waitForFunction(()=>window.workbenchActiveProject()?.id==='p' && document.getElementById('reading-mode').hidden);assert(await p.$eval('#reading-mode',e=>e.hidden));
console.log('PASS 三个入口、检索命名、PDF 附件阅读、返回写作、刷新保存和切换关闭阅读模式');
}finally{await browser.close();hosted.srv?.close();try{fs.unlinkSync(pdf)}catch{}}})().catch(e=>{console.error(e);process.exitCode=1});
