const assert = require('node:assert/strict');
const { launch } = require('puppeteer-core');
const base = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

async function main() {
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/workflow-canvas.html', { waitUntil: 'networkidle0' });
    await page.evaluate(() => {
      const paper = { id: 'source-a', title: '课堂反馈语料', abstract: '采用分类观察。' };
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        current: 'current-draft', completed: true,
        projects: [{ id: 'current-draft', title: '课堂评价研究', html: '<h2>方法</h2><p>既有方法。</p><h2>结果</h2><p>既有结果。</p>', records: [paper] }],
        library: [paper], snapshots: {},
      }));
    });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.querySelector('.runner-heading').textContent.includes('课堂评价研究'));
    assert.equal(await page.$eval('#canvas', element => element.hidden), true);
    assert.equal(await page.$$eval('.runner-tile', elements => elements.length), 5);
    await page.evaluate(() => {
      window.__phaseThreeIdentity = { calls: [] };
      window.workbenchWorkflowLive.generate = async (role, prompt, signal, progress) => {
        window.__phaseThreeIdentity.calls.push({ role, prompt });
        await new Promise(resolve => setTimeout(resolve, 90));
        signal.throwIfAborted();
        const text = role === 'review' ? '可保留：分类观察。\n应修正：补充材料。\n待确认：样本细节。'
          : '### 工作流稿件\n\n**分类观察** [资料1]。';
        progress?.(text);
        return text;
      };
    });
    for (let index = 1; index < 5; index += 1) {
      await page.evaluate(i => {
        document.querySelector('.runner-templates').open = true;
        document.querySelectorAll('.runner-tile')[i].click();
      }, index);
      await page.waitForFunction(i => document.querySelector('.runner-heading h1').textContent === window.zhixuWorkflowGraph.templates[i].name, {}, index);
      await page.click('#run-graph');
      await page.waitForFunction(() => document.querySelector('.runner-status').textContent.startsWith('完成'));
    }
    await page.evaluate(() => {
      document.querySelector('.runner-templates').open = true;
      document.querySelector('.runner-tile').click();
    });
    await page.waitForFunction(() => document.querySelector('.runner-heading h1').textContent === '文献综述全流程');
    assert.match(await page.$eval('[data-runner-type="task"] textarea', el => el.value), /课堂评价研究[\s\S]*方法/);
    assert.equal(await page.$eval('[data-runner-type="library"] select', el => el.value), 'source-a');
    await page.click('[data-runner-type="outline"] input[type="checkbox"]');
    await page.click('#run-graph');
    const headBefore = await page.evaluate(() => window.__phaseThreeIdentity.calls.length);
    await page.click('#view-canvas');
    await page.waitForFunction(() => !document.querySelector('#canvas').hidden);
    await page.click('#view-runner');
    await page.waitForFunction(() => document.querySelector('.runner-status').textContent.startsWith('待确认'));
    assert.equal(await page.$eval('[data-runner-type="draft"]', el => el.dataset.state || ''), '');
    const paused = '[data-runner-type="outline"]';
    await page.$eval(paused, element => [...element.querySelectorAll('button')].find(button => button.textContent === '修改输出').click());
    await page.locator(paused + ' .runner-revision textarea').fill('作者修订的提纲保留课堂观察证据 [资料1]。');
    await page.$eval(paused, element => [...element.querySelectorAll('button')].find(button => button.textContent === '保存修改').click());
    await page.$eval('.runner-heading', element => [...element.querySelectorAll('button')].find(button => button.textContent === '确认并继续').click());
    await page.waitForFunction(() => document.querySelector('.runner-status').textContent.startsWith('完成'));
    assert.ok(await page.evaluate(before => window.__phaseThreeIdentity.calls.slice(before).some(call => call.role === 'delivery' && call.prompt.includes('作者修订的提纲')), headBefore));
    assert.equal(await page.$eval('[data-runner-type="evidence"]', el => el.dataset.state), 'cached');
    assert.ok(await page.$('[data-runner-type="preview"] .runner-markdown .workflow-citation'));
    await page.$eval('[data-runner-type="preview"]', element => [...element.querySelectorAll('button')].find(button => button.textContent === '写入正文').click());
    await page.waitForSelector('.runner-dialog[open]', { visible: true });
    await page.click('.runner-dialog button[type="submit"]');
    await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('已写入'));
    const stored = await page.evaluate(async () => {
      const current = await window.workbenchWorkflowWorkspace.read();
      return [current.projects[0].html, current.snapshots[current.current]?.[0]?.html];
    });
    assert.match(stored[0], /既有方法[\s\S]*工作流稿件[\s\S]*data-cite[\s\S]*<h2>结果/);
    assert.doesNotMatch(stored[1], /工作流稿件/);
    for (const width of [1440, 768, 390]) {
      await page.setViewport({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.querySelector('.runner-shell').scrollWidth <= document.querySelector('#workflow-runner').clientWidth + 1), true);
      assert.equal(await page.evaluate(() => document.querySelector('.topbar').scrollWidth <= document.querySelector('.topbar').clientWidth + 1), true);
      if (process.env.WORKFLOW_SCREENSHOT_DIR) await page.screenshot({ path: process.env.WORKFLOW_SCREENSHOT_DIR + '/runner-' + width + '.png' });
    }
    assert.deepEqual(errors, []);
    console.log('PASS 五套模板、文档预填、运行中切换、暂停修订及下游续跑、Markdown 引用和章节写回，0 page errors');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
