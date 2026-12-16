/* 阶段4回归：AI 写作流深化——审阅意见 AI 改写按钮、差异预览、人工确认后应用 */
const { launch } = require('puppeteer-core');
const assert = require('node:assert/strict');
const BASE = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

(async () => {
  let browser;
  try {
    browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(BASE, { waitUntil: 'networkidle0' });

    // 注入带 paperReview 的项目（含可定位的原文）
    await page.evaluate(() => {
      const state = {
        completed: true, profile: { role: '研究生', stage: '' }, current: 'p1',
        projects: [{
          id: 'p1', title: '审阅测试文稿', prompt: '', style: 'GB/T 7714', layout: 'generic',
          html: '<p>本研究采用问卷调查方法收集数据，样本量较小，结论的普适性有限。</p>',
          records: [], snapshots: {},
          paperReview: {
            id: 'rev1', source: { name: 'test' },
            findings: [{ id: 'f1', category: '研究方法', reason: '样本量描述不清', anchor: { quote: '样本量较小', unique: true }, suggestion: '请补充具体样本数量与来源' }],
            summary: [], completed: {}
          }
        }],
        library: [], categories: [{ id: 'uncategorized', name: '未分类' }], trash: []
      };
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify(state));
    });
    await page.reload({ waitUntil: 'networkidle0' });

    // 1. ai-bridge 模块加载
    const bridgeOk = await page.evaluate(() => typeof window.ZhixuAIBridge?.chat === 'function');
    assert.equal(bridgeOk, true, 'AI 桥未加载');
    console.log('PASS 1 AI 桥模块加载');

    // 2. 打开审阅面板，确认 AI 改写按钮出现
    await page.waitForSelector('#toggle-paper-review:not([hidden])', { timeout: 5000 });
    await page.click('#toggle-paper-review');
    await page.waitForSelector('[data-review-action="ai-rewrite"]', { timeout: 5000 });
    console.log('PASS 2 审阅意见出现 AI 改写按钮');

    // 3. mock AI 返回，点击改写，确认差异预览出现
    await page.evaluate(() => { window.ZhixuAIBridge.chat = async () => '本研究通过问卷调查收集数据，样本量为300份，结论的适用范围需谨慎解读。'; });
    await page.evaluate(() => document.querySelector('[data-review-action="ai-rewrite"]').click());
    await page.waitForSelector('#review-rewrite-apply', { timeout: 10000 });
    const preview = await page.evaluate(() => ({
      original: document.querySelector('.review-rewrite-compare section:first-child blockquote')?.textContent,
      rewritten: document.querySelector('#review-rewrite-text')?.textContent,
    }));
    assert.equal(preview.original, '样本量较小');
    assert.match(preview.rewritten, /样本量为300份/);
    console.log('PASS 3 差异预览显示原文与改写草稿');

    // 4. 点击应用，确认正文被替换且 save() 持久化
    await page.evaluate(() => document.querySelector('#review-rewrite-apply').click());
    await new Promise(r => setTimeout(r, 300));
    const applied = await page.evaluate(() => {
      const editorText = document.querySelector('#editor').textContent;
      const saved = JSON.parse(localStorage.getItem('zhixu-workspace-v1'));
      return { editorText, savedHtml: saved.projects[0].html };
    });
    assert.match(applied.editorText, /样本量为300份/, '正文未应用改写');
    assert.match(applied.savedHtml, /样本量为300份/, '改写未持久化');
    console.log('PASS 4 改写应用到正文并持久化');

    assert.equal(errors.length, 0, errors.join('; '));
    console.log('\nPASS 阶段4全部验证通过，无页面异常');
  } catch (e) {
    console.error('FAIL', e.stack);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
