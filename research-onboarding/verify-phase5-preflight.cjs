const assert = require('node:assert/strict');
const { launch } = require('puppeteer-core');

async function verify() {
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: true,
    pipe: true,
    args: ['--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [], attachmentRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/library/assets/')) {
        const id = path.split('/').at(-1);
        attachmentRequests.push([id, request.method()]);
        if (id === 'remote') return request.respond({ status: 200, headers: { 'X-Parse-Status': 'stored' } });
        if (id === 'unavailable') return request.respond({ status: 503 });
        return request.respond({ status: 404 });
      }
      return request.continue();
    });

    const cite = (id, verify, attachment = '') => '<span contenteditable="false" data-cite="' + id +
      '" data-verify="' + verify + '" data-evidence-attachment="' + attachment + '">[1]</span>';
    const html = '<h2>第一章 引言</h2><p>自我调控学习、全局译名与 A/SRL2。</p>' +
      '<h4>缺少父标题的小节</h4><p>待进一步修改的句子。旧译名 SRL 的实验。' + cite('pending', 'pending') +
      '</p><h3>已有二级标题</h3><p>附件缺失' + cite('missing', 'checked', 'lost') +
      '；存在原文' + cite('hasfile', 'checked', 'local') + '；远程原文' + cite('remote', 'checked', 'remote') +
      '；服务不可用' + cite('unavailable', 'checked', 'unavailable') + '；删除题录' + cite('deleted', 'checked') + '。</p>';
    const records = [
      { id: 'pending', title: '待核对文献' },
      { id: 'missing', title: '附件缺失文献', attachments: [{ id: 'lost', name: 'lost.pdf' }] },
      { id: 'hasfile', title: '本机原文文献', attachments: [{ id: 'local', name: 'local.pdf' }] },
      { id: 'remote', title: '后端原文文献', attachments: [{ id: 'remote', name: 'remote.pdf' }] },
      { id: 'unavailable', title: '暂时无法访问的文献', attachments: [{ id: 'unavailable', name: 'unavailable.pdf' }] },
    ];
    const seed = {
      completed: true,
      profile: { role: '硕士研究生', stage: '初稿写作' },
      current: 'preflight',
      terms: [{ term: '自我调节学习', aliases: ['自我调控学习', 'SRL'] }, { term: '规范译名', aliases: ['全局译名'] }],
      projects: [{
        id: 'preflight', title: '定稿预检测试', html, layout: 'generic', style: 'GB/T 7714', records,
        terms: [{ term: '规范译名', aliases: ['旧译名'] }],
        paperReview: {
          id: 'review',
          completed: { done: true },
          findings: [
            { id: 'open', category: '论证完整性', reason: '解释为什么适用', anchor: { quote: '待进一步修改的句子。' } },
            { id: 'done', category: '已完成意见', anchor: { quote: '旧译名' } },
            { id: 'stale', category: '已移除段落', anchor: { quote: '源句已经删除' } },
          ],
        },
        writingFollowups: [{ section: '已有二级标题', label: '事实核对', detail: '核对区间' }],
      }],
    };
    await page.evaluateOnNewDocument(seed => {
      if (window.top === window) localStorage.setItem('zhixu-workspace-v1', JSON.stringify(seed));
    }, seed);
    await page.goto(process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766/', { waitUntil: 'networkidle0' });
    await page.evaluate(() => window.ZhixuStore.FileStore.put('local', new File(['fixture'], 'local.pdf', { type: 'application/pdf' })));
    const group = name => '[data-preflight-group="' + name + '"]';
    const groupText = name => page.$eval(group(name), node => node.textContent);
    const selected = () => page.evaluate(() => window.getSelection().toString());
    const waitForScan = () => page.waitForFunction(() => document.querySelector('#pre-submission-status')?.textContent === '已检查 5 项。');
    const open = async () => {
      await page.click('.document-menu summary');
      await page.click('#menu-pre-submission');
      await waitForScan();
    };
    const close = () => page.keyboard.press('Escape');
    const jump = async (name, label) => {
      const buttons = await page.$$(group(name) + ' [data-preflight-jump]');
      for (const button of buttons) {
        if ((await button.evaluate(node => node.getAttribute('aria-label'))).includes(label)) {
          await button.click();
          assert.equal(await page.$eval('#dialog', node => node.open), false);
          assert.equal(await page.evaluate(() => document.activeElement.id), 'editor');
          return;
        }
      }
      assert.fail('未找到定位入口 ' + label);
    };
    const manuscript = () => page.$eval('#editor', node => node.innerHTML);
    const before = await manuscript();
    await open();
    assert.equal((await page.$$('[data-preflight-group]')).length, 5);
    assert.match(await groupText('outline'), /缺少父标题的小节.*缺少上一级/);
    assert.match(await groupText('citations'), /待核对文献.*待核验.*附件缺失文献.*缺失原文附件.*暂时无法访问的文献.*暂时无法确认.*题录缺失/);
    for (const title of ['本机原文文献', '后端原文文献']) {
      assert.ok((await groupText('citations')).includes(`${title}待核验定位正文`));
    }
    assert.match(await groupText('terms'), /自我调控学习 → 自我调节学习.*SRL → 自我调节学习.*旧译名 → 规范译名/);
    assert.doesNotMatch(await groupText('terms'), /全局译名 →/);
    assert.match(await groupText('review'), /论证完整性.*已移除段落.*无法唯一定位.*已有二级标题.*核对区间/);
    assert.doesNotMatch(await groupText('review'), /已完成意见/);
    assert.match(await groupText('layout'), /通用排版.*尚未应用学校排版/);
    assert.deepEqual(attachmentRequests.sort(), [['lost', 'HEAD'], ['remote', 'HEAD'], ['unavailable', 'HEAD']]);
    assert.equal(await manuscript(), before);
    console.log('PASS 1: 五类扫描、文档级术语、缺失题录和本地/服务端附件、已处理与失效审阅锚点');

    await jump('outline', '缺少父标题的小节');
    assert.equal(await selected(), '缺少父标题的小节');
    await open();
    await jump('citations', '附件缺失文献');
    assert.equal(await page.evaluate(() => getSelection().anchorNode.dataset.cite), 'missing');
    await open();
    await jump('terms', 'SRL →');
    assert.match(await selected(), /旧译名 SRL 的实验/);
    await open();
    await jump('review', '论证完整性');
    assert.equal(await selected(), '待进一步修改的句子。');
    await open();
    await jump('review', '文末待办');
    assert.equal(await selected(), '已有二级标题');
    assert.equal(await manuscript(), before);
    console.log('PASS 2: 目录、引用、术语、审阅与待办定位后正文保持原样');

    await open();
    await jump('layout', '尚未应用学校排版');
    assert.equal(await selected(), '第一章 引言');
    await open();
    await page.click('#pre-submission-layout-settings');
    await page.select('#layout-edit', 'hnu');
    await page.click('#confirm-name');
    await open();
    assert.match(await groupText('layout'), /未发现问题.*湖南科技大学学位论文.*1.25 倍行距/);
    await page.$eval('#editor h4', heading => {
      const replacement = document.createElement('h3');
      replacement.textContent = heading.textContent;
      heading.replaceWith(replacement);
      replacement.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#pre-submission-refresh');
    await waitForScan();
    assert.match(await groupText('outline'), /未发现问题/);
    await close();
    await page.setViewport({ width: 390, height: 844 });
    await open();
    const fits = await page.$eval('#dialog', node => node.scrollWidth <= node.clientWidth);
    assert.ok(fits, '窄屏弹窗不应横向溢出');
    assert.deepEqual(errors, []);
    console.log('PASS 3: 排版设置、正文修改与复查、窄屏入口（0 pageErrors）');
  } finally {
    await browser.close();
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
