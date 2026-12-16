const {launch}=require('puppeteer-core');
const assert=require('node:assert/strict');
const path=require('node:path');

const origin=process.env.WB_REVIEW_ORIGIN||process.env.WORKBENCH_TEST_URL||'http://127.0.0.1:8766/';
const article='研究对象是大学生。\n结论称适用于所有居民。';
const quote='结论称适用于所有居民';
const counterpart='研究对象是大学生';
const categories=[
  ['question','研究问题'],['structure','章节结构'],['evidence','论点与资料'],
  ['methods','研究方法'],['consistency','前后一致']
];
const makeResult=text=>({
  version:'review-2.1',at:new Date().toISOString(),errors:[],
  items:categories.map(([id,name])=>({
    id,name,status:id==='consistency'?'disputed':'clear',reason:id==='consistency'?'结论范围过宽':'已检查',
    primary:{reason:'研究范围待明确'},secondary:{reason:'需要核对范围'},
    findings:id==='consistency'&&text.includes(quote)?[{
      id:'consistency-1',anchor:{quote,offset:text.indexOf(quote),unique:true},
      related:{quote:counterpart,offset:text.indexOf(counterpart),unique:true},
      reason:'结论范围超过样本范围',suggestion:'将结论改为适用于所研究的大学生样本'
    }]:[]
  }))
});

(async()=>{
  const browser=await launch({
    executablePath:require('./test-browser.cjs'),
    headless:true,args:['--no-sandbox']
  });
  try{
    const page=await browser.newPage(),errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.setViewport({width:1440,height:900});
    await page.setRequestInterception(true);
    page.on('request',request=>{
      if(!request.url().endsWith('/api/review/run'))return request.continue();
      const input=JSON.parse(request.postData());
      requests.push(input);
      return request.respond({status:200,contentType:'application/json',body:JSON.stringify(makeResult(input.text))});
    });
    await page.evaluateOnNewDocument(()=>{
      const key='zhixu-workspace-v1';
      if(window.top!==window||localStorage.getItem(key))return;
      localStorage.setItem(key,JSON.stringify({
        completed:true,profile:{},current:'original',
        projects:[{id:'original',title:'工作台旧稿',html:'<p>现有工作台内容</p>',records:[]}]
      }));
    });
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')));
    const waitText=(selector,text)=>page.waitForFunction((s,t)=>document.querySelector(s)?.textContent.includes(t),{},selector,text);
    const editorFinding='#paper-review-panel [data-review-finding="consistency-1"]';
    await waitText('#editor','现有工作台内容');
    await page.waitForSelector('#nav-review',{visible:true});
    await page.click('#nav-review');
    assert.equal(await page.$eval('#dialog-title',node=>node.textContent),'论文审阅');
    assert.equal(await page.$eval('#paper-review-text',node=>node.value),'');
    await page.click('#checklist-ai-run');
    await waitText('#paper-review-status','请上传文章');
    assert.equal(requests.length,0);

    await page.type('#paper-review-title','待审外部论文');
    await page.type('#paper-review-text',article);
    await page.type('#review-notes','本条备注仅供作者自己参考');
    await page.click('#paper-review-use-notes');
    await page.click('#checklist-ai-run');
    await page.waitForSelector('#paper-review-report');
    assert.deepEqual(requests,[{text:article,notes:''}]);
    assert.equal((await state()).projects.length,1);
    assert.equal((await page.$$('.review-ai-result')).length,5);
    await waitText('.paper-review-context','本条备注仅供作者自己参考');
    await page.click('#paper-review-report [data-review-action="locate"]');
    assert.equal(await page.evaluate(()=>getSelection().toString()),quote);
    assert(await page.$('#paper-review-source[open]'));

    await page.click('#paper-review-import');
    await page.waitForSelector(editorFinding,{visible:true});
    await page.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());
    const imported=await state();
    const id=imported.current;
    assert.notEqual(id,'original');
    assert.equal(imported.projects[0].html,'<p>现有工作台内容</p>');
    await page.click(`${editorFinding} [data-review-action="related"]`);
    assert.equal(await page.evaluate(()=>getSelection().toString()),counterpart);
    await page.click(`${editorFinding} [data-review-action="locate"]`);
    assert.equal(await page.evaluate(()=>getSelection().toString()),quote);
    await page.keyboard.type('结论仅适用于所调查的大学生');
    await page.click(`${editorFinding} [data-review-action="done"]`);
    await waitText('.paper-review-progress','已处理 1 / 1 条');
    await page.click(`${editorFinding} [data-review-action="locate"]`);
    await waitText('.paper-review-editor-status','无法定位');

    await page.select('#projects','original');
    await page.waitForFunction(()=>window.workbenchActiveProject()?.id==='original');
    assert.equal(await page.$eval('#toggle-paper-review',node=>node.hidden),true);
    await page.click('#nav-review');
    await page.waitForSelector('#paper-review-report');
    await page.click('#paper-review-import');
    await page.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());
    assert.equal((await state()).projects.length,2);
    assert.equal((await state()).current,id);
    assert.match(await page.$eval('#editor',node=>node.textContent),/结论仅适用于所调查的大学生/);
    await page.reload({waitUntil:'domcontentloaded'});
    await waitText('.paper-review-progress','已处理 1 / 1 条');

    await page.click('#nav-review');
    await page.click('#paper-review-another');
    await page.evaluate(async()=>{
      const documentBlob=await window.makeWordDocument('上传样稿',[
        {type:'H2',runs:[{text:'文献研究'}]},
        {type:'P',runs:[{text:'来自 Word 的正文段落。'}]}
      ],[],false,{profile:'generic'});
      const files=new DataTransfer();
      files.items.add(new File([documentBlob],'上传样稿.docx'));
      const input=document.querySelector('#paper-review-file');
      input.files=files.files;
      input.dispatchEvent(new Event('change'));
    });
    await waitText('#paper-review-uploaded','来自 Word 的正文段落');
    await page.click('#checklist-ai-run');
    await waitText('#paper-review-report','上传样稿');
    assert.match(requests.at(-1).text,/文献研究\n来自 Word 的正文段落/);

    await page.click('#paper-review-another');
    const pdf=await page.$('#paper-review-file');
    await pdf.uploadFile(path.resolve(__dirname,'../论文写作工作台-HTML版/reading-sample.pdf'));
    await waitText('#paper-review-uploaded','reading-sample.pdf');
    assert(await page.$('#paper-review-uploaded [data-review-page="1"]'));
    await page.setViewport({width:375,height:812});
    assert(await page.$eval('#dialog',element=>element.scrollWidth<=element.clientWidth));
    assert.deepEqual(errors,[]);
    console.log('PASS 独立稿件输入、Word/PDF 预览、五项审阅、导入新文稿、双位置定位、逐条修改和刷新保留');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
