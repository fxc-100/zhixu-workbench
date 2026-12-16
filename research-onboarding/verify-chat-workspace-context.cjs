const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.pdf':'application/pdf'};
const server = http.createServer(async (request, response) => {
  const route = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  const file = path.join(root, route === '/' ? 'index.html' : route);
  if (!file.startsWith(root + path.sep)) return response.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    response.end(content);
  } catch { response.writeHead(404).end(); }
});

const seed = {
  completed:true, profile:{}, current:'a', trash:[],
  projects:[
    {id:'a', title:'甲论文', html:'<h2>绪论</h2><p>甲'.padEnd(1850,'前')+'</p><h2>研究方法</h2><p>使用配额抽样获取样本。</p>', records:[]},
    {id:'b', title:'乙论文', html:'<h2>讨论</h2><p>乙文独有的分析结论。</p>', records:[]},
  ],
  library:[{id:'sample-study',title:'配额抽样的样本筛选研究',author:'张明',year:'2023',abstract:'采用配额抽样。样本筛选分三步。'}],
  readingEvidence:[{id:'note-a',title:'量表设计手册',topic:'量表效度',note:'用专家评定检验内容效度。',entry:{page:4,quote:'每条题项由三位专家独立评定。'}}],
};

async function main() {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({executablePath:require('./test-browser.cjs'),headless:true,args:['--no-sandbox'],pipe:true});
  let stage = '初始化';
  try {
    const page = await browser.newPage();
    await page.setViewport({width:1430,height:940});
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluateOnNewDocument(seed => {
      if (window.top !== window) return;
      if (!localStorage.getItem('zhixu-workspace-v1')) localStorage.setItem('zhixu-workspace-v1',JSON.stringify(seed));
      const original = window.fetch;
      window.chatRequests = [];
      window.fetch = (url,options) => {
        if (url === '/api/ai/status') return Promise.resolve(Response.json({configured:true}));
        if (url !== '/api/ai/chat') return original(url,options);
        const body = JSON.parse(options.body);
        const reply = body.messages.at(-1).content.startsWith('帮我改写') ? '本研究采用配额抽样法选取样本。' : '测试回复';
        const stream = new ReadableStream({start(controller) { window.chatRequests.push({body, controller, reply}); }});
        return Promise.resolve(new Response(stream));
      };
    }, seed);
    await page.goto(origin);
    await page.click('#nav-chat');
    await page.waitForFunction(() => document.querySelector('.send-button') && !document.querySelector('#assistant-draft').disabled);
    const current = n => page.evaluate(n => window.chatRequests[n].body.messages.at(-1).content,n);
    const send = async (question,n) => {
      await page.click('#assistant-draft');
      await page.type('#assistant-draft',question);
      await page.click('.send-button');
      await page.waitForFunction(n => window.chatRequests.length === n+1,{},n);
      return current(n);
    };
    const finish = async n => {
      await page.evaluate(n => {
        const {controller, reply} = window.chatRequests[n];
        controller.enqueue(new TextEncoder().encode(JSON.stringify({text:reply})+'\n'+JSON.stringify({done:true})+'\n'));
        controller.close();
      },n);
      await page.waitForFunction(() => document.getElementById('ai-stop').hidden);
    };
    const selectLastParagraph = () => page.evaluate(() => {
      const root = document.getElementById('editor');
      root.focus();
      const range = document.createRange();
      range.selectNodeContents(root.lastElementChild);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });

    stage = '从文稿中段划选并发送未保存的内容';
    await page.evaluate(() => {document.querySelector('#editor > p:last-child').textContent='刚修改的配额抽样方案需要解释。';});
    await selectLastParagraph();
    await page.waitForFunction(() => document.querySelector('.workbench-context-selection').textContent.includes('刚修改'));
    const first = await send('帮我改写这句话',0);
    assert.match(first,/甲论文 \/ 研究方法/);
    assert.match(first,/\[用户选段.*\]\n刚修改的配额抽样方案需要解释。/);
    await finish(0);
    await page.click('.chat-replace-selection');
    await page.waitForSelector('#ai-write-confirm');
    assert.match(await page.$eval('.ai-write-diff del',node=>node.textContent),/刚修改/);
    await page.click('#ai-write-confirm');
    await page.waitForSelector('#ai-write-undo',{visible:true});
    assert.equal(await page.$eval('#editor > p:last-child',element => element.textContent),'本研究采用配额抽样法选取样本。');
    await page.click('[data-editor-command="undo"]');
    assert.equal(await page.$eval('#editor > p:last-child',element => element.textContent),'刚修改的配额抽样方案需要解释。');

    stage = '跨文稿切换与本地图书馆匹配';
    const second = await send('我收藏过哪些配额抽样的文献？',1);
    assert.match(second,/文献题录 · 配额抽样的样本筛选研究/);
    await page.select('#projects','b');
    await page.waitForFunction(() => document.querySelector('.workbench-chat-context summary').textContent.includes('乙论文'));
    assert.equal(await page.$eval('.workbench-context-selection',element => element.hidden),true);
    await finish(1);
    const third = await send('这篇文稿的讨论有什么结论？',2);
    assert.match(third,/乙文独有的分析结论/);
    assert.doesNotMatch(third,/刚修改的配额抽样方案需要解释/);
    assert.equal(await page.evaluate(() => window.chatRequests[2].body.messages.length), 1, '切换论文不能携带其他项目对话');
    await finish(2);
    assert.deepEqual(await page.$$eval('.ai-sent-context summary',items => items.map(item=>item.textContent.split(' /')[0])),['参考 · 甲论文','参考 · 甲论文','参考 · 乙论文']);
    await page.evaluate(() => {
      const root = document.getElementById('editor');
      root.focus();
      const range = document.createRange();
      range.selectNodeContents(root.lastElementChild);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const insertButtons = await page.$$('.chat-insert-at-caret');
    await insertButtons.at(-1).click();
    await page.waitForSelector('#ai-write-confirm');
    await page.click('#ai-write-confirm');
    await page.waitForSelector('#ai-write-undo',{visible:true});
    assert.match(await page.$eval('#editor > p:last-child',element=>element.textContent),/结论。测试回复$/);
    await page.click('[data-editor-command="undo"]');
    assert.equal(await page.$eval('#editor > p:last-child',element=>element.textContent),'乙文独有的分析结论。');

    stage = '画布内继续同一对话';
    await page.evaluate(() => {
      const flow = {id:'verification-flow',name:'核对工作流',groups:[],nodes:[
        {id:'input',type:'task',x:80,y:150,config:{text:'画布写回结果的专用测试段落。'}},
        {id:'output',type:'manuscript',x:390,y:150,config:{title:'画布写回文稿'}},
      ],edges:[{id:'edge',from:'input',to:'output',out:'text',into:'text'}]};
      localStorage.setItem('zhixu-node-workflows-v1',JSON.stringify({active:flow.id,flows:[flow]}));
    });
    await page.click('#nav-workflow');
    const iframe = await page.waitForSelector('#chat-workflow-frame',{visible:true});
    const canvas = await iframe.contentFrame();
    await canvas.waitForFunction(() => Boolean(window.workbenchCanvasChatContext?.().items.length));
    assert.ok(await page.$eval('#chat-workflow-frame',el=>el.getBoundingClientRect().width) > 300);
    await canvas.click('#run-graph');
    await canvas.waitForFunction(() => window.workbenchCanvasChatContext().items.some(item=>item.title==='写入文档'&&item.text.includes('画布写回结果的专用测试段落')));
    const fourth = await send('帮我看当前工作流运行出了什么结果？',3);
    assert.match(fourth,/核对工作流/);
    assert.match(fourth,/当前工作流/);
    assert.match(fourth,/画布写回结果的专用测试段落/);
    await finish(3);
    await canvas.evaluate(() => [...document.querySelectorAll('#graph-nodes button')].find(button=>button.textContent==='写入正文').click());
    await page.waitForFunction(() => window.workbenchChatState().projects.some(project=>project.title==='画布写回文稿'));
    await canvas.click('.wordmark');
    await page.waitForFunction(() => document.querySelector('#chat-workflow-frame').hidden);
    assert.equal(await page.$eval('#project-title',element=>element.textContent),'画布写回文稿');
    assert.equal(await page.$$eval('#ai-messages article',items=>items.length),8);

    stage = '精读页和暂停共享';
    await page.evaluate(() => document.getElementById('explore-reading')?.click());
    const readingButton = await page.$('#nav-reading');
    if (readingButton) await readingButton.evaluate(button => button.click());
    if (await page.$eval('#reading-mode',element=>element.hidden)) {
      await page.evaluate(async () => {
        const input = document.getElementById('reading-input');
        const pdf = await fetch('/reading-sample.pdf').then(response=>response.blob());
        const data = new DataTransfer();
        data.items.add(new File([pdf],'工作台测试原文.pdf',{type:'application/pdf'}));
        input.files = data.files;
        input.dispatchEvent(new Event('change'));
      });
    }
    await page.waitForFunction(() => window.ReadingWorkbench.chatContext()?.text, {timeout:14000});
    if (await page.$eval('#workspace-assistant',element=>element.inert)) await page.click('#nav-chat');
    await page.waitForSelector('#rw-pdf-page .textLayer span');
    const readingSelection = await page.evaluate(() => {
      const span = document.querySelector('#rw-pdf-page .textLayer span');
      if (!span) return '';
      const range = document.createRange();
      range.selectNodeContents(span);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return span.textContent.trim();
    });
    assert.ok(readingSelection,'精读页有可选中文本');
    await page.waitForFunction(() => !document.querySelector('.workbench-context-selection').hidden);
    const fifth = await send('总结当前文献原文这一页',4);
    assert.match(fifth,/当前原文页 · .*第 1 页/);
    assert.ok(fifth.includes(readingSelection));
    await finish(4);
    await page.click('#reading-back');
    await page.evaluate(async () => {
      const record = window.workbenchChatState().library.find(item=>item.id==='sample-study');
      const blob = await fetch('/reading-sample.pdf').then(response=>response.blob());
      await window.workbenchChatReferences.saveOriginal(record,blob);
    });
    const archived = await send('帮我查看配额抽样的样本筛选研究的原文',5);
    assert.match(archived,/已收录 PDF 原文 · 配额抽样的样本筛选研究 · 第 \d+ 页/);
    await finish(5);
    await page.$eval('.workbench-context-row button', b => b.click());
    assert.equal(await send('普通提问',6),'普通提问');
    const paused = await page.evaluate(() => window.chatRequests[6].body);
    assert.equal(paused.includeMemory, false);
    assert.equal(paused.messages.length, 1);
    assert.equal(paused.projectId, undefined);
    assert.equal(await page.evaluate(() => localStorage.getItem('zhixu-chat-workspace-share')), 'off');
    await finish(6);

    stage = '窄屏上下文控件';
    await page.setViewport({width:390,height:844});
    await page.click('#mobile-assistant');
    const box = await page.$eval('#workspace-assistant',element=>({width:element.clientWidth,height:element.clientHeight,scroll:element.scrollWidth}));
    assert.ok(box.height > 0 && box.scroll <= box.width + 2,JSON.stringify(box));
    assert.deepEqual(errors,[]);
    console.log('PASS 正文划选、替换撤销、跨文稿、图书馆、画布、精读、暂停和窄屏回归。');
  } catch(error) { throw Error(stage,{cause:error}); }
  finally { await browser.close(); }
}

main().catch(error => { console.error(error);process.exitCode=1; }).finally(()=>server.close());
