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
    page.on('dialog', dialog => dialog.accept());
    await page.goto(base + '/workflow-canvas.html?view=canvas', { waitUntil: 'networkidle0' });
    await page.evaluate(() => {
      const graph = window.zhixuWorkflowGraph;
      const flow = graph.initial('检查器验证');
      const task = graph.makeNode('task', 40, 130);
      const library = graph.makeNode('library', 40, 320);
      task.config.text = '依据课堂反馈记录归纳分类。';
      library.config.records = ['ref-one'];
      flow.nodes = [task, library];
      localStorage.setItem('zhixu-node-workflows-v1', JSON.stringify({ active: flow.id, flows: [flow] }));
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        current: 'doc', completed: true, projects: [{ id: 'doc', title: '题录与检查器', html: '<h2>方法</h2><p>正文</p>', records: [] }],
        library: [{ id: 'ref-one', title: '课堂参与' }, { id: 'ref-two', title: '教育反馈', author: '样例作者' }], snapshots: {},
      }));
    });
    await page.reload({ waitUntil: 'networkidle0' });
    const task = '[data-node-type="task"]';
    await page.click(task + ' .node-head');
    await page.waitForSelector('#workflow-inspector', { visible: true });
    assert.equal(await page.$('#graph-nodes textarea'), null);
    assert.equal(await page.$('#graph-nodes select[multiple]'), null);
    const title = '#workflow-inspector .inspector-config input[maxlength="80"]';
    await page.locator(title).fill('课堂材料');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('[data-node-type="task"] h2').textContent === '课堂材料');
    await page.waitForFunction(() => localStorage.getItem('zhixu-node-workflows-v1').includes('课堂材料'));
    await page.evaluate(() => {
      const real = Storage.prototype.setItem;
      window.__workflowSaveCount = 0;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'zhixu-node-workflows-v1') window.__workflowSaveCount += 1;
        return real.call(this, key, value);
      };
    });
    const writes = await page.evaluate(() => {
      const control = document.querySelector('#workflow-inspector textarea');
      control.focus();
      window.__workflowSaveCount = 0;
      for (let i = 0; i < 35; i += 1) {
        control.value = '依据课堂反馈记录归纳分类。' + i;
        control.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }
      return window.__workflowSaveCount;
    });
    assert.equal(writes, 0);
    await page.waitForFunction(() => window.__workflowSaveCount > 0);
    assert.equal(await page.evaluate(() => window.__workflowSaveCount), 1);
    await page.$eval('#workflow-inspector textarea', input => {
      input.value = '依据课堂反馈记录归纳分类。';
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      input.blur();
    });
    await page.$eval('#workflow-inspector .inspector-config', panel => [...panel.querySelectorAll('button')].find(button => button.textContent === '单步运行').click());
    await page.waitForFunction(() => document.querySelector('.inspector-result .runner-markdown')?.textContent.includes('课堂反馈记录'));
    await page.evaluate(() => {
      const task = document.querySelector('[data-node-type="task"]');
      window.workbenchWorkflowLive.generate = async () => JSON.stringify([{
        type: 'next', title: '补充研究方法', attachTo: task.dataset.nodeId,
        note: '比较两种课堂观察方法的适用范围。', reason: '源于「课堂反馈记录」的材料。',
      }]);
    });
    await page.$eval('.inspector-ideas > button', button => button.click());
    await page.waitForSelector('.inspector-idea');
    await page.click('.inspector-idea .primary');
    await page.waitForFunction(() => [...document.querySelectorAll('.workflow-node h2')].some(node => node.textContent === '补充研究方法'));
    assert.match(await page.$eval('.inspector-result .runner-markdown', element => element.textContent), /课堂反馈记录/);
    await page.$eval('[data-node-type="library"]', card => card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 9, button: 0 })));
    await page.waitForSelector('.inspector-library input[type="search"]');
    await page.locator('.inspector-library input[type="search"]').fill('样例作者');
    assert.equal(await page.$$eval('.inspector-library-list input', items => items.length), 1);
    await page.click('.inspector-library-list input[value="ref-two"]');
    assert.match(await page.$eval('.inspector-library', node => node.textContent), /已选 2 篇/);
    await page.click('#toggle-library');
    await page.click('.flow-row-actions button:nth-child(2)');
    await page.click('#toggle-library');
    assert.equal(await page.$$eval('.flow-row', rows => rows.length), 2);
    await page.click('.flow-row:last-child .flow-row-actions button:last-child');
    await page.waitForFunction(() => document.querySelectorAll('.flow-row').length === 1);
    await page.goto(base, { waitUntil: 'networkidle0' });
    await page.click('#nav-workflow');
    const handle = await page.waitForSelector('#chat-workflow-frame', { visible: true });
    const frame = await handle.contentFrame();
    await frame.waitForSelector('#view-canvas');
    for (const theme of ['warm', 'dark', 'white']) {
      await page.evaluate(value => { document.getElementById('editor').dataset.paper = value; }, theme);
      await frame.waitForFunction(value => document.documentElement.dataset.paper === value, {}, theme);
      const colors = await frame.evaluate(() => {
        const panel = document.querySelector('.runner-step');
        const style = getComputedStyle(panel);
        return [style.color, style.backgroundColor].map(color => color.match(/\d+/g).slice(0, 3).map(Number));
      });
      const luminance = rgb => rgb.map(channel => channel / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
        .reduce((total, channel, index) => total + channel * [.2126, .7152, .0722][index], 0);
      const [lower, higher] = colors.map(luminance).sort((left, right) => left - right);
      assert.ok((higher + .05) / (lower + .05) >= 4.5, theme + ' 文本对比度');
      if (process.env.WORKFLOW_SCREENSHOT_DIR) await page.screenshot({ path: process.env.WORKFLOW_SCREENSHOT_DIR + '/workflow-' + theme + '.png' });
    }
    assert.deepEqual(errors, []);
    console.log('PASS 检查器、文献筛选、节点重命名、思路采纳、工作流复制删除、输入防抖与三套主题，0 page errors');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
