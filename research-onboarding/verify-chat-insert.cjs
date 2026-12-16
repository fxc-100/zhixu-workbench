const assert = require('node:assert/strict');
const { launch } = require('puppeteer-core');

const url = 'http://127.0.0.1:8766/';
const firstReply = '.ai-message.assistant:first-child';
const secondReply = '.ai-message.assistant:nth-child(2)';
const insert = ' .chat-insert-reply';
const preview = '.chat-reference-preview:popover-open';

(async () => {
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: true, args: ['--no-sandbox'], pipe: true,
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({width:1440,height:900});
    await page.goto(url, {waitUntil:'networkidle0'});
    await page.evaluate(() => {
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed:true, profile:{}, current:'p', library:[], trash:[],
        projects:[{id:'p',title:'隔离文档',html:'<p>前文后文</p>',records:[]}],
      }));
      localStorage.setItem('zhixu-ai-chat-history-v1', JSON.stringify({
        p:[
          {role:'assistant',content:'这里是重点内容。'},
          {
            role:'assistant', content:'**摘要：** 概述。\n**引言：** 研究缘起 [文献1]。',
            literature:{records:[{title:'窄屏引用测试',author:'测试作者',year:'2026',source:'测试期刊',abstract:'摘要测试文字',doi:'10.1234/mobile'}]},
            sources:[{title:'窄屏网页来源',url:'https://example.org/mobile'}],
          },
        ],
        __independent__:[{role:'assistant',content:'独立聊天内容'}],
      }));
    });
    await page.reload({waitUntil:'networkidle0'});
    await page.click('#nav-chat');
    await page.evaluate(() => {
      const editor = document.querySelector('#editor');
      editor.focus();
      const caret = document.createRange();
      caret.setStart(editor.querySelector('p').firstChild, 2);
      caret.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(caret);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.$eval(firstReply + ' .ai-message-content p', paragraph => {
      const selected = document.createRange();
      selected.setStart(paragraph.firstChild, 3);
      selected.setEnd(paragraph.firstChild, 7);
      getSelection().removeAllRanges();
      getSelection().addRange(selected);
    });
    await page.waitForFunction(selector => document.querySelector(selector).textContent === '插入所选正文', {}, firstReply + insert);
    await page.focus(firstReply + insert);
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval('#editor', el => el.innerText), '前文重点内容后文');
    await page.reload({waitUntil:'networkidle0'});
    assert.equal(await page.$eval('#editor', el => el.innerText), '前文重点内容后文');

    await page.setViewport({width:375,height:812,isMobile:true,hasTouch:true});
    await page.tap('#mobile-assistant');
    const sources = secondReply + ' .ai-reply-sources';
    assert.equal(await page.$eval(sources + ' > summary', el => el.textContent), '资料来源 · 2 条');
    assert.equal(await page.$eval(sources, el => el.open), false);
    await page.tap(sources + ' > summary');
    await page.waitForSelector(sources + ' .ai-source-list .chat-source-trigger', {visible:true});
    assert.equal(await page.$eval(sources + ' .ai-literature .chat-source-trigger', el => el.textContent), '窄屏引用测试');
    await page.tap(sources + ' > summary');
    assert.equal(await page.$eval(sources, el => el.open), false);
    const cite = secondReply + ' [data-chat-citation]';
    await page.tap(cite);
    assert.match(await page.$eval(preview, el => el.textContent), /窄屏引用测试.*测试作者.*摘要测试文字/);
    const bounds = await page.$eval(preview, el => {
      const {left,top,right,bottom} = el.getBoundingClientRect();
      return {fits:left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight};
    });
    assert(bounds.fits);
    await page.tap(preview + ' .chat-reference-heading button');
    await page.tap(secondReply + insert);
    const options = secondReply + ' .chat-insert-options .button';
    assert.deepEqual(await page.$$eval(options, buttons => buttons.map(button => button.textContent)),
      ['插入「摘要」','插入「引言」','插入整条回复']);
    await page.tap(options + ':nth-of-type(2)');
    assert.match(await page.$eval('#editor', el => el.innerText), /引言：.*研究缘起/);
    assert.doesNotMatch(await page.$eval('#editor', el => el.innerText), /概述/);
    assert.match(await page.$eval('#references', el => el.textContent), /窄屏引用测试/);

    await page.setViewport({width:1440,height:900});
    await page.click('#nav-chat');
    await page.click(firstReply + insert);
    assert.doesNotMatch(await page.$eval('#editor', el => el.innerText), /这里是重点内容/);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.match(await page.$eval('#editor', el => el.innerText), /这里是重点内容/);

    await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('zhixu-workspace-v1'));
      state.current = '';
      state.projects = [];
      delete state.chatConversationId;
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify(state));
    });
    await page.reload({waitUntil:'networkidle0'});
    await page.click('#nav-chat');
    await page.click(firstReply + insert);
    assert.match(await page.$eval('#ai-status', el => el.textContent), /先打开文档/);
    assert.deepEqual(errors, []);
    console.log('PASS 键盘选区、光标插入、刷新持久化、窄屏触屏引用、章节插入及无文档保护');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
