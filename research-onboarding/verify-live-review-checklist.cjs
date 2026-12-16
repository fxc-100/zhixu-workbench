const {launch}=require('puppeteer-core');
const assert=require('node:assert/strict');

const origin=process.env.WB_REVIEW_ORIGIN||'http://127.0.0.1:8766/';
const article=[
  '引言：本研究调查某校大学生使用图书馆的频率。',
  '研究方法：向同一班的 30 名学生发放自愿填写的问卷。',
  '结果：18 人表示每周使用图书馆。',
  '结论：所有大学生都每周使用图书馆。'
].join('\n');

(async()=>{
  const browser=await launch({
    executablePath:require('./test-browser.cjs'),
    headless:true,args:['--no-sandbox']
  });
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.evaluate(()=>localStorage.setItem('zhixu-workspace-v1',JSON.stringify({
      completed:true,profile:{},current:'original',projects:[{
        id:'original',title:'工作台旧稿',html:'<p>工作台原有正文。</p>',records:[],
        review:{notes:'旧稿备注'}
      }]
    })));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.click('#nav-review');
    assert.equal(await page.$eval('#review-notes',node=>node.value),'');
    await page.type('#paper-review-title','图书馆使用情况测试样稿');
    await page.type('#paper-review-text',article);
    await page.type('#review-notes','请重点检查样本与结论的对应关系。');
    await page.click('#checklist-ai-run');
    await page.waitForFunction(()=>document.querySelector('#paper-review-report')||
      (document.querySelector('#paper-review-status')?.textContent&&document.querySelector('#checklist-ai-run:not([disabled])')),
    {timeout:75000});
    const status=await page.$eval('#paper-review-status',node=>node.textContent);
    const entry=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-review-history-v1')||'{}')['submitted-paper']);
    assert(entry,status);
    assert.equal(entry.result.items.length,5);
    assert.equal(entry.result.errors.length,0,entry.result.errors.join(' '));
    assert.deepEqual(entry.result.models,['qwen4-max','deepseek-v4-pro']);
    assert(entry.result.items.every(item=>item.primary&&item.secondary));
    assert(entry.result.items.some(item=>item.findings.some(finding=>finding.anchor)));
    assert.equal(entry.notes,'请重点检查样本与结论的对应关系。');
    await page.click('#paper-review-import');
    await page.waitForSelector('#paper-review-panel:not([hidden])');
    const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')));
    assert.equal(state.projects[0].html,'<p>工作台原有正文。</p>');
    assert.equal(state.projects[0].review.notes,'旧稿备注');
    assert.equal(state.projects.find(project=>project.id===state.current).paperReview.summary.length,5);
    assert.deepEqual(errors,[]);
    console.log('PASS 两个真实模型完成五项审阅并导入新文稿');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
