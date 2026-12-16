const assert = require('node:assert/strict');
const {launch} = require('puppeteer-core');

async function verify() {
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: true,
    pipe: true,
    args: ['--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({width:1440, height:900});
    const errors = [];
    const requests = [];
    let reply = '';
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (!request.url().endsWith('/api/ai/chat')) return request.continue();
      requests.push(JSON.parse(request.postData()).messages[0].content);
      return request.respond({status:200, contentType:'application/x-ndjson', body:JSON.stringify({text:reply}) + '\n{"done":true}'});
    });
    await page.goto(process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766/', {waitUntil:'networkidle0'});

    async function load(html) {
      const seed = await page.evaluateOnNewDocument(html => {
        const project = {id:'outline-test', title:'研究主题', html, records:[]};
        localStorage.setItem('zhixu-workspace-v1', JSON.stringify({completed:true, current:project.id, projects:[project]}));
      }, html);
      try {
        await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
        await page.reload({waitUntil:'networkidle0'});
      } finally {
        await page.removeScriptToEvaluateOnNewDocument(seed.identifier);
      }
    }

    async function generate(text) {
      reply = text;
      await page.click('#outline-generate');
      await page.waitForFunction(() => !document.getElementById('outline-insert').disabled);
    }

    const placement = () => page.$eval('#outline-placement', node => node.textContent);
    const documentHtml = () => page.$eval('#editor', node => node.innerHTML);
    const headings = () => page.$$eval('#editor :is(h1,h2,h3,h4,h5,h6)', nodes => nodes.map(node => [node.tagName, node.textContent]));
    const closeDialog = () => page.keyboard.press('Escape');

    const bodyTemplate = '<h2>摘要</h2><p>已有摘要</p><h2>引言</h2><p>已有引言</p><h2>第三章 正文论述</h2>' +
      '<p>已有正文</p><h3>已有小节</h3><p>已有小节正文</p><h2 data-chapter-prompt="收尾要求"><b>第四章 结论与展望</b></h2><p>已有结论</p>';
    await load(bodyTemplate);
    await page.click('[data-outline-index="4"]');
    await page.click('#outline-start');
    assert.match(await placement(), /正文论述.*下一级.*结论与展望/);
    await generate('### 1. 摘要\n（四）结论与展望\n1.1 证据组织\n- 证据组织\n### 2. 机制讨论');
    assert.match(requests.at(-1), /现有目录：[\s\S]*已有小节[\s\S]*只拟定「第三章 正文论述」下/);
    assert.doesNotMatch(requests.at(-1), /已有正文|已有小节正文|收尾要求/);
    assert.equal(await page.$eval('#outline-result', node => node.value), '证据组织\n机制讨论');
    assert.equal(await documentHtml(), bodyTemplate);
    await page.click('#outline-insert');
    assert.deepEqual(await headings(), [
      ['H2','摘要'], ['H2','引言'], ['H2','第三章 正文论述'], ['H3','已有小节'],
      ['H3','证据组织'], ['H3','机制讨论'], ['H2','第四章 结论与展望'],
    ]);
    assert.match(await documentHtml(), /<h2 data-chapter-prompt="收尾要求"><b>第四章 结论与展望<\/b><\/h2><p>已有结论<\/p>$/);
    const generatedHtml = await documentHtml();
    await page.click('[data-editor-command="undo"]');
    assert.equal(await documentHtml(), bodyTemplate);
    await page.click('[data-editor-command="redo"]');
    assert.equal(await documentHtml(), generatedHtml);
    await page.evaluate(() => window.ZhixuStorageEngine.flushIdbWrites());
    await page.reload({waitUntil:'networkidle0'});
    assert.equal(await documentHtml(), generatedHtml);

    const chapters = '<h1>研究主题</h1><h2>摘要</h2><h2>引言</h2><h2>研究方法</h2><p>已有方法</p>' +
      '<h2>结果与分析</h2><p>已有分析</p><h2>研究结论与未来展望</h2><p>已有结论</p><h2>参考文献</h2>';
    await load(chapters);
    await page.click('#outline-start');
    assert.match(await placement(), /章节层级.*研究结论与未来展望/);
    await generate('综合讨论');
    await page.click('#outline-insert');
    assert.deepEqual((await headings()).slice(-4), [
      ['H2','结果与分析'], ['H2','综合讨论'], ['H2','研究结论与未来展望'], ['H2','参考文献'],
    ]);

    await load(chapters);
    await page.click('[data-outline-index="3"]');
    await page.click('#outline-start');
    assert.match(await placement(), /研究方法.*下一级.*结果与分析/);
    await generate('编码过程');
    const alternate = await page.$eval('#outline-target', select => Array.from(select.options).find(option => option.textContent.includes('结果与分析')).value);
    await page.select('#outline-target', alternate);
    assert.equal(await page.$eval('#outline-insert', node => node.disabled), true);
    await generate('样本特征');
    await page.click('#outline-insert');
    assert.deepEqual((await headings()).slice(-4), [
      ['H2','结果与分析'], ['H3','样本特征'], ['H2','研究结论与未来展望'], ['H2','参考文献'],
    ]);

    await load('');
    await page.click('#outline-start');
    await generate('摘要\n引言\n研究设计\n结论');
    await page.click('#outline-insert');
    assert.deepEqual(await headings(), [['H2','摘要'], ['H2','引言'], ['H2','研究设计'], ['H2','结论']]);

    await load(bodyTemplate);
    await page.click('#outline-start');
    await generate('跨案例比较');
    await page.$eval('#editor', editor => { editor.querySelector('h2').textContent = '中文摘要'; });
    await page.click('#outline-insert');
    assert.match(await page.$eval('#outline-status', node => node.textContent), /文档结构已更新/);
    assert.doesNotMatch(await documentHtml(), /跨案例比较/);
    await closeDialog();
    assert.deepEqual(errors, []);
    console.log('PASS 模板正文内插、结论前回退、当前章节、更改位置、去重、撤销与重做、刷新和过期预览。');
  } finally {
    await browser.close();
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
