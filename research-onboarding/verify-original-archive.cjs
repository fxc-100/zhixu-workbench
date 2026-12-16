const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

async function verify(){
  const browser=await puppeteer.launch({executablePath:require('./test-browser.cjs'),headless:true,args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    const pdf=fs.readFileSync(path.join(__dirname,'../论文写作工作台-HTML版/reading-sample.pdf'));
    const record={id:'wf_archive_test',docId:'Periodical_archive_test',sourceId:'archive_test',type:'J',title:'原文复用测试',author:'测试作者',year:'2025',hasFulltext:true,origin:'在线检索'};
    const errors=[];
    let searchRecord=record;
    let statusCalls=0, downloads=0, confirms=0, accept=false;
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    page.on('dialog',async d=>{if(d.message().includes('参考费用'))confirms++;if(accept)await d.accept();else await d.dismiss()});
    await page.setRequestInterception(true);
    page.on('request',req=>{
      const url=new URL(req.url());
      if(url.pathname==='/api/wf/fulltext/status'){statusCalls++;return req.respond({contentType:'application/json',body:JSON.stringify({ok:true,available:true,priceYuan:3})})}
      if(url.pathname==='/api/wf/fulltext'){
        downloads++;
        if(url.searchParams.get('docId')==='link-test')return req.respond({contentType:'application/json',body:JSON.stringify({url:'https://example.org/temporary-original'})});
        if(url.searchParams.get('docId')==='html-test')return req.respond({contentType:'text/html',body:'<article><p>Local archived text.</p><script>window.untrustedExecuted=true</script></article>'});
        return req.respond({contentType:'application/pdf',body:pdf});
      }
      if(url.pathname==='/api/wf/search')return req.respond({contentType:'application/json',body:JSON.stringify({ok:true,total:1,records:[searchRecord]})});
      return req.continue();
    });
    await page.goto('http://127.0.0.1:8766/');
    await page.evaluate(()=>localStorage.setItem('zhixu-workspace-v1',JSON.stringify({completed:true,profile:{},current:'',projects:[],library:[],trash:[]})));
    await page.reload({waitUntil:'networkidle0'});
    await page.type('#topic','归档测试');
    await page.click('#proceed');
    await page.click('#setup-search');
    const choice='#setup-online-list [data-material-index]', read='#setup-online-list [data-material-read]';
    await page.waitForSelector(read);
    await page.click(choice);
    await page.click(read);
    await page.waitForFunction(()=>!document.querySelector('#reading-mode')||document.querySelector('#reading-mode').hidden);
    await new Promise(resolve=>setTimeout(resolve,200));
    assert.equal(downloads,0);
    accept=true;
    await page.$eval(read,b=>{b.click();b.click()});
    await page.waitForSelector('#reading-mode:not([hidden])');
    await page.$eval('#reading-back',el=>el.click());
    await page.waitForSelector('#setup-screen:not([hidden])');
    assert(await page.$eval(choice,el=>el.checked));
    assert.match(await page.$eval(read,el=>el.textContent),/本地 PDF/);
    await page.click(read);
    await page.waitForSelector('#reading-mode:not([hidden])');
    await page.click('#reading-back');
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library[0]);
    assert.equal(saved.docId,record.docId);
    assert.equal(saved.attachments.length,1);
    assert.equal(saved.attachments[0].size,pdf.length);
    const bytes=await page.evaluate(async id=>Array.from(new Uint8Array(await (await window.workbenchChatReferences.getPdf({id})).arrayBuffer())),saved.attachments[0].id);
    assert(Buffer.from(bytes).equals(pdf));
    await page.reload({waitUntil:'networkidle0'});
    await page.evaluate(()=>document.querySelector('#nav-library').click());
    await page.evaluate(()=>document.querySelector('#open-global-library').click());
    await page.$eval('#library-originals-only',el=>el.click());
    await page.$eval('[data-lib-read]',el=>el.click());
    await page.waitForSelector('#reading-mode:not([hidden])');
    await page.click('#reading-back');
    const chat=await page.evaluate(async record=>{
      const result=await window.workbenchChatReferences.getFulltext(record);
      return {id:result.attachment.id,size:result.blob.size};
    },record);
    assert.equal(chat.id,saved.attachments[0].id);
    await page.evaluate(()=>document.querySelector('#nav-search').click());
    await page.type('#find-query','归档测试');
    await page.waitForSelector('[data-sample-fulltext]');
    await page.$eval('[data-sample-fulltext]',b=>b.click());
    await page.waitForFunction(()=>document.querySelector('#message')?.textContent.includes('原文已收录'));
    assert.equal(statusCalls,2);
    assert.equal(downloads,1);
    assert.equal(confirms,2);
    await page.evaluate(async record=>{
      const html={...record,id:'wf_html',docId:'html-test'};
      const archived=await window.workbenchChatReferences.getFulltext(html);
      const again=await window.workbenchChatReferences.getFulltext(html);
      if(archived.attachment.id!==again.attachment.id)throw Error('HTML 重复入库');
      await window.workbenchChatReferences.readArchivedHtml(again.attachment.id);
    },record);
    assert.equal(await page.$eval('#html-original-text',el=>el.textContent.trim()),'Local archived text.');
    assert.equal(await page.evaluate(()=>Boolean(window.untrustedExecuted)),false);
    assert.equal(downloads,2);
    await page.$eval('#dialog-content [data-close]',b=>b.click());
    async function findTestRecord(docId){
      searchRecord={...record,id:'wf_'+docId,docId,title:docId};
      await page.$eval('#nav-search',b=>b.click());
      await page.$eval('#find-query',(input,value)=>{input.value=value;input.dispatchEvent(new Event('input'))},docId);
      await page.waitForFunction(value=>document.querySelector('#find-results h3')?.textContent===value,{},docId);
    }
    await findTestRecord('export-test');
    await page.evaluate(()=>{window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
      if(k==='zhixu-workspace-v1')throw Error('模拟浏览器容量不足');
      return window.originalSetItem.call(this,k,v);
    }});
    await page.$eval('[data-sample-fulltext]',b=>b.click());
    await page.waitForSelector('#original-export');
    await page.evaluate(()=>{Storage.prototype.setItem=window.originalSetItem});
    await page.$eval('#fulltext-retry',b=>b.click());
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library.some(r=>r.docId==='export-test'&&r.attachments?.length===1));
    assert.equal(downloads,3,'重试归档不应再取一次全文');
    await page.evaluate(()=>document.querySelector('#dialog').close());
    await findTestRecord('link-test');
    await page.$eval('[data-sample-read]',b=>b.click());
    await page.waitForSelector('#original-file');
    await page.$eval('#dialog-content [data-close]',b=>b.click());
    await page.$eval('[data-sample-read]',b=>b.click());
    await page.waitForSelector('#original-file');
    assert.equal(downloads,4,'再次打开临时链接不应重新下载');
    await (await page.$('#original-file')).uploadFile(path.join(__dirname,'../论文写作工作台-HTML版/reading-sample.pdf'));
    await page.click('#original-store');
    await page.waitForSelector('#reading-mode:not([hidden])');
    const uploaded=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library.find(r=>r.docId==='link-test'));
    assert.equal(uploaded.attachments.length,1);
    assert.deepEqual(errors,[]);
    console.log('PASS 开题与重复点击、PDF 字节核对、刷新复用、再次导出、HTML 安全预览、首次导出归档、存储失败本地重试、临时链接与上传。实际付费调用 0。');
  }finally{await browser.close()}
}

verify().catch(e=>{console.error(e);process.exitCode=1});
