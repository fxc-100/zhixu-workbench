const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');
const { CHAT_LIMITS } = require('./chat-upstream.cjs');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer(async (req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname;
  const file = path.join(root, route === '/' ? 'index.html' : decodeURIComponent(route));
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const bytes = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(bytes);
  } catch { res.writeHead(404).end(); }
});

const seed = {
  completed: true, profile: {}, current: 'p', library: [], trash: [],
  projects: ['p', 'q'].map(id => ({ id, title: id, html: '<p>正文</p>', records: [] })),
};
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  let browser, page, stage = '启动浏览器';
  try {
    browser = await launch({
      executablePath: require('./test-browser.cjs'),
      headless: true, args: ['--no-sandbox'], pipe: true, timeout: 12000,
    });
    page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluateOnNewDocument(chatLimits => {
      const fetchReal = window.fetch.bind(window);
      window.chatRequests = [];
      window.chatSteps = [];
      window.voiceRequests = [];
      window.stoppedTracks = 0;
      window.voiceFailures = 1;
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
        getUserMedia: async () => {
          const track = new EventTarget();
          track.stop = () => { window.stoppedTracks++; };
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        },
      } });
      window.MediaRecorder = class {
        static isTypeSupported(type) { return type === 'audio/webm'; }
        start() { this.state = 'recording'; window.voiceRecorder = this; }
        stop() {
          this.state = 'inactive';
          queueMicrotask(() => {
            this.ondataavailable({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1])], { type: 'audio/webm' }) });
            this.onstop();
          });
        }
      };
      window.fetch = async (url, options) => {
        if (url === '/api/ai/status') return Response.json({ configured: true,chatLimits });
        if (url === '/api/ai/source-review') return Response.json({ status: 'supports' });
        if (url === '/api/ai/transcribe') {
          window.voiceRequests.push(JSON.parse(options.body));
          if (window.voiceFailures > 0) {
            window.voiceFailures--;
            throw new TypeError('Failed to fetch');
          }
          return Response.json({ text: '这是转写结果。' });
        }
        if (url === '/api/wf/search') {
          const { q } = JSON.parse(options.body);
          window.chatSteps.push(q);
          const records = q === '黎曼猜想' ? [
            { sourceId: 'article', title: '黎曼猜想测试文献', author: '测试作者', abstract: '测试用摘要', doi: '10.1234/test' },
            { sourceId: 'unused', title: '未选万方条目', abstract: '未选摘要' },
          ] : [];
          return Response.json({ ok: true, mode: 'live', records });
        }
        if (url !== '/api/ai/chat') return fetchReal(url, options);
        window.chatSteps.push('chat');
        const request = { body: JSON.parse(options.body), signal: options.signal };
        const stream = new ReadableStream({
          start(controller) {
            request.controller = controller;
            options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once: true });
          },
        });
        window.chatRequests.push(request);
        return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
      };
    }, CHAT_LIMITS);
    const waitForChats = count => page.waitForFunction(n => window.chatRequests.length === n, {}, count);
    const push = (index, bytes, close = false) => page.evaluate((index, bytes, close) => {
      const controller = window.chatRequests[index].controller;
      controller.enqueue(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : Uint8Array.from(bytes));
      if (close) controller.close();
    }, index, typeof bytes === 'string' ? bytes : [...bytes], close);
    await page.setViewport({ width: 1440, height: 900 });
    stage = '测试桌面面板和草稿';
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.evaluate(seed => {
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({ ...seed, independentAssistantDraft: '独立对话的草稿' }));
      localStorage.setItem('zhixu-chat-workspace-share', 'off');
      const content = '已有回复，用于检查浏览位置。\n'.repeat(95);
      localStorage.setItem('zhixu-ai-chat-history-v1', JSON.stringify({ p: [{ role: 'assistant', content }] }));
    }, seed);
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await page.$eval('#workspace-assistant', el => el.inert), true);
    stage = '测试新建菜单键盘和上传入口';
    await page.focus('#nav-new');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'nav-create-document');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'nav-new');
    assert.equal(await page.$eval('#nav-new', el => el.getAttribute('aria-expanded')), 'false');
    await page.click('#nav-new');
    await page.click('#project-title');
    assert.equal(await page.$eval('#nav-new', el => el.getAttribute('aria-expanded')), 'false');
    await page.click('#nav-new');
    await page.click('#new-upload-options summary');
    await page.click('#nav-upload-library');
    await page.waitForSelector('#personal-files', { visible: true });
    await page.type('#personal-record-form [name=title]', '快捷菜单收录测试');
    await page.$eval('#personal-files', input => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['本地资料测试'], '菜单附件.txt', { type: 'text/plain' }));
      input.files = transfer.files;
    });
    await page.click('#personal-record-form .primary');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library.some(
      entry => entry.title === '快捷菜单收录测试' && entry.attachments.some(file => file.name === '菜单附件.txt'),
    ));
    await page.click('#nav-new');
    await page.click('#new-upload-options summary');
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('#nav-import-manuscript')]);
    await chooser.cancel();
    assert.equal(await page.$eval('#setup-screen', el => el.hidden), false);
    await page.click('#cancel-setup');
    await page.click('#nav-new');
    await page.click('#nav-new-chat');
    await page.waitForFunction(() => document.activeElement.id === 'assistant-draft');
    await page.type('#assistant-draft', '第一问');
    await page.click('#collapse-assistant');
    await page.click('#expand-assistant');
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '第一问');
    stage = '测试流式回复';
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled);
    await page.click('#ai-web');
    await page.click('.send-button');
    await waitForChats(1);
    assert.equal(await page.evaluate(() => window.chatRequests[0].body.messages.at(-1).content), '第一问');
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '');
    await page.type('#assistant-draft', '下一问');
    await page.evaluate(() => {
      const log = document.querySelector('#ai-messages');
      window.previousReply = log.firstElementChild;
      window.streamingReply = log.lastElementChild;
      log.scrollTop = 80;
    });
    await page.waitForFunction(() => document.querySelector('#ai-messages').scrollTop === 80);
    const bytes = Buffer.from('{"text":"中文首段"}\n');
    await push(0, bytes.subarray(0, 10));
    await push(0, bytes.subarray(10));
    await page.waitForFunction(() => document.querySelector('#ai-messages').lastElementChild.textContent.includes('中文首段'));
    assert.deepEqual(await page.evaluate(() => {
      const log = document.querySelector('#ai-messages');
      return [log.firstElementChild === window.previousReply, log.lastElementChild === window.streamingReply, log.scrollTop];
    }), [true, true, 80]);
    await page.evaluate(() => {
      window.partialParagraph = window.streamingReply.querySelector('.ai-message-content p');
      window.partialText = window.partialParagraph.firstChild;
    });
    await push(0, '{"text":"，第二"}\n');
    await page.waitForFunction(() => window.streamingReply.textContent.includes('，第二'));
    assert(await page.evaluate(() => window.streamingReply.querySelector('p') === window.partialParagraph && window.partialParagraph.firstChild === window.partialText));
    await page.click('#collapse-assistant');
    await push(0, '{"text":"段。"}\n{"sources":[{"title":"测试来源","url":"https://example.org/"}]}\n{"done":true}', true);
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled);
    assert.equal(await page.$eval('#workspace-assistant', el => el.inert), true);
    await page.click('#nav-chat');
    assert.match(await page.$eval('#ai-messages', el => el.textContent), /中文首段，第二段。/);
    await page.waitForFunction(() => document.querySelector('.ai-source-status')?.textContent.includes('可能支持'));
    const webSources = '.ai-reply-sources';
    assert.equal(await page.$eval(webSources + ' > summary', el => el.textContent), '资料来源 · 1 条');
    assert.equal(await page.$eval(webSources, el => el.open), false);
    assert.equal(await page.$eval('.ai-source-list', el => el.checkVisibility()), false);
    await page.focus(webSources + ' > summary');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ai-source-list .ai-source-status', { visible:true });
    assert.equal(await page.$eval('.ai-source-list a', el => el.href), 'https://example.org/');
    await page.click('.ai-source-list summary');
    await page.waitForSelector('.ai-source-list textarea', { visible:true });
    await page.focus(webSources + ' > summary');
    await page.keyboard.press('Space');
    assert.equal(await page.$eval(webSources, el => el.open), false);
    assert.equal(await page.$eval('.ai-source-list textarea', el => el.checkVisibility()), false);
    await page.click('#ai-web');
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '下一问');

    stage = '测试第二轮发送和停止';
    await page.click('.send-button');
    await waitForChats(2);
    await push(1, '{"text":"已输出片段"}\n');
    await page.waitForFunction(() => document.querySelector('#ai-messages').lastElementChild.textContent.includes('已输出片段'));
    await page.click('#ai-stop');
    await page.waitForFunction(() => document.querySelector('.ai-interruption')?.textContent.includes('已停止生成'));
    stage = '测试流式回复跨项目、新建向导和编辑入口';
    await page.type('#assistant-draft', '第三问');
    await page.click('.send-button');
    await waitForChats(3);
    assert(!(await page.evaluate(() => window.chatRequests[2].body.messages.some(message => ['下一问', '已输出片段'].includes(message.content)))));
    await push(2, '{"text":"跨项目回复开头"}\n');
    await page.select('#projects', 'q');
    await page.click('#nav-new');
    await page.click('#nav-create-document');
    await page.waitForFunction(() => document.querySelector('#ai-messages').textContent.includes('跨项目回复开头'));
    await page.waitForFunction(() => document.activeElement.id === 'editor');
    assert.equal(await page.evaluate(() => window.chatRequests[2].signal.aborted), false);
    await push(2, '{"text":"，结尾继续完成。"}\n{"done":true}\n', true);
    await page.waitForFunction(() => document.querySelector('#ai-messages').textContent.includes('跨项目回复开头，结尾继续完成。'));
    await page.select('#projects', 'p');

    stage = '测试超时后由用户恢复提问';
    await page.type('#assistant-draft', '错误后恢复');
    await page.click('.send-button');
    await waitForChats(4);
    await push(3, '{"error":"请求超时。"}\n', true);
    const recover = '.ai-message.assistant:last-child .ai-recover-question';
    await page.waitForSelector(recover);
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '');
    await page.type('#assistant-draft', '下一条草稿');
    await page.click(recover);
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '下一条草稿');
    await page.$eval('#assistant-draft', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click(recover);
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '错误后恢复');

    stage = '测试新建保留输入，并可找回旧独立对话';
    await page.click('#nav-new');
    await page.click('#nav-plan-document');
    await page.waitForSelector('.writing-planner', { visible: true });
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '错误后恢复');
    await page.click('.planner-footer [data-close]');
    await page.select('#ai-conversation', '__independent__');
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '独立对话的草稿');
    await page.select('#ai-conversation', 'p');
    await page.select('#projects', 'q');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.click('#nav-chat');
    assert.equal(await page.$eval('#ai-conversation', el => el.value), 'p');
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '错误后恢复');
    assert.match(await page.$eval('#ai-messages', el => el.textContent), /跨项目回复开头，结尾继续完成/);

    stage = '测试移动面板';
    await page.setViewport({ width: 375, height: 800 });
    await page.waitForFunction(() => document.querySelector('#workspace-assistant').inert);
    await page.click('#mobile-nav');
    await page.click('#nav-new');
    assert(await page.$eval('#new-actions', menu => {
      const box=menu.getBoundingClientRect();
      return menu.matches(':popover-open')&&box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight;
    }));
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('#mobile-nav', el => el.getAttribute('aria-expanded')), 'true');
    await page.keyboard.press('Escape');
    await page.click('#mobile-assistant');
    await page.waitForFunction(() => document.activeElement.id === 'assistant-draft');
    assert.match(await page.$eval('#ai-messages', el => el.textContent), /已输出片段/);
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('#workspace-assistant', el => el.inert), true);
    assert.equal(await page.$eval('#mobile-assistant', el => el.getAttribute('aria-expanded')), 'false');

    stage = '测试无文档聊天入口';
    await page.setViewport({ width: 1440, height: 900 });
    await page.evaluate(seed => localStorage.setItem('zhixu-workspace-v1', JSON.stringify({ ...seed, current: '', projects: [] })), seed);
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await page.$eval('#workspace-assistant', el => el.inert), true);
    await page.click('#explore-chat');
    await page.waitForFunction(() => document.activeElement.id === 'assistant-draft');

    stage = '测试默认对话和靠右排版';
    assert.equal(await page.$('#ai-wanfang'), null);
    assert.equal(await page.$eval('#ai-web', el => el.textContent.trim()), '网络');
    await page.type('#assistant-draft', '黎曼猜想');
    await page.click('.send-button');
    await waitForChats(1);
    let request = await page.evaluate(() => ({ steps: window.chatSteps, body: window.chatRequests[0].body }));
    assert.deepEqual(request.steps, ['chat']);
    assert.equal(request.body.harness, 'pi');
    assert.equal(request.body.webSearch, false);
    assert.equal(request.body.messages.at(-1).content, '黎曼猜想');
    const liveReply='.ai-message.assistant:last-child .ai-message-content';
    await push(0,JSON.stringify({text:'简介。\n\n##'})+'\n');
    await page.waitForFunction(selector=>document.querySelector(selector)?.innerText==='简介。',{},liveReply);
    await push(0,JSON.stringify({text:' 核心内容\n\n- **第一点'})+'\n');
    await page.waitForFunction(selector=>document.querySelector(selector)?.textContent.includes('第一点'),{},liveReply);
    assert(!await page.$eval(liveReply,el=>el.textContent.includes('**')));
    await push(0,JSON.stringify({text:'**：内容\n- 第二点\n\n1. 第一项\n2. 第二项\n\n公式 2*3，代码 `a*b`，字面 \\*'})+'\n');
    await page.waitForFunction(selector=>document.querySelector(selector)?.textContent.includes('公式 2*3，代码 a*b，字面 *'),{},liveReply);
    assert.equal(await page.$eval(liveReply+' strong',el=>el.textContent),'第一点');
    const lastChunk='\n\n<img src=x onerror="window.badMarkup=true">';
    await push(0,JSON.stringify({text:lastChunk})+'\n{"done":true}\n',true);
    await page.waitForSelector('.ai-message.assistant:last-child .ai-message-actions');
    const layout = await page.evaluate(() => {
      const user = document.querySelector('.ai-message.user');
      const content = document.querySelector('.ai-message.assistant .ai-message-content');
      const log = user.parentElement.getBoundingClientRect();
      return {
        anchoredRight: log.right - user.getBoundingClientRect().right < 20 && user.getBoundingClientRect().left > content.getBoundingClientRect().left + 80,
        background: getComputedStyle(user).backgroundColor,
        heading: content.querySelector('h2')?.textContent,
        bullets: content.querySelectorAll('ul > li').length,
        numbered: content.querySelectorAll('ol > li').length,
        bold: content.querySelector('strong')?.textContent,
        unsafeMarkup: Boolean(content.querySelector('img') || window.badMarkup),
      };
    });
    assert(layout.anchoredRight);
    assert.equal(layout.background, 'rgba(0, 0, 0, 0)');
    assert.deepEqual([layout.heading, layout.bullets, layout.numbered, layout.bold, layout.unsafeMarkup], ['核心内容', 2, 2, '第一点', false]);

    stage = '测试从图书馆检索并选用万方题录';
    await page.click('[data-chip=library]');
    await page.type('.ai-library-search input', '黎曼猜想');
    assert.deepEqual(await page.evaluate(() => window.chatSteps), ['chat']);
    await page.click('.ai-library-search button');
    await page.waitForFunction(() => document.querySelector('.ai-context-choices').textContent.includes('黎曼猜想测试文献'));
    await page.click('.ai-context-choices label:first-of-type input[type=checkbox]');
    await page.type('#assistant-draft', '用所选论文解释');
    await page.click('.send-button');
    await waitForChats(2);
    request = await page.evaluate(() => ({ steps: window.chatSteps, body: window.chatRequests[1].body }));
    assert.deepEqual(request.steps, ['chat', '黎曼猜想', 'chat']);
    assert.equal(request.body.webSearch, false);
    assert.match(request.body.messages.at(-1).content, /用户选定的图书馆资料.*\n文献1.*测试用摘要/);
    assert(!request.body.messages.at(-1).content.includes('未选万方条目'));
    await push(1, '{"text":"所选文献摘要 [文献1]。"}\n{"done":true}\n', true);
    await page.waitForFunction(() => document.querySelector('.ai-reply-sources > summary')?.textContent === '资料来源 · 1 条');
    assert.equal(await page.$eval('.ai-reply-sources', el => el.open), false);
    await page.click('.ai-reply-sources > summary');
    assert.match(await page.$eval('.ai-literature li', el => el.innerText), /万方.*测试作者.*测试用摘要/s);
    await page.click('.ai-reply-sources > summary');
    assert.equal(await page.$eval('.ai-literature li', el => el.checkVisibility()), false);

    stage = '测试网络独立开关';
    await page.click('#ai-web');
    await page.type('#assistant-draft', '也查网页');
    await page.click('.send-button');
    await waitForChats(3);
    request = await page.evaluate(() => ({ steps: window.chatSteps, body: window.chatRequests[2].body }));
    assert.deepEqual(request.steps, ['chat', '黎曼猜想', 'chat', 'chat']);
    assert.equal(request.body.webSearch, true);
    assert.match(request.body.messages.at(-1).content, /测试用摘要/);
    await push(2, '{"text":"已整理。"}\n{"sources":[]}\n{"done":true}\n', true);
    await page.waitForFunction(() => document.querySelector('#ai-messages').lastElementChild.textContent.includes('未返回可核对的来源'));

    stage = '测试加号、文件和图片选择、语音位置及回填';
    await page.click('#ai-web');
    await page.click('[data-chip=library]');
    const placement = await page.evaluate(() => {
      const add = document.querySelector('#ai-composer-add'), mic = document.querySelector('#ai-dictation'), send = document.querySelector('.send-button');
      return {
        order: add.getBoundingClientRect().left < mic.getBoundingClientRect().left && mic.getBoundingClientRect().right <= send.getBoundingClientRect().left,
        plusStroke: getComputedStyle(add.querySelector('svg')).stroke,
        micText: mic.textContent.trim(), chips: [...document.querySelectorAll('.context-chips button')].map(button => button.textContent.trim()),
      };
    });
    assert(placement.order && placement.plusStroke !== 'none');
    assert.equal(placement.micText, '');
    assert.deepEqual(placement.chips.map(label => label.replace(/^▤\s*/, '')), ['网络', '图书馆', '文档']);
    await page.click('#ai-composer-add');
    await page.waitForSelector('#ai-add-options', { visible: true });
    assert.equal(await page.$eval('#ai-composer-add', el => el.getAttribute('aria-expanded')), 'true');
    await page.keyboard.press('Escape');
    assert(await page.$eval('#ai-add-options', el => el.hidden));
    for (const button of ['#ai-add-attachment', '#ai-add-image']) {
      await page.click('#ai-composer-add');
      const chooser = page.waitForFileChooser();
      await page.click(button);
      await (await chooser).cancel();
      assert(await page.$eval('#ai-add-options', el => el.hidden));
    }
    await page.evaluate(() => {
      const input = document.querySelector('#ai-attachment-input'), files = new DataTransfer();
      files.items.add(new File(['随聊天发送的摘录'], '材料.md'));
      files.items.add(new File(['已移除的文字'], '移除.txt'));
      input.files = files.files;
      input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled && document.querySelectorAll('#ai-attachment-list li').length === 2);
    await page.click('#ai-attachment-list li:last-child button');
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 64, 64);
      const png = await new Promise(resolve => canvas.toBlob(resolve));
      const files = new DataTransfer(), input = document.querySelector('#ai-image-input');
      files.items.add(new File([png], 'example.png', { type: 'image/png' }));
      input.files = files.files;
      input.dispatchEvent(new Event('change'));
    });
    await page.waitForSelector('#ai-attachment-list img', { visible: true });
    await page.type('#assistant-draft', '原有草稿');
    await page.evaluate(() => {
      const schedule = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) => {
        if (window.voiceRecorder?.state === 'recording') {
          window.voiceTimeout = delay;
          window.setTimeout = schedule;
          delay = Math.max(0, delay - 61000);
        }
        return schedule(callback, delay, ...args);
      };
    });
    await page.click('#ai-dictation');
    await page.waitForFunction(() => document.querySelector('#ai-dictation').getAttribute('aria-pressed') === 'true');
    assert((await page.evaluate(() => window.voiceTimeout)) > 61000);
    assert.equal(await page.evaluate(() => window.voiceRequests.length), 0);
    await page.click('#ai-dictation');
    await page.waitForFunction(() => document.querySelector('#ai-input-status').textContent.includes('录音已保留'));
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '原有草稿');
    assert(await page.$eval('#ai-input-status + button', el => !el.hidden));
    await page.click('#ai-dictation');
    await page.waitForFunction(() => document.querySelector('#assistant-draft').value.includes('这是转写结果。'));
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '原有草稿\n这是转写结果。');
    assert.equal(await page.evaluate(() => window.chatRequests.length), 3);
    const [failedVoice, retriedVoice] = await page.evaluate(() => window.voiceRequests);
    assert.equal(failedVoice.mime, 'audio/webm');
    assert.deepEqual(retriedVoice, failedVoice);
    assert(await page.evaluate(() => window.stoppedTracks > 0));
    await page.click('#ai-dictation');
    await page.waitForFunction(() => window.voiceRecorder.state === 'recording');
    await page.evaluate(() => {
      window.voiceRecorder.onerror();
      window.voiceRecorder.stop();
    });
    await page.waitForFunction(() => document.querySelector('#ai-input-status').textContent.includes('录音意外中断。转写已填入'));
    assert.equal(await page.$eval('#assistant-draft', el => el.value), '原有草稿\n这是转写结果。\n这是转写结果。');
    await page.click('#ai-dictation');
    await page.waitForFunction(() => window.voiceRecorder.state === 'recording');
    await page.click('#collapse-assistant');
    await page.waitForFunction(() => document.querySelector('#ai-input-status').textContent.includes('收起面板时已结束录音'));
    assert.equal(await page.evaluate(() => window.voiceRequests.length), 3);
    await page.click('#expand-assistant');
    await page.click('#ai-input-status + button');
    assert.equal(await page.$eval('#ai-input-status', el => el.textContent), '录音已丢弃。');
    await page.click('.send-button');
    await waitForChats(4);
    const attached = await page.evaluate(() => window.chatRequests[3].body.messages.at(-1).content);
    assert.match(attached, /材料\.md.*随聊天发送的摘录/);
    assert(!attached.includes('已移除的文字'));
    assert.match(attached, /example\.png/);
    const image = await page.evaluate(() => window.chatRequests[3].body.images[0]);
    assert.equal(image.mime, 'image/png');
    assert.match(image.data, /^iVBORw0KGgo/);
    await push(3, '{"text":"收到附件。"}\n{"done":true}\n', true);
    await page.waitForFunction(() => document.querySelector('#ai-attachment-list').hidden);
    assert.deepEqual(await page.$$eval('.ai-message.assistant:last-child .ai-message-actions button', els => els.map(el => el.textContent)), ['插入正文']);

    stage = '测试在聊天中自动检索万方并保存正文引文';
    await page.evaluate(seed => localStorage.setItem('zhixu-workspace-v1', JSON.stringify(seed)), seed);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.click('#nav-chat');
    await page.click('[data-chip=library]');
    await page.type('#assistant-draft', '黎曼猜想');
    await page.click('.send-button');
    await waitForChats(1);
    assert.deepEqual(await page.evaluate(() => window.chatSteps), ['黎曼猜想', 'chat']);
    await push(0, JSON.stringify({text:'## 摘要\n\n本段概述研写目标。\n\n## 引言\n\n支持的论述 [文献1]。来源编号有误 [文献7]。'})+'\n{"done":true}\n', true);
    const reply = '.ai-message.assistant:last-child';
    const citation = reply + ' [data-chat-citation]';
    const preview = '.chat-reference-preview:popover-open';
    await page.waitForSelector(citation, { visible: true });
    assert.equal(await page.$$eval(reply + ' .chat-unresolved-citation', nodes => nodes.length), 1);
    await page.hover(citation);
    await page.waitForSelector(preview, { visible: true });
    assert.match(await page.$eval(preview, el => el.textContent), /黎曼猜想测试文献.*万方数据库.*测试用摘要/);
    await page.mouse.move(0, 0);
    await page.waitForSelector(preview, { hidden: true });
    await page.click(citation);
    await page.mouse.move(0, 0);
    assert.match(await page.$eval(preview, el => el.textContent), /保存到图书馆.*打开出版页.*插入引用/);
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval(citation, el => el === document.activeElement), true);
    await page.click(reply + ' .chat-insert-reply');
    assert.equal(await page.$eval('#editor', el => el.textContent), '正文');
    const options = reply + ' .chat-insert-options .button';
    assert.deepEqual(await page.$$eval(options, elements => elements.map(el => el.textContent)),
      ['插入「摘要」','插入「引言」','插入整条回复']);
    await page.click(options + ':nth-of-type(1)');
    assert.match(await page.$eval('#editor', el => el.innerText), /摘要\s+本段概述研写目标/);
    assert.doesNotMatch(await page.$eval('#editor', el => el.innerText), /引言|支持的论述/);
    await page.click(reply + ' .chat-insert-reply');
    await page.click(options + ':nth-of-type(2)');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects[0]);
    assert.equal(stored.records[0].provider, 'wanfang');
    assert.match(stored.html, /支持的论述.*data-cite.*\[1\]/);
    assert.doesNotMatch(stored.html, /\[文献\d+\]/);
    assert.doesNotMatch(stored.html, /测试用摘要/);
    assert.match(await page.$eval('#references', el => el.textContent), /黎曼猜想测试文献/);

    stage = '测试找不到万方摘要时停在检索';
    await page.$eval('#assistant-draft', el => { el.value='无结果的主题'; });
    await page.click('.send-button');
    await page.waitForFunction(() => document.querySelector('.ai-message.assistant:last-child .ai-interruption')?.textContent.includes('未找到可用于佐证的万方摘要'));
    assert.equal(await page.evaluate(() => window.chatRequests.length), 1);
    assert.equal(await page.$('.ai-message.assistant:last-child .ai-message-actions'), null);

    stage = '测试长回复、刷新和连续追问';
    const longReply='图书馆服务用来测试长回复完整性。'.repeat(1500)+'独立尾码';
    await page.evaluate(() => {
      const oldTurns=Array.from({length:11},(_,index)=>[
        {role:'user',content:'较早的问题 '+index},
        {role:'assistant',content:'较早的回答。'.repeat(3000)}
      ]).flat();
      localStorage.setItem('zhixu-ai-chat-history-v1',JSON.stringify({p:oldTurns}));
    });
    await page.reload({waitUntil:'domcontentloaded'});
    await page.click('#nav-chat');
    await page.type('#assistant-draft','测试长回复');
    await page.click('.send-button');
    await waitForChats(1);
    await push(0,JSON.stringify({text:longReply.slice(0,10000)})+'\n');
    await push(0,JSON.stringify({text:longReply.slice(10000)})+'\n{"done":true,"finish":"stop"}\n',true);
    await page.waitForFunction(() => document.querySelector('.ai-message.assistant:last-child .ai-message-content')?.textContent.endsWith('独立尾码'));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.click('#nav-chat');
    assert.equal(await page.$eval('.ai-message.assistant:last-child .ai-message-content',el=>el.innerText),longReply);
    await page.type('#assistant-draft','继续追问');
    await page.click('.send-button');
    await waitForChats(1);
    const context=await page.evaluate(()=>window.chatRequests[0].body.messages);
    assert(context.length<=CHAT_LIMITS.messages);
    assert(context.reduce((sum,message)=>sum+message.content.length,0)<=CHAT_LIMITS.conversationChars);
    assert.equal(context.at(-2).content,longReply);
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-ai-chat-history-v1')).p);
    assert.equal(saved[0].content,'较早的问题 0');

    stage = '测试网页编号绑定来源并插入正文';
    await push(0,'{"text":"继续回答。"}\n{"done":true,"finish":"stop"}\n',true);
    await page.waitForFunction(()=>!document.querySelector('.send-button').disabled);
    await page.click('#ai-web');
    await page.type('#assistant-draft','查找公开网页');
    await page.click('.send-button');
    await waitForChats(2);
    assert.equal(await page.evaluate(()=>window.chatRequests[1].body.webQuery),'查找公开网页');
    await push(1,[
      {text:'网页证据支持这个论点 [网页1]。\n\n这一段不插入。'},
      {sources:[{url:'https://example.org/source',title:'测试网页来源',snippet:'可核对的网页检索摘要'}]},
      {done:true,finish:'stop'}
    ].map(event=>JSON.stringify(event)).join('\n')+'\n',true);
    await page.waitForSelector(reply + ' [data-chat-citation]',{visible:true});
    await page.click(citation);
    assert.match(await page.$eval(preview,el=>el.textContent),/测试网页来源.*可核对的网页检索摘要/);
    assert.equal(await page.$eval(preview+' a',el=>el.href),'https://example.org/source');
    await page.keyboard.press('Escape');
    await page.$eval(reply + ' .ai-message-content p',el=>{
      const range=document.createRange();
      range.selectNodeContents(el);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    await page.waitForFunction(selector=>document.querySelector(selector)?.textContent==='插入所选正文',{},reply+' .chat-insert-reply');
    await page.click(reply + ' .chat-insert-reply');
    assert.match(await page.$eval('#references',el=>el.textContent),/测试网页来源.*https:\/\/example\.org\/source/);
    assert.doesNotMatch(await page.$eval('#editor',el=>el.innerText),/这一段不插入/);
    assert.deepEqual(errors, []);
    console.log('PASS 聊天显示、流式输出、会话状态、图书馆与网络独立开关、万方检索及正文引用');
  } catch (error) {
    const state = await page?.evaluate(() => ({
      focus: document.activeElement?.id,
      panel: document.querySelector('#workspace')?.className,
      status: document.querySelector('#ai-status')?.textContent,
    })).catch(() => null);
    throw Error(`${stage}失败。${JSON.stringify(state)}`, { cause: error });
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
