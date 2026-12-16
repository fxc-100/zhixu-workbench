const assert = require('node:assert/strict');
const { manuscriptText } = require('./word-test-parts.cjs');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname;
  const file = path.resolve(root, route === '/' ? 'index.html' : '.' + decodeURIComponent(route));
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try { res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); res.end(await fs.readFile(file)); }
  catch { res.writeHead(404).end(); }
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const paper = { id: 'wf-paper', sourceId: 'article-2024', docId: 'Periodical_article-2024', collection: 'Periodical', title: '数字学习实验', author: '王明', year: '2024', source: '学习研究', volume: '8', issue: '2', pages: '10–20', issn: '1234-5678', doi: '10.1234/study', abstract: '样本完成了数字学习任务，研究记录了完成情况。' };
    await page.evaluateOnNewDocument(source => {
      const abstractEvidence='学生收到指向具体段落的同伴反馈后，更容易识别可以立即执行的修订动作。';
      const onlineEvidence='Specific peer feedback identifies where a revision is needed and makes the next revision action clearer.';
      window.aiRequests=[];
      window.searchRequests=[];
      window.lookupHasSources=false;
      window.output='';
      window.downloads=[];
      HTMLAnchorElement.prototype.click=function(){window.downloads.push(this.download);};
      const fetchReal=window.fetch.bind(window);
      window.fetch=async (url, options)=>{
        if(url==='/api/wf/detail')return Response.json({ok:true,mode:'live',record:{cn:'11-1234/G4'}});
        if(url==='/api/wf/search'){
          window.searchRequests.push(JSON.parse(options.body).q);
          if(window.holdFailedSearch){
            await new Promise(resolve=>{window.finishFailedSearch=resolve;});
            return Response.json({ok:false,error:{message:'检索服务暂不可用。'}},{status:503});
          }
          const records=window.researchFixture?[{...source,id:'online-wf',sourceId:'online-2024',docId:'Periodical_online-2024',provider:'wanfang',title:'同伴反馈的具体性',doi:'10.1234/peer-specific',abstract:abstractEvidence},
            {...source,id:'title-only',sourceId:'title-only',doi:'',provider:'wanfang',title:'只有题录的跨学科研究',abstract:''}]:window.lookupHasSources?[source]:[];
          return Response.json({ok:true,mode:'live',records});
        }
        if(url.startsWith('/api/literature/search?')){
          const params=new URL(url,location.href).searchParams;
          if(params.get('source')==='papers'){
            window.searchRequests.push(params.get('q'));
            return Response.json({ok:true,records:window.researchFixture?[
              {id:'open-pdf',provider:'openalex',sourceId:'https://openalex.org/W12345',title:'Peer feedback and revision',year:'2023',author:'A. Tester',type:'J',doi:'10.1234/open',hasOpenPdf:true},
              {id:'invalid-quote',provider:'openalex',sourceId:'https://openalex.org/W12346',title:'无关摘要测试',year:'2021',doi:'10.1234/other',abstract:'This publication reports reading preferences and library usage among community readers.'},
            ]:[]});
          }
          if(params.get('source')==='openlibrary'&&params.get('q')==='9780980200447'){
            return Response.json({ok:true,total:1,hasMore:false,records:[{id:'openlibrary-test',provider:'openlibrary',title:'Slow reading',kind:'book',type:'M',author:'John Miedema',year:'2009',isbn:'9780980200447',url:'https://openlibrary.org/books/OL22853304M'}]});
          }
          return Response.json({ok:true,total:0,hasMore:false,records:[]});
        }
        if(url.startsWith('/api/literature/writing-pdf?')){
          window.ReadingWorkbench.readArticleText=async()=>[
            {number:1,lines:['Peer feedback and revision']},{number:3,lines:[onlineEvidence]},
          ];
          return new Response('%PDF-1.4\n',{headers:{'Content-Type':'application/pdf','X-Original-URL':'https://example.org/public.pdf'}});
        }
        if(url==='/api/ai/status')return Response.json({configured:true});
        if(url==='/api/ai/chat'){
          const body=JSON.parse(options.body);
          window.aiRequests.push(body);
          const prompt=body.messages[0].content;
          let output=window.output;
          if(prompt.startsWith('为下面一段中文论文寻找'))output=JSON.stringify({zh:'同伴反馈 修订行为',en:'peer feedback revision behavior'});
          else if(prompt.startsWith('根据论文语境筛选'))output=JSON.stringify([
            {id:1,option:1,quote:abstractEvidence,reason:'定位摘要中关于修订动作的发现'},
            {id:2,option:1,quote:onlineEvidence,reason:'从公开 PDF 说明反馈如何帮助定位修订'},
            {id:3,option:1,quote:'这段文字不存在于摘要中，所以不能作为可核对的来源。'},
          ]);
          else if(window.oneClickTest){
            if(prompt.includes('请规划一篇中文论文')){
              output=JSON.stringify({question:'学习体验如何形成？',sections:[
                {title:'研究问题',task:'明确研究范围'},{title:'研究方法',task:'拟比较不同学习场景'},{title:'结论',task:'安排总结和局限'}
              ]});
            }else if(window.rejectOneSection&&prompt.includes('当前章节：研究方法\n')){
              window.rejectOneSection=false;
              output='这是未授权的引用 [文献99]。';
            }else if(window.generateCitations&&prompt.includes('原文记录了每项任务的完成情况')){
              output='实验记录了各项数字学习任务的完成情况 [文献1]。';
            }else if(prompt.includes('当前章节：结论\n')){
              output='结论与后续复核范围有待结合证据确定。\n<<<文末说明>>>\n【题录线索：Slow reading，ISBN 9780980200447】';
            }else{
              output='本节拟根据研究问题分析资料。\n<<<文末说明>>>\n【信息补充：样本纳入条件】';
            }
          }
          return new Response(JSON.stringify({text:output})+'\n'+JSON.stringify({done:true})+'\n');
        }
        return fetchReal(url,options);
      };
    }, paper);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(async source => {
      const local={...source,id:'project-ref',origin:'个人提供',sourceType:'personal',attachments:[{id:'fixture-pdf',name:'原文.pdf',type:'application/pdf'}]};
      const note={id:'original-evidence',title:source.title,kind:'evidence',attachments:[{id:'fixture-pdf'}],entry:{quote:'原文记录了每项任务的完成情况。',page:2}};
      const blank={id:'blank',title:'学习体验',html:'<h2>研究问题</h2><p>作者的段首。</p>',records:[]};
      const sourced={id:'p',title:'数字学习',style:'APA 7th',html:'<p>已有正文。【待核实：旧文稿的证据范围】</p>',records:[local]};
      const outline={id:'outline',title:'只有大纲的论文',html:['问题缘起','A 版论证','B 版论证','范畴应用','反驳与回应','结论'].map(title=>`<h2>${title}</h2><p><br></p>`).join(''),records:[]};
      const argument={id:'argument',title:'线上反馈与学习修订',prompt:'按形成性评价展开分析',
        paperOutline:{title:'线上反馈与学习修订',question:'反馈怎样进入修订过程？'},
        html:'<h2>机制分析</h2><h3 data-chapter-prompt="解释反馈的具体性如何影响修订">二、反馈的作用</h3><p>反馈提示了修订目标。</p><p>下段将比较不同形式的反馈。</p><h3>边界条件</h3><p>相邻小节的内容。</p>',records:[]};
      localStorage.setItem('zhixu-workspace-v1',JSON.stringify({completed:true,profile:{},current:'blank',projects:[blank,sourced,outline,argument],library:[],readingEvidence:[note],trash:[]}));
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('zhixu-local-files',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('files');
        request.onsuccess=()=>{
          const transaction=request.result.transaction('files','readwrite');
          transaction.objectStore('files').put({id:'fixture-pdf',name:'原文.pdf',type:'application/pdf',blob:new Blob(['%PDF-1.4\n'],{type:'application/pdf'})},'fixture-pdf');
          transaction.oncomplete=resolve;transaction.onerror=reject;
        };
        request.onerror=reject;
      });
    }, paper);
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();

    const status='.flow-controls [role=status]',retry='.flow-controls [data-action=retry]',accept='.flow-controls [data-action=accept]';
    const waitStatus=async expected=>{
      try {await page.waitForFunction((selector,fragment)=>document.querySelector(selector).textContent.includes(fragment),{},status,expected);}
      catch(error){throw Error(`Expected ${expected}, received ${await page.$eval(status,node=>node.textContent)}`,{cause:error});}
    };
    const draftRequests=()=>page.evaluate(()=>window.aiRequests.filter(request=>request.purpose==='body-draft'));
    await page.setViewport({width:390,height:844});
    await page.evaluate(()=>{window.output='未核对的说法 [文献1]。';});
    await page.click('#flow-start');
    await waitStatus('出现了未经核对的引用');
    assert.equal((await draftRequests()).length,1);
    assert.equal(await page.$eval(accept,button=>button.disabled),true);
    assert(await page.$eval('.flow-controls',node=>{
      const box=node.getBoundingClientRect();
      return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight;
    }));
    await page.type('#flow-feedback','聚焦学习动机');
    await page.evaluate(()=>{window.output='## 《学习体验》\n**二、研究问题**\n\n本节拟考察学习动机与任务体验之间的关系【待补文献：学习动机与任务体验的实证研究】。\n<<<文末说明>>>\n【信息补充：调查对象与纳入标准】\n【题录线索：Slow reading，ISBN 9780980200447】';});
    await page.click(retry);
    await waitStatus('无引用初稿已生成');
    assert.equal(await page.$eval('.flow-ghost',node=>node.textContent),'本节拟考察学习动机与任务体验之间的关系。');
    const uncitedDrafts=await draftRequests();
    assert.equal(uncitedDrafts.length,2);
    for(const {messages,purpose} of uncitedDrafts){
      assert.equal(purpose,'body-draft');
      assert.match(messages[0].content,/当前章节：研究问题/);
      assert.match(messages[0].content,/本次为无文献起草/);
      assert.doesNotMatch(messages[0].content,/原文记录了每项任务的完成情况/);
    }
    assert.match(uncitedDrafts[1].messages[0].content,/聚焦学习动机/);
    assert(!await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects[0].html.includes('本节拟考察')));
    await page.click(accept);
    await page.waitForSelector('#ai-write-undo',{visible:true});
    await page.keyboard.press('Escape');
    await page.setViewport({width:1440,height:900});
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    assert.match(await page.$eval('#editor',node=>node.textContent),/作者的段首。本节拟考察学习动机/);
    assert.doesNotMatch(await page.$eval('#editor',node=>node.textContent),/待补|文末说明|调查对象|ISBN/);
    assert.equal(await page.$('#editor [data-cite]'),null);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects[0].records.length),0);
    const followupHeadings=['研究问题 · 来源核对','研究问题 · 信息补充','研究问题 · 题录线索（待核对）'];
    const followedHeadings=()=>page.$$eval('#reference-followup-list li strong, #reference-lead-list li strong',items=>items.map(item=>item.textContent));
    assert.deepEqual(await followedHeadings(),[followupHeadings[1],followupHeadings[0],followupHeadings[2]]);
    await page.click('[data-followup-search="2"]');
    assert.equal(await page.$eval('#supplement-source',el=>el.value),'openlibrary');
    assert.equal(await page.$eval('#supplement-query',el=>el.value),'9780980200447');
    await page.click('#supplement-form [type=submit]');
    await page.waitForSelector('#supplement-results .record',{visible:true});
    assert.equal(await page.$eval('#supplement-results .record a',el=>el.href),'https://openlibrary.org/books/OL22853304M');
    await page.click('#supplement-results .record button');
    await page.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library[0].isbn),'9780980200447');
    await page.keyboard.press('Escape');
    followupHeadings[2]='研究问题 · 已收录题录';
    assert.deepEqual(await followedHeadings(),[followupHeadings[1],followupHeadings[0],followupHeadings[2]]);
    assert.match(await page.$eval('#reference-lead-list li:last-child',item=>item.textContent),/Slow reading/);
    assert(await page.$eval('#references-to-verify',node=>node.parentElement.lastElementChild===node&&!node.closest('.bibliography')));
    await page.evaluate(()=>{
      const make=window.makeWordDocument;
      window.makeWordDocument=(...args)=>{window.exportedWord=make(...args);return window.exportedWord;};
    });
    await page.click('#bar-export');
    await page.waitForSelector('#export-gap-confirm',{visible:true});
    assert.deepEqual(await page.$$eval('.export-draft-gaps li strong',items=>items.map(item=>item.textContent)),[followupHeadings[1],followupHeadings[0],followupHeadings[2]]);
    assert.match(await page.$eval('.export-draft-gaps',node=>node.textContent),/调查对象与纳入标准/);
    await page.click('#export-gap-return');
    assert.equal(await page.evaluate(()=>window.downloads.length),0);
    await page.click('#bar-export');
    await page.click('#export-gap-confirm');
    await page.waitForFunction(() => window.downloads.length === 1);
    assert.deepEqual(await page.evaluate(()=>window.downloads),['学习体验.docx']);
    const word=manuscriptText(await page.evaluate(async()=>[...new Uint8Array(await (await window.exportedWord).arrayBuffer())]));
    assert(word.indexOf('文末核查说明')>word.indexOf('参考文献'));
    assert(word.indexOf('调查对象与纳入标准')>word.indexOf('文末核查说明'));
    assert(word.indexOf('待核验文献')>word.indexOf('调查对象与纳入标准'));
    assert(word.indexOf('Slow reading')>word.indexOf('待核验文献'));
    assert(!word.includes('【待补'));
    await page.click('#open-manuscript-template');
    await page.click('#manuscript-template-generate');
    await page.waitForSelector('#export-gap-confirm',{visible:true});
    await page.click('#export-gap-confirm');
    await page.waitForFunction(() => window.downloads.length === 2);
    assert.equal(await page.evaluate(()=>window.downloads.at(-1)),'学习体验-模板版.docx');
    while(await page.$('[data-followup-done]'))await page.click('[data-followup-done]');
    await page.click('#bar-export');
    await page.waitForFunction(() => window.downloads.length === 3);
    assert.equal(await page.$('#dialog[open]'),null);
    await page.select('#projects', 'p');
    await page.waitForFunction(()=>window.workbenchActiveProject()?.id==='p');
    assert.doesNotMatch(await page.$eval('#editor',node=>node.textContent),/待核实/);
    assert.match(await page.$eval('#reference-followups',node=>node.textContent),/旧文稿的证据范围/);
    await page.evaluate(()=>{window.output='本节拟界定数字学习任务。';});
    await page.click('#flow-start');
    await waitStatus('无引用初稿已生成');
    assert.equal(await page.$eval('.flow-ghost',node=>node.textContent),'本节拟界定数字学习任务。');

    await page.evaluate(()=>{window.lookupHasSources=true;window.output='这段没有任何引文。';});
    await page.click('.flow-controls [data-action=local-sources]');
    await page.waitForSelector('[data-citation-note]',{visible:true});
    await page.click('[data-citation-note]');
    await page.click('#citation-note-confirm');
    await waitStatus('已选 1 条可用证据');
    await page.click('.flow-controls [data-action=write]');
    await waitStatus('未标注文献依据');
    const prompt=(await draftRequests()).at(-1).messages[0].content;
    assert.match(prompt,/原文记录了每项任务的完成情况/);
    assert.doesNotMatch(prompt,/fixture-pdf|样本完成了数字学习任务，研究记录了完成情况/);
    await page.evaluate(()=>{window.output='这个编号不存在 [文献99]。';});
    await page.click(retry);
    await waitStatus('来源清单之外');
    assert.equal(await page.$eval(accept,button=>button.disabled),true);
    await page.evaluate(()=>{window.output='既有实验记录了数字学习任务的完成情况 [文献1]。';});
    await page.click(retry);
    await waitStatus('已生成带引用的正文');
    await page.click(accept);
    await page.waitForSelector('#ai-write-undo',{visible:true});
    const marker='#editor [data-cite]';
    await page.waitForSelector(marker,{visible:true});
    assert.match(await page.$eval(marker,node=>node.textContent),/\(王明, 2024\)/);
    assert.match(await page.$eval('#references',node=>node.textContent),/数字学习实验/);
    assert.equal(await page.$eval('#editor',node=>node.textContent.includes('[文献1]')),false);
    assert.equal(await page.$eval(marker,node=>node.dataset.evidenceAttachment),'fixture-pdf');
    assert.equal(await page.$('#references .verify-tag'),null);
    assert.match(await page.$eval('#pending-reference-list',node=>node.textContent),/数字学习实验.*1 处正文引用/s);
    await page.click('#bar-export');
    await page.waitForSelector('[aria-label="待核验文献"]');
    await page.click('#export-gap-confirm');
    const citedWord=manuscriptText(await page.evaluate(async()=>[...new Uint8Array(await (await window.exportedWord).arrayBuffer())]));
    assert(citedWord.indexOf('参考文献')>citedWord.indexOf('(王明, 2024)'));
    assert(citedWord.indexOf('待核验文献')>citedWord.indexOf('数字学习实验'));
    assert(citedWord.indexOf('数字学习实验',citedWord.indexOf('待核验文献'))>0);

    const card='.manuscript-citation-preview:popover-open';
    const clickCardButton=async label=>{
      const button=await page.waitForFunction((selector,text)=>[...document.querySelectorAll(`${selector} button`)].find(item=>item.textContent.trim()===text),{},card,label);
      await button.asElement().click();
    };
    await page.click(marker);
    assert.match(await page.$eval(card,node=>node.textContent),/ISSN 1234-5678.*文献编号 article-2024/s);
    await clickCardButton('补查刊号');
    await page.waitForFunction(selector=>document.querySelector(selector)?.textContent.includes('CN 11-1234/G4'),{},card);
    await clickCardButton('保存到图书馆');
    await page.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library.length),2);
    await clickCardButton('切换为叙述式');
    assert.equal(await page.$eval(marker,node=>node.textContent),'王明 (2024)');
    await clickCardButton('定位文末条目');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'reference-entry-1');
    await page.$eval(marker,node=>node.scrollIntoView({block:'center',behavior:'instant'}));
    await page.click(marker);
    await page.click(`${card} .manuscript-citation-edit`);
    await page.$eval('#edit-record-form [name="issue"]',input=>input.value='4');
    await page.click('#edit-record-form button.primary');
    await page.waitForSelector(card,{visible:true});
    assert.match(await page.$eval(card,node=>node.textContent),/期 4.*PDF 第 2 页/s);
    await clickCardButton('打开引文 · 第 2 页');
    await page.waitForFunction(()=>document.querySelector('#chat-reader iframe').getAttribute('src')?.endsWith('#page=2'));
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    assert.equal(await page.$eval(marker,node=>node.textContent),'王明 (2024)');
    await page.setViewport({width:390,height:844});
    await page.click(marker);
    assert(await page.$eval(card,node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight}));
    await page.keyboard.press('Escape');
    assert.equal(await page.$(card),null);
    await page.click('#pending-reference-list [data-reference-verify]');
    await page.waitForSelector('#verify-save');
    // This suite uses a stub PDF. The fulltext-writeback suite parses a real sample.
    await page.evaluate(()=>{window.ReadingWorkbench.readArticleText=async()=>[{number:2,lines:['原文记录了每项任务的完成情况。']}]});
    await page.type('#cite-claim','已有实验记录了数字学习任务的完成情况。');
    await page.click('input[name=verify-level][value=checked]');
    await page.click('#verify-save');
    await page.waitForFunction(()=>!document.querySelector('#dialog').open);
    assert.equal(await page.$eval('#references-to-verify',node=>node.hidden),true);
    assert.match(await page.$eval('#references',node=>node.textContent),/数字学习实验/);
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#references-to-verify').hidden);
    assert.equal(await page.$eval('#references-to-verify',node=>node.hidden),true);

    await page.select('#projects', 'blank');
    await page.waitForFunction(()=>window.workbenchActiveProject()?.id==='blank');
    const previous=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects);
    await page.evaluate(()=>{window.oneClickTest=true;window.aiRequests.length=0;});
    await page.click('#one-click-writing');
    assert.deepEqual(await page.$$eval('.one-click-choices strong',items=>items.map(item=>item.textContent)),['生成论文整稿','生成开题报告']);
    assert(await page.$eval('.one-click-dialog',node=>{
      const box=node.getBoundingClientRect();
      return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight;
    }));
    await page.click('.one-click-choices [value=proposal]');
    await page.waitForSelector('.one-click-dialog [data-save]',{visible:true});
    assert.match(await page.$eval('#one-click-preview',node=>node.textContent),/拟定论文大纲.*研究方法/s);
    assert.equal(await page.evaluate(()=>window.aiRequests.filter(item=>item.messages[0].content.includes('这是开题报告')).length),6);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects),previous);
    await page.click('.one-click-dialog [data-save]');
    await page.waitForFunction(()=>document.querySelector('#project-title').textContent.includes('开题报告'));
    await page.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());
    const proposal=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects.at(-1));
    assert.equal(proposal.templateId,'proposal-general');
    assert.equal(proposal.paperOutline.sections.length,3);
    assert(proposal.writingFollowups.length);
    assert.doesNotMatch(proposal.html,/样本纳入条件|<<<文末说明>>>/);

    await page.evaluate(()=>{window.aiRequests.length=0;window.rejectOneSection=true;});
    await page.click('#one-click-writing');
    assert.equal(await page.$eval('#one-click-topic',input=>input.value),'学习体验');
    await page.click('.one-click-choices [value=paper]');
    await page.waitForFunction(()=>document.querySelector('#one-click-status').textContent.includes('请先选择'));
    assert.equal(await page.evaluate(()=>window.aiRequests.length),0);
    assert.equal(await page.$('.one-click-dialog [data-save]:not([hidden])'),null);
    await page.click('#one-click-allow-uncited');
    await page.click('.one-click-choices [value=paper]');
    await page.waitForSelector('.one-click-dialog [data-retry]',{visible:true});
    assert.match(await page.$eval('#one-click-status',node=>node.textContent),/研究方法.*未经核对的引用/);
    assert.match(await page.$eval('#one-click-preview',node=>node.textContent),/研究问题/);
    await page.click('.one-click-dialog [data-retry]');
    await page.waitForSelector('.one-click-dialog [data-save]',{visible:true});
    const requests=await page.evaluate(()=>window.aiRequests.map(item=>item.messages[0].content));
    assert.equal(requests.length,4);
    assert(requests.every(prompt=>prompt.includes('学习体验如何形成？')));
    assert.equal(requests.filter(prompt=>prompt.includes('当前章节：研究问题\n')).length,1);
    assert.equal(await page.$eval('#one-click-preview h4:last-of-type',node=>node.textContent),'待核验文献');
    assert.match(await page.$eval('#one-click-preview ul:last-child',node=>node.textContent),/Slow reading/);
    await page.click('.one-click-dialog [data-save]');
    await page.waitForFunction(()=>document.querySelector('#project-title').textContent==='学习体验 · 论文初稿');
    await page.evaluate(()=>window.ZhixuStorageEngine.flushIdbWrites());
    const projects=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects);
    assert.deepEqual(projects.slice(0,previous.length),previous);
    assert.deepEqual(projects.at(-1).paperOutline,proposal.paperOutline);
    assert.match(await page.$eval('#reference-followups',node=>node.textContent),/样本纳入条件/);
    assert.match(await page.$eval('#reference-lead-list',node=>node.textContent),/Slow reading/);

    await page.select('#projects', 'outline');
    await page.waitForFunction(()=>window.workbenchActiveProject()?.id==='outline');
    const count=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects.length);
    await page.evaluate(()=>{
      window.oneClickTest=false;
      window.output='这里是第一章的测试正文。';
      const heading=document.querySelector('#editor h2');
      const range=document.createRange();
      range.selectNodeContents(heading);
      range.collapse(false);
      const selection=getSelection();
      selection.removeAllRanges();selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.click('#flow-start');
    await waitStatus('无引用初稿已生成');
    assert.equal(await page.$eval('.flow-ghost',node=>node.parentElement.previousElementSibling.textContent),'问题缘起');
    await page.click('#project-title');
    assert.equal(await page.$eval('.flow-controls',node=>node.hidden),false);
    await page.click('.flow-controls [data-action=cancel]');
    assert(await page.$$eval('#editor p',nodes=>nodes.every(node=>!node.textContent.trim())));

    await page.evaluate(()=>{window.oneClickTest=true;});
    await page.click('#one-click-writing');
    await page.click('#one-click-allow-uncited');
    await page.click('.one-click-choices [value=paper]');
    await page.waitForSelector('.one-click-dialog [data-fill]',{visible:true});
    assert(await page.$$eval('#editor p',nodes=>nodes.every(node=>!node.textContent.trim())));
    await page.click('.one-click-dialog [data-fill]');
    await page.waitForFunction(()=>!document.querySelector('.one-click-dialog').open);
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    assert.equal(await page.$eval('#projects',node=>node.value),'outline');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects.length),count);
    assert.equal(await page.$$eval('#editor h2 + p',nodes=>nodes.filter(node=>node.textContent.trim()).length),6);

    await page.select('#projects', 'p');
    await page.waitForFunction(()=>window.workbenchActiveProject()?.id==='p');
    await page.evaluate(()=>{
      const project=window.workbenchActiveProject();
      delete project.writingEvidenceBySection;
      window.oneClickTest=true;
      window.generateCitations=true;
    });
    await page.click('#one-click-writing');
    await page.waitForFunction(()=>document.querySelector('#one-click-evidence-status').textContent.includes('已有可用于'));
    await page.click('#one-click-evidence');
    await page.waitForSelector('[data-citation-note]',{visible:true});
    await page.click('[data-citation-note]');
    await page.click('#citation-note-confirm');
    assert.equal(await page.$eval('.one-click-dialog',node=>node.open),true);
    await page.click('.one-click-choices [value=paper]');
    await page.waitForSelector('.one-click-dialog [data-save]',{visible:true});
    assert.match(await page.$eval('#one-click-preview',node=>node.textContent),/完成情况 \[1\]/);
    await page.click('.one-click-dialog [data-save]');
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    assert.equal(await page.$$eval('#editor [data-cite]',nodes=>nodes.length),3);
    assert.doesNotMatch(await page.$eval('#editor',node=>node.textContent),/\[文献1\]/);
    assert.match(await page.$eval('#references',node=>node.textContent),/数字学习实验/);
    await page.$eval('#editor [data-cite]',node=>node.scrollIntoView({block:'center',behavior:'instant'}));
    await page.click('#editor [data-cite]');
    assert.match(await page.$eval('.manuscript-citation-preview:popover-open',node=>node.textContent),/数字学习实验.*PDF 第 2 页.*原文记录了每项任务的完成情况/s);

    await page.select('#projects', 'argument');
    await page.waitForFunction(()=>window.workbenchActiveProject()?.id==='argument');
    await page.evaluate(()=>{
      window.oneClickTest=false;
      window.output='反馈怎样进入修订过程？\n\n这一问题主要关注反馈和修订之间的关系。';
      const range=document.createRange();
      range.selectNodeContents(document.querySelector('#editor p'));
      range.collapse(false);
      const selection=getSelection();
      selection.removeAllRanges();selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.click('#flow-start');
    await waitStatus('草稿仍停留在设问或问答');
    assert(await page.$eval(accept,button=>button.disabled));
    const argumentPrompt=await page.evaluate(()=>window.aiRequests.at(-1).messages[0].content);
    assert.match(argumentPrompt,/当前章节：二、反馈的作用/);
    assert.match(argumentPrompt,/本文研究问题：反馈怎样进入修订过程？/);
    assert.match(argumentPrompt,/本节写作任务：解释反馈的具体性如何影响修订/);
    assert.match(argumentPrompt,/上级章节：机制分析/);
    assert.match(argumentPrompt,/光标前的本节正文：反馈提示了修订目标。/);
    assert.match(argumentPrompt,/光标后的本节正文：下段将比较不同形式的反馈。/);
    assert.match(argumentPrompt,/作者的全文写作要求：按形成性评价展开分析/);
    assert.doesNotMatch(argumentPrompt,/相邻小节的内容/);
    await page.evaluate(()=>{window.output='论文题目：《线上反馈与学习修订》\n2.1 反馈的作用\n\n具体反馈把修订目标落实到可调整的文本。指出论据与结论之间缺少推导，作者便有了补写推理过程的明确起点。';});
    await page.click(retry);
    await waitStatus('无引用初稿已生成');
    assert.match(await page.$eval('.flow-ghost',node=>node.textContent),/^具体反馈把修订目标/);
    await page.click(accept);
    await page.waitForSelector('#ai-write-undo',{visible:true});
    await page.evaluate(()=>{window.output='不同反馈形式怎样影响学生识别修订目标？';});
    await page.click('.flow-prompts [data-prompt="提出需要进一步论证的问题"]');
    await waitStatus('无引用初稿已生成');
    assert.equal(await page.$eval('.flow-ghost',node=>node.textContent),'不同反馈形式怎样影响学生识别修订目标？');
    await page.click('.flow-controls [data-action=cancel]');
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    assert.match(await page.$eval('#editor p',node=>node.textContent),/^反馈提示了修订目标。具体反馈把修订目标/);
    assert.doesNotMatch(await page.$eval('#editor',node=>node.textContent),/论文题目|2\.1|这一问题主要关注/);

    await page.evaluate(()=>{
      window.holdFailedSearch=true;
      window.output='反馈的具体性可从修改对象能否定位以及修改动作能否执行两个层面分析。';
    });
    await page.click('#flow-start');
    await page.waitForFunction(()=>typeof window.finishFailedSearch==='function');
    assert.equal((await draftRequests()).length,0);
    await page.type('#flow-feedback','按定位和执行两个层面展开');
    await page.evaluate(()=>window.finishFailedSearch());
    await waitStatus('无引用初稿已生成');
    assert.match(await page.$eval(status,node=>node.textContent),/本次检索未取得可用证据/);
    const automaticDrafts=await draftRequests();
    assert.equal(automaticDrafts.length,1);
    assert.match(automaticDrafts[0].messages[0].content,/按定位和执行两个层面展开/);
    assert.match(automaticDrafts[0].messages[0].content,/本次为无文献起草/);
    assert.equal(await page.$(marker),null);
    await page.click('.flow-controls [data-action=cancel]');
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    assert.doesNotMatch(await page.$eval('#editor',node=>node.textContent),/两个层面分析/);

    await page.evaluate(()=>{
      window.researchFixture=true;
      const range=document.createRange();
      range.selectNodeContents(document.querySelector('#editor p'));
      range.collapse(false);
      const selection=getSelection();
      selection.removeAllRanges();selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.click('#flow-start');
    await waitStatus('已选 2 条可用证据');
    assert.deepEqual(await page.evaluate(()=>window.searchRequests.slice(-2)),['同伴反馈 修订行为','peer feedback revision behavior']);
    assert.equal((await draftRequests()).length,0);
    assert.equal(await page.$('#dialog[open]'),null);
    const evidenceList=await page.$eval('.flow-literature',node=>node.textContent);
    assert.match(evidenceList,/同伴反馈的具体性.*文献摘要/s);
    assert.match(evidenceList,/Peer feedback and revision.*开放 PDF 第 3 页/s);
    assert.doesNotMatch(evidenceList,/只有题录|无关摘要/);
    await page.type('#flow-feedback','我想比较不同反馈形式的修订成本');
    await page.evaluate(()=>{window.output='具体反馈能够帮助学生找到修订对象 [文献1]，也能明确下一步动作 [文献2]。据此可进一步比较不同反馈形式的修订成本。';});
    await page.click('.flow-controls [data-action=write]');
    await waitStatus('已生成带引用的正文');
    const researched=(await draftRequests()).at(-1).messages[0].content;
    assert.match(researched,/我想比较不同反馈形式的修订成本/);
    assert.match(researched,/依据标为文献摘要时/);
    assert.match(researched,/Specific peer feedback identifies where a revision is needed/);
    await page.click(accept);
    await page.waitForSelector('#ai-write-undo',{visible:true});
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload();
    const stored=await page.$$eval(marker,nodes=>nodes.map(node=>({kind:node.dataset.evidenceKind,location:node.dataset.evidenceLocation,url:node.dataset.evidenceUrl})));
    assert.deepEqual(stored,[{kind:'abstract',location:'文献摘要',url:'https://doi.org/10.1234/peer-specific'},
      {kind:'online-pdf',location:'开放 PDF 第 3 页',url:'https://example.org/public.pdf'}]);
    assert.match(await page.$eval('#references',node=>node.textContent),/同伴反馈的具体性.*Peer feedback and revision/s);
    await page.$eval(marker,node=>node.click());
    assert.match(await page.$eval(card,node=>node.textContent),/证据位置 · 文献摘要.*摘要摘录/s);
    assert.equal(await page.$eval(`${card} a`,node=>node.href),'https://doi.org/10.1234/peer-specific');
    await page.keyboard.press('Escape');
    await page.setViewport({width:1440,height:1100});
    await page.$eval(marker,node=>{
      node.closest('p').append('同一段后续的材料和解释。'.repeat(125));
      node.closest('.manuscript').scrollTop+=Math.max(0,node.getBoundingClientRect().top-250);
    });
    await page.$eval('#editor',node=>node.focus({preventScroll:true}));
    await page.hover(marker);
    await page.waitForSelector(card,{visible:true});
    const readingLayout=await page.evaluate((marker,card)=>{
      const anchor=document.querySelector(marker),popup=document.querySelector(card);
      const anchorBox=anchor.getBoundingClientRect(),popupBox=popup.getBoundingClientRect();
      return {editorFocused:document.activeElement.id==='editor',paragraphBelowViewport:anchor.closest('p').getBoundingClientRect().bottom>innerHeight,
        gap:popupBox.top-anchorBox.bottom,editorSize:parseFloat(getComputedStyle(document.getElementById('editor')).fontSize),
        markerSize:parseFloat(getComputedStyle(anchor).fontSize),excerptSize:parseFloat(getComputedStyle(popup.querySelector('.manuscript-citation-evidence')).fontSize)};
    },marker,card);
    assert(readingLayout.editorFocused&&readingLayout.paragraphBelowViewport);
    assert(readingLayout.gap>=4&&readingLayout.gap<=7,JSON.stringify(readingLayout));
    assert.equal(readingLayout.editorSize,21);
    assert(readingLayout.markerSize>=17);
    assert.equal(readingLayout.excerptSize,18);
    await page.mouse.move(16,16);
    await page.waitForSelector(card,{hidden:true});

    await page.hover(marker);
    await page.waitForSelector(card,{visible:true});
    await page.click(marker);
    await page.mouse.move(16,16);
    await page.waitForFunction(selector=>document.querySelector(selector)?.contains(document.activeElement),{},card);
    await page.keyboard.press('Escape');
    await page.waitForSelector(card,{hidden:true});
    assert(await page.$eval(marker,node=>node===document.activeElement));
    await page.keyboard.press('Enter');
    await page.waitForSelector(card,{visible:true});
    await page.keyboard.press('Escape');

    await page.setViewport({width:390,height:680,hasTouch:true});
    await page.waitForSelector(marker,{visible:true});
    await page.$eval(marker,node=>node.scrollIntoView({block:'center',behavior:'instant'}));
    await page.tap(marker);
    await page.waitForSelector(card,{visible:true});
    assert(await page.$eval(card,node=>{
      const rect=node.getBoundingClientRect();
      return rect.left>=0&&rect.top>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight&&rect.height>100;
    }));
    assert.deepEqual(errors,[]);
    console.log('PASS 引用悬停、点击、键盘和触摸弹出，长段落锚定与字号正常，正文生成、引用保存和 Word 导出通过');
  } finally { if (browser) await browser.close(); server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
