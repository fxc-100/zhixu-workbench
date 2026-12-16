'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { launch } = require('puppeteer-core');
const base = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

async function verify() {
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    const pageErrors = [], consoleErrors = [], prompts = [], pdfRequests = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('console', item => { if (item.type() === 'error') consoleErrors.push(item.text()); });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) { void request.continue(); return; }
      let data = { ok: true, records: [], items: [], categories: [] };
      if (url.pathname === '/api/ai/status') data = { ...data, configured: true, defaultConfigured: true };
      if (url.pathname === '/api/library/chunks') {
        pdfRequests.push(url.searchParams.get('assetId'));
        data.chunks = [];
      }
      if (url.pathname === '/api/ai/chat') {
        const input = JSON.parse(request.postData());
        prompts.push(input);
        const text = input.workflowRole === 'review' ? '可保留：分类。[资料1]\n应修正：注明材料性质。\n待确认：观察范围。'
          : '### 课堂反馈工作流稿件\n\n**分类观察** [资料1]。<script>window.__badWorkflowMarkup=true</script>';
        void request.respond({ status: 200, contentType: 'application/x-ndjson', body: [
          JSON.stringify({ text }),
          JSON.stringify({ done: true, finish: 'stop' }),
        ].join('\n') });
      } else void request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.evaluateOnNewDocument(() => {
      if (window !== top || localStorage.getItem('zhixu-workspace-v1')) return;
      const paper = { id: 'paper-a', title: '课堂反馈观察', attachments: [{ id: 'attachment-a', type: 'application/pdf' }] };
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        current: 'draft-a', completed: true, preferences: { paper: 'white' },
        projects: [{ id: 'draft-a', title: '课堂反馈研究', html: '<h2>方法</h2><p>原方法。</p><h2>结果</h2><p>原结果。</p>', records: [paper] }],
        library: [paper], snapshots: {},
      }));
    });
    await page.goto(base, { waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      const pdf = await (await fetch('/reading-sample.pdf')).blob();
      await window.ZhixuStore.FileStore.put('attachment-a', new File([pdf], '阅读样例.pdf', { type: 'application/pdf' }));
    });
    await page.click('.topbar-workflow');
    const handle = await page.waitForSelector('#chat-workflow-frame', { visible: true });
    const frame = await handle.contentFrame();
    await frame.waitForFunction(() => document.querySelector('.runner-heading')?.textContent.includes('课堂反馈研究'));
    await frame.click('.runner-tile');
    await frame.waitForFunction(() => document.querySelector('.runner-heading h1')?.textContent === '文献综述全流程');
    assert.match(await frame.$eval('[data-runner-type="task"] textarea', element => element.value), /课堂反馈研究[\s\S]*方法/);
    await frame.click('[data-runner-type="outline"] .runner-pause input');
    await frame.click('#run-graph');
    await frame.waitForFunction(() => document.querySelector('.runner-status').textContent.startsWith('待确认'));
    await frame.click('#view-canvas');
    assert.equal(await frame.$eval('#canvas', element => element.hidden), false);
    await frame.click('#view-runner');
    const outline = '[data-runner-type="outline"]';
    await frame.$eval(outline, element => [...element.querySelectorAll('button')].find(button => button.textContent === '修改输出').click());
    await frame.locator(outline + ' .runner-revision textarea').fill('人工核准提纲：对比解释反馈与纠正反馈 [资料1]。');
    await frame.$eval(outline, element => [...element.querySelectorAll('button')].find(button => button.textContent === '保存修改').click());
    await frame.click('.runner-heading .runner-actions .primary');
    await frame.waitForFunction(() => document.querySelector('.runner-status').textContent.startsWith('完成'));
    assert.ok(prompts.some(input => input.workflowRole === 'delivery' && input.messages[0].content.includes('人工核准提纲')));
    assert.ok(prompts.some(input => input.workflowRole === 'read' && /原文切片：[^\n]*Retrieval Practice/i.test(input.messages[0].content)));
    assert.ok(prompts.some(input => input.workflowRole === 'delivery' && /原文切片：[^\n]*Retrieval Practice/i.test(input.messages[0].content)));
    assert.deepEqual(pdfRequests, ['attachment-a']);
    assert.equal(await frame.$('[data-runner-type="preview"] .runner-markdown script'), null);
    assert.equal(await frame.evaluate(() => window.__badWorkflowMarkup), undefined);
    await frame.$eval('[data-runner-type="preview"]', element => [...element.querySelectorAll('button')].find(button => button.textContent === '写入正文').click());
    await frame.waitForSelector('.runner-dialog[open]');
    await frame.click('.runner-dialog button[type="submit"]');
    await page.waitForFunction(() => document.getElementById('editor').textContent.includes('课堂反馈工作流稿件'));
    await page.waitForFunction(async () => {
      const snapshot = window.workbenchChatState().snapshots['draft-a']?.[0];
      return snapshot && (await window.ZhixuStore.SnapshotStore.get(snapshot.coldId))?.html?.includes('原方法');
    });
    for (const theme of ['warm', 'dark', 'white']) {
      await frame.click('.wordmark');
      await page.waitForFunction(() => document.getElementById('chat-workflow-frame').hidden);
      await page.click('#topbar-theme');
      await page.click('#nav-workflow');
      await frame.waitForFunction(value => document.documentElement.dataset.paper === value, {}, theme);
      assert.equal(await frame.$eval('.runner-status', element => element.textContent.startsWith('完成')), true);
    }
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(consoleErrors, []);
    console.log('PASS 嵌入入口→本地 PDF 原文→任务运行→暂停修订→画布切换→当前章节写回与快照→三主题；0 console errors / 0 page errors');
  } finally {
    await browser.close();
  }
}

verify().then(() => {
  const pi = spawnSync(process.execPath, [path.join(__dirname, 'verify-pi-chat.cjs')], {
    env: { ...process.env, AI_QUOTA_ENABLED: '0', WORKBENCH_DISABLE_LOCAL_INTEGRATIONS: '1' },
    stdio: 'inherit',
    timeout: 90_000,
  });
  if (pi.error) throw pi.error;
  assert.equal(pi.status, 0, 'Pi 聊天接口与角色路由回归');
}).catch(error => { console.error(error); process.exitCode = 1; });
