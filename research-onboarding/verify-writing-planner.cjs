const assert = require('node:assert/strict');
const { wordParts, wordXml } = require('./word-test-parts.cjs');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.pdf':'application/pdf'};
const server = http.createServer(async (request, response) => {
  const route = new URL(request.url, 'http://localhost').pathname;
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + decodeURIComponent(route));
  if (!file.startsWith(root + path.sep)) return response.writeHead(404).end();
  try {
    const contents = await fs.readFile(file);
    response.writeHead(200, {'Content-Type':types[path.extname(file)] || 'application/octet-stream'}).end(contents);
  }
  catch { response.writeHead(404).end(); }
});

async function verify() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launch({ executablePath:require('./test-browser.cjs'), headless:true, args:['--no-sandbox'] });
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.setViewport({width:1440,height:960});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('dialog',dialog=>dialog.accept());
    await page.evaluateOnNewDocument(() => {
      const realFetch = window.fetch.bind(window);
      window.requests = [];
      window.exploreAttempts = 0;
      window.fetch = async (url, options) => {
        if (url === '/api/wf/search') return Response.json({ok:true,mode:'live',records:[
          {sourceId:'fixture-article',docId:'fixture-original',hasFulltext:true,title:'数字学习研究',abstract:'摘要测试材料'},
          ...Array.from({length:11},(_,i)=>({sourceId:`layout-${i}`,title:`很长的研究文献题名 ${'UnbrokenText'.repeat(10)} ${i+1}`,url:'https://example.org/article',author:'测试作者',year:2024}))
        ]});
        if(url.startsWith('/api/wf/fulltext/status'))return Response.json({ok:true,available:true,priceYuan:0});
        if(url.startsWith('/api/wf/fulltext?'))return realFetch('/reading-sample.pdf');
        if (url !== '/api/ai/chat') return realFetch(url,options);
        const question = JSON.parse(options.body).messages[0].content;
        window.requests.push(question);
        let output = '原文记载了学习任务的过程 [文献1]。';
        if (question.includes('本次为无文献起草')) output = '本节拟界定研究问题。';
        if (question.includes('已有线索')) {
          window.exploreAttempts++;
          if (window.exploreAttempts === 1 || window.exploreFailure) {
            const truncated=JSON.stringify({text:'{"findings": ['})+'\n';
            const terminal=window.exploreFailure==='interrupted'?'':JSON.stringify({done:true,finish:'length'})+'\n';
            return new Response(truncated+terminal);
          }
          output = JSON.stringify({findings:['可以先限定研究对象'],candidates:[{title:'数字学习任务的过程记录',question:'如何记录过程？',condition:'需要材料'}]});
        }
        if (question.includes('逐项写对象')) output = JSON.stringify({findings:['需确认学校的样本要求'],candidates:[]});
        if (question.includes('归纳共识')) output = JSON.stringify({synthesis:'资料 1 支持描述学习过程，仍需样本说明。'});
        if (question.includes('大纲缺环')) output = JSON.stringify({
          findings:['需补研究范围'],innovation:['对比不同课程场景的过程记录'],
          sections:[
            {title:'研究背景',question:'要说明什么背景？',task:'限定学习场景',innovation:'比较课程之间的记录差异',
              dataNeeds:'不同课程的任务记录',nextSteps:question.includes('课程记录数据表')?'核对课程记录数据表的统计口径':'按课程整理原始记录',
              searchTerms:['学习方法'],sourceNumbers:[1,99]},
            {title:'资料范围',task:'区分材料类型'}
          ]
        });
        return new Response([JSON.stringify({text:output}),JSON.stringify({done:true})].join('\n')+'\n');
      };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(async () => {
      const pdf = await (await fetch('/reading-sample.pdf')).blob();
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('zhixu-local-files',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('files');
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const transaction=request.result.transaction('files','readwrite');
          transaction.objectStore('files').put({name:'原文.pdf',type:'application/pdf',blob:pdf},'fixture-pdf');
          transaction.oncomplete=()=>{request.result.close();resolve();};
          transaction.onerror=()=>reject(transaction.error);
        };
      });
      localStorage.setItem('zhixu-workspace-v1',JSON.stringify({
        completed:true, profile:{}, current:'existing',
        projects:[{id:'existing',title:'现有文档',html:'<h2>原章节</h2><p>已有正文。</p>',records:[]}],
        library:[{id:'book',title:'学习方法手册',material:'book',sourceType:'personal',attachments:[{id:'fixture-pdf',name:'原文.pdf',type:'application/pdf'}]}],
        readingEvidence:[{id:'note',key:'note-key',title:'学习笔记原文',kind:'evidence',topic:'研究背景证据',attachments:[{id:'fixture-pdf'}],entry:{type:'quote',page:2,quote:'原文记录了学习步骤。'}}]
      }));
    });
    await page.reload();

    const waitText = (selector, text) => page.waitForFunction((sel, value) => document.querySelector(sel)?.textContent.includes(value), {}, selector, text);
    const field = name => `[data-plan-field="${name}"]`;
    const assertResourceLayout = async () => {
      const rows=await page.$$eval('.planner-resource',rows=>rows.map(row=>{
        const checkbox=row.querySelector('input').getBoundingClientRect();
        const title=row.querySelector('label > span').getBoundingClientRect();
        const action=row.querySelector('button')?.getBoundingClientRect();
        const bounds=row.getBoundingClientRect();
        return {checkbox:checkbox.width,title:title.width,actionFits:!action||title.right<=action.left&&action.right<=bounds.right};
      }));
      assert(rows.length>=12);
      assert(rows.every(row=>row.checkbox<=18&&row.title>110&&row.actionFits));
    };
    await page.click('#nav-new');
    await page.click('#nav-create-document');
    await page.waitForSelector('#editor',{visible:true});
    assert.equal(await page.$eval('#editor',node=>node.innerHTML),'');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'editor');
    assert.equal(await page.evaluate(()=>window.requests.length),0);
    await page.click('#flow-start');
    await waitText('.flow-controls [role=status]','初稿已生成');
    assert.match(await page.evaluate(()=>window.requests[0]),/本次为无文献起草/);
    await page.click('.flow-controls [data-action=cancel]');
    assert.equal(await page.$eval('#editor',node=>node.textContent),'');
    await page.click('#open-manuscript-template');
    assert.equal(await page.$('.manuscript-template'),null);
    await page.click('#open-writing-planner');
    await page.type(field('direction'),'数字学习');
    await page.type(field('requirements'),'学校要求描述样本来源');
    await page.click('#planner-resources summary');
    await waitText('#planner-resource-list','学习方法手册');
    await page.click('[data-plan-read]');
    await page.waitForSelector('#reading-mode:not([hidden])',{visible:true});
    await waitText('#reading-back','返回写作规划');
    await page.click('#reading-back');
    await page.waitForSelector('#planner-resources[open]');
    assert.equal(await page.$eval(field('direction'),node=>node.value),'数字学习');
    await page.type('#planner-query','数字学习');
    await page.click('#planner-search-form [type=submit]');
    await waitText('#planner-resource-list','数字学习研究');
    await assertResourceLayout();
    await page.click('[data-plan-source]');
    await page.click('#planner-reading-notes summary');
    await page.click('[data-synthesis-note=note]');
    await page.click('#planner-synthesize');
    await page.waitForFunction(()=>document.querySelector('[data-plan-field=synthesis]').value.includes('样本说明'));
    assert.match(await page.evaluate(()=>window.requests.at(-1)),/"页码":2,"摘录":"原文记录了学习步骤。"/);
    await page.click('#planner-resources summary');
    await page.click('#planner-analyze');
    await waitText('#planner-candidates','数字学习任务的过程记录');
    assert.equal(await page.evaluate(()=>window.exploreAttempts),2);
    assert.match(await page.evaluate(()=>window.requests.at(-1)),/这次仅给出 2 个候选题目/);
    assert.doesNotMatch(await page.evaluate(()=>window.requests.at(-1)),/原文记录了学习步骤。/);
    await page.evaluate(()=>{window.exploreFailure='length';});
    await page.click('#planner-analyze');
    await waitText('#planner-status','模型输出达到长度上限，结果被截断。已重试一次');
    assert.equal(await page.evaluate(()=>window.exploreAttempts),4);
    assert.match(await page.$eval('#planner-candidates',node=>node.textContent),/数字学习任务的过程记录/);
    assert.equal(await page.$eval(field('direction'),node=>node.value),'数字学习');
    await page.evaluate(()=>{window.exploreFailure='interrupted';});
    await page.click('#planner-analyze');
    await waitText('#planner-status','模型连接在完成前中断。已重试一次');
    assert.equal(await page.evaluate(()=>window.exploreAttempts),6);
    assert.match(await page.$eval('#planner-picked-count',node=>node.textContent),/已选 1 条/);
    await page.click('[data-plan-candidate]');
    assert.equal(await page.$eval('[data-plan-mode=title]',button=>button.getAttribute('aria-pressed')),'true');
    await page.click('#planner-analyze');
    await waitText('#planner-findings','需确认学校的样本要求');
    await page.click('#planner-go-outline');
    await page.type(field('outline'),'## 研究背景\n### 资料范围');
    await page.click('#planner-outline-ai');
    await waitText('#planner-outline-findings','需补研究范围');
    const first = '#planner-sections article:first-child';
    assert.equal(await page.$eval(`${first} [data-section-field=task]`,node=>node.value),'限定学习场景');
    await waitText('#planner-outline-findings','对比不同课程场景');
    assert.equal(await page.$eval(`${first} [data-section-field=innovation]`,node=>node.value),'比较课程之间的记录差异');
    assert.equal(await page.$eval(`${first} [data-section-field=dataNeeds]`,node=>node.value),'不同课程的任务记录');
    await waitText('[data-section-resources]','AI 建议核对');
    assert.equal(await page.$$eval('[data-section-resources] small',items=>items.filter(item=>item.textContent.includes('AI 建议核对')).length),1);
    await page.click('[data-section-source="book"]');
    await page.click('[data-section-collect]');
    await page.waitForSelector('#personal-record-form');
    await page.type('#personal-record-form [name=title]','课程记录数据表');
    await page.select('#personal-record-form [name=material]','dataset');
    await page.evaluate(()=>{
      const upload=new DataTransfer();
      upload.items.add(new File(['course,count\nA,12'],'courses.csv',{type:'text/csv'}));
      document.querySelector('#personal-files').files=upload.files;
    });
    await page.click('#personal-record-form button[type=submit],#personal-record-form button.primary');
    await waitText('[data-section-resources]','课程记录数据表');
    assert.match(await page.$eval('[data-section-resources]',node=>node.textContent),/已关联 2 条/);
    await page.type('[data-section-query]','数字学习');
    await page.click('[data-section-search]');
    await waitText('.planner-section-online','数字学习研究');
    await page.click('[data-section-save-online="0"]');
    await waitText('.planner-section-search-status','已收录到图书馆并关联本节');
    await page.click('[data-section-read="fixture-article"]');
    await page.waitForSelector('#reading-mode:not([hidden])',{visible:true});
    const savedPdf=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library.find(record=>record.sourceId==='fixture-article').attachments[0]);
    assert.equal(savedPdf.type,'application/pdf');
    await page.click('#reading-back');
    await page.waitForSelector('[data-section-reanalyze]',{visible:true});
    assert.equal(await page.$eval('#planner-section-select',node=>node.value),'0');
    const innovation = `${first} [data-section-field=innovation]`;
    await page.$eval(innovation, node => {
      node.focus();
      node.setSelectionRange(node.value.length, node.value.length);
    });
    await page.keyboard.sendCharacter(' 人工补充');
    const revisedInnovation = '比较课程之间的记录差异 人工补充';
    assert.equal(await page.$eval(innovation,node=>node.value),revisedInnovation);
    await page.click('[data-section-reanalyze]');
    await page.waitForFunction(()=>document.querySelector('[data-section-field=nextSteps]')?.value==='核对课程记录数据表的统计口径');
    assert.equal(await page.$eval(innovation,node=>node.value),revisedInnovation);
    const scopedRequest=await page.evaluate(()=>window.requests.at(-1));
    assert.match(scopedRequest,/课程记录数据表/);
    assert.doesNotMatch(scopedRequest,/course,count/);
    await page.click(`${first} > details summary`);
    await page.click(`${first} [data-plan-evidence=note]`);
    await page.click(`${first} [data-section-share]`);
    await page.click('#planner-next-section');
    await waitText(first,'资料范围');
    assert.equal((await page.$$('#planner-sections article')).length,1);
    assert.equal(await page.$eval('#planner-section-select',node=>node.value),'1');
    assert.equal(await page.$eval(`${first} [data-section-field=task]`,node=>node.value),'区分材料类型');
    await page.click('.planner-footer [data-close]');
    await page.reload();
    await page.click('#open-writing-planner');
    assert.equal(await page.$eval('#planner-section-select',node=>node.value),'1');
    await page.click('#planner-previous-section');
    assert(await page.$eval(`${first} [data-plan-evidence=note]`,node=>node.checked));
    await page.click('#planner-confirm');
    await page.waitForSelector('#editor h3[data-plan-section]',{visible:true});
    await waitText('#project-title','数字学习任务的过程记录');
    assert.match(await page.$eval('#chapter-prompt-0',node=>node.value),/限定学习场景/);
    assert.match(await page.$eval('#chapter-prompt-0',node=>node.value),/待补数据：不同课程的任务记录/);
    assert.equal(await page.$$eval('#outline [data-section-record]', nodes => nodes.length), 0);
    assert.equal(await page.$$eval('#outline [data-plan-note]', nodes => nodes.length), 0);
    await page.click('#manuscript-next-section');
    await page.waitForFunction(()=>document.querySelector('#manuscript-section-select').value==='1'&&getSelection().anchorNode.tagName==='P');
    await page.keyboard.type('Evidence scope');
    await page.click('#manuscript-previous-section');
    await page.waitForFunction(()=>document.querySelector('#manuscript-section-select').value==='0');
    assert.match(await page.$eval('#editor',node=>node.textContent),/Evidence scope/);
    await page.click('#outline [data-outline-index="0"]');
    assert.equal(await page.evaluate(()=>getSelection().anchorNode.tagName),'P');
    await page.click('#flow-start');
    await waitText('.flow-controls [role=status]','已关联原文摘录');
    assert.match(await page.evaluate(()=>window.requests.at(-1)),/本节写作任务：.*\n写作要点：限定学习场景[\s\S]*原文记录了学习步骤。/);
    await page.click('.flow-controls [data-action=accept]');
    await page.waitForSelector('#ai-write-undo', {visible:true});
    const cite = '#editor [data-cite]';
    assert.equal(await page.$eval(cite,node=>node.dataset.evidenceLocation),'PDF 第 2 页');
    assert.equal(await page.$eval(cite,node=>node.dataset.evidenceAttachment),'fixture-pdf');
    await page.click(cite);
    const card = '.manuscript-citation-preview:popover-open';
    await waitText(card,'原文记录了学习步骤。');
    await page.evaluate(selector=>[...document.querySelectorAll(`${selector} button`)].find(button=>button.textContent.includes('打开引文')).click(),card);
    await page.waitForFunction(()=>document.querySelector('#chat-reader iframe')?.getAttribute('src')?.endsWith('#page=2'));
    await page.keyboard.press('Escape');

    const original = await page.$eval('#editor',node=>node.innerHTML);
    await page.evaluate(()=>{
      const make=window.makeWordDocument;
      window.makeWordDocument=(...args)=>{window.templateOutput=args;window.templateBlob=make(...args);return window.templateBlob;};
    });
    await page.click('#open-manuscript-template');
    await page.select('#manuscript-template-choice','ug-thesis');
    assert.match(await page.$eval('#manuscript-template-unmatched',node=>node.textContent),/研究背景/);
    await page.select('#template-section-1','0');
    assert.match(await page.$eval('.template-comparison-row:nth-child(3) .template-excerpt',node=>node.textContent),/Evidence scope/);
    await page.click('#manuscript-template-generate');
    await page.waitForSelector('#export-gap-confirm',{visible:true});
    await page.click('#export-gap-confirm');
    const [exportTitle,blocks,references] = await page.evaluate(()=>window.templateOutput);
    const output = blocks.map(block=>block.runs.map(run=>run.text).join(''));
    assert.equal(exportTitle,'数字学习任务的过程记录');
    assert.deepEqual(output.filter((_,i)=>blocks[i].type==='H2'),['摘要','引言','研究方法','结果与分析','结论']);
    assert(blocks.some((block,i)=>block.type==='H3'&&output[i]==='资料范围'));
    assert(output.some(item=>item.includes('Evidence scope')));
    assert(references.some(item=>item.includes('学习方法手册')));
    const wordPackage=Buffer.from(await page.evaluate(async()=>[...new Uint8Array(await (await window.templateBlob).arrayBuffer())]));
    assert.equal(wordPackage.readUInt32LE(0),0x04034b50);
    assert(wordPackage.includes('word/document.xml'));
    assert(wordXml(wordParts(wordPackage)).includes('Evidence scope'));
    assert.equal(await page.$eval('#editor',node=>node.innerHTML),original);

    await page.select('#projects','existing');
    await page.click('#open-writing-planner');
    await page.click('#planner-parse');
    await page.type('[data-section-field=task]','处理既有段落');
    await page.click('#planner-confirm');
    assert.match(await page.$eval('#editor',node=>node.textContent),/已有正文。/);
    const saved = await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')));
    assert.equal(saved.projects.length,2);
    assert.equal(saved.projects[0].writingPlan.sections[0].task,'处理既有段落');
    assert(saved.projects[1].records.some(record=>record.title==='数字学习研究'));
    assert(saved.projects[1].records.some(record=>record.title==='课程记录数据表'&&record.attachments[0].name==='courses.csv'));
    assert(saved.library.some(record=>record.title==='课程记录数据表'));
    await page.setViewport({width:375,height:812});
    await page.click('#open-writing-planner');
    assert(await page.$eval('#dialog',dialog=>{
      const box=dialog.getBoundingClientRect();
      return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&dialog.scrollWidth<=dialog.clientWidth;
    }));
    if(await page.$('#planner-section-stage:not([hidden])'))await page.click('#planner-edit-outline');
    if(!await page.$('#planner-resources[open]'))await page.click('#planner-resources summary');
    await page.type('#planner-query','数字学习');
    await page.click('#planner-search-form [type=submit]');
    await waitText('#planner-resource-list','数字学习研究');
    await assertResourceLayout();
    assert.deepEqual(errors,[]);
    console.log('PASS 空白新建、写作规划、逐节拆解与续写、正文引用页码、模板对照与 Word 生成、保留初稿及移动端布局');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

verify().catch(error=>{console.error(error);process.exitCode=1;});
