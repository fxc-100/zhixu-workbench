'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const [beforeRoot, afterRoot, output] = process.argv.slice(2);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
};
const nodeCount = 30;
const events = 50;

async function serve(directory) {
  const root = path.resolve(directory);
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function measure(browser, root) {
  const server = await serve(root);
  const url = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setViewport({ width: 1440, height: 900 });
    await page.evaluateOnNewDocument(() => {
      window.__workflowLongTasks = [];
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.__workflowLongTasks.push(entry.duration);
      }).observe({ type: 'longtask', buffered: true });
    });
    await page.goto(url + '/workflow-canvas.html?view=canvas', { waitUntil: 'networkidle0' });
    await page.evaluate(count => {
      const graph = window.zhixuWorkflowGraph;
      let flow = graph.initial('CDP 工作流样本');
      const task = graph.makeNode('task', 60, 120);
      task.config.text = '课堂反馈研究'.repeat(100);
      flow.nodes.push(task);
      for (let i = 0; i < count - 1; i += 1) {
        const draft = graph.makeNode('draft', 365 + 310 * (i % 5), 90 + 250 * Math.floor(i / 5));
        flow.nodes.push(draft);
        flow = graph.connect(flow, { from: task.id, out: 'text', to: draft.id, into: 'task' });
      }
      localStorage.setItem('zhixu-node-workflows-v1', JSON.stringify({ active: flow.id, flows: [flow] }));
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        current: 'doc', completed: true, projects: [{ id: 'doc', title: 'CDP 文稿', html: '<h2>方法</h2><p>课堂观察。</p>', records: [] }],
        snapshots: {}, library: [],
      }));
    }, nodeCount);
    await page.reload({ waitUntil: 'networkidle0' });
    const client = await page.createCDPSession();
    await client.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(entry => [entry.name, entry.value]));
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const taskHead = '[data-node-type="task"] .node-head';
    await page.click(taskHead);
    await frames();
    const beforeTyping = await metrics();
    const typing = await page.evaluate(async count => {
      const field = document.querySelector('#workflow-inspector textarea[data-field="text"]') ||
        document.querySelector('[data-node-type="task"] textarea[data-field="text"]');
      const setItem = Storage.prototype.setItem;
      let storageWrites = 0;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'zhixu-node-workflows-v1') storageWrites += 1;
        return setItem.call(this, key, value);
      };
      field.focus();
      const durations = [];
      for (let i = 0; i < count; i += 1) {
        const start = performance.now();
        field.value += '字';
        field.dispatchEvent(new InputEvent('input', { bubbles: true, data: '字' }));
        durations.push(performance.now() - start);
        await new Promise(resolve => setTimeout(resolve, 9));
      }
      field.blur();
      Storage.prototype.setItem = setItem;
      durations.sort((left, right) => left - right);
      return {
        averageMs: +(durations.reduce((total, duration) => total + duration, 0) / count).toFixed(3),
        p95Ms: +durations[Math.ceil(count * .95) - 1].toFixed(3), storageWrites,
      };
    }, events);
    const afterTyping = await metrics();
    const center = async selector => {
      const node = await page.waitForSelector(selector, { visible: true });
      const rect = await node.boundingBox();
      assert.ok(rect);
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    };
    async function drag(from, to) {
      await page.mouse.move(from.x, from.y);
      const before = await metrics();
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: events });
      await page.mouse.up();
      await frames();
      const after = await metrics();
      return {
        layoutCount: after.LayoutCount - before.LayoutCount,
        layoutMs: +((after.LayoutDuration - before.LayoutDuration) * 1000).toFixed(2),
        scriptMs: +((after.ScriptDuration - before.ScriptDuration) * 1000).toFixed(2),
      };
    }
    const head = await center(taskHead);
    const nodeDrag = await drag(head, { x: head.x + 75, y: head.y + 35 });
    const socket = await center('[data-node-type="task"] .port[data-direction="out"] .socket');
    const destination = await center('[data-node-type="draft"] .port[data-direction="in"][data-type="text"] .socket');
    const wireDrag = await drag(socket, destination);
    const longTasksBeforeView = await page.evaluate(() => window.__workflowLongTasks.map(value => +value.toFixed(1)));
    const modern = Boolean(await page.$('#view-runner'));
    await client.send('HeapProfiler.collectGarbage');
    const beforeViews = await metrics();
    let view;
    let warmViewMetrics = beforeViews;
    if (modern) {
      let elapsed = 0;
      for (let i = 0; i < 10; i += 1) {
        const start = performance.now();
        await page.click('#view-runner');
        await frames();
        await page.click('#view-canvas');
        await frames();
        elapsed += performance.now() - start;
        if (i === 0) {
          await client.send('HeapProfiler.collectGarbage');
          warmViewMetrics = await metrics();
        }
      }
      view = { feature: 'runner-canvas', averageRoundTripMs: +(elapsed / 10).toFixed(2), reloads: 0 };
    } else {
      const start = performance.now();
      await page.click('#toggle-pathview');
      await frames();
      await Promise.all([page.waitForNavigation(), page.click('#toggle-pathview')]);
      await frames();
      view = { feature: 'legacy-path-canvas', averageRoundTripMs: +(performance.now() - start).toFixed(2), reloads: 1 };
    }
    await client.send('HeapProfiler.collectGarbage');
    const afterViews = await metrics();
    const longTasks = await page.evaluate(() => window.__workflowLongTasks.map(value => +value.toFixed(1)));
    const repeatedViewMemory = {
      cycles: modern ? 10 : 1,
      heapDeltaMB: +((afterViews.JSHeapUsedSize - beforeViews.JSHeapUsedSize) / 1024 / 1024).toFixed(2),
      nodeDelta: afterViews.Nodes - beforeViews.Nodes,
      stableHeapDeltaMB: +((afterViews.JSHeapUsedSize - warmViewMetrics.JSHeapUsedSize) / 1024 / 1024).toFixed(2),
      stableNodeDelta: afterViews.Nodes - warmViewMetrics.Nodes,
    };
    await page.goto(url, { waitUntil: 'networkidle0' });
    const start = performance.now();
    await page.click('#nav-workflow');
    const frame = await (await page.waitForSelector('#chat-workflow-frame', { visible: true })).contentFrame();
    await frame.waitForFunction(() => Boolean(window.workbenchCanvasChatContext?.().items.length));
    const embeddedReadyMs = +(performance.now() - start).toFixed(2);
    return {
      typing: { ...typing, layoutCount: afterTyping.LayoutCount - beforeTyping.LayoutCount },
      nodeDrag, wireDrag, view, repeatedViewMemory, embeddedReadyMs,
      longTasks: modern ? longTasks : [...longTasksBeforeView, ...longTasks], pageErrors: errors,
    };
  } finally {
    await page.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function main() {
  assert.ok(beforeRoot && afterRoot, '用法：node benchmark-workflow-perf.cjs <改造前应用目录> <改造后应用目录> [输出 JSON]');
  const browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
  try {
    const before = await measure(browser, beforeRoot);
    const after = await measure(browser, afterRoot);
    const report = { nodeCount, events, before, after, pageErrors: [...before.pageErrors, ...after.pageErrors] };
    const json = JSON.stringify(report, null, 2);
    if (output) fs.writeFileSync(output, json + '\n');
    console.log(json);
    assert.deepEqual(report.pageErrors, []);
    assert.ok(after.typing.storageWrites < before.typing.storageWrites, '连续输入落盘次数应降低');
    assert.ok(after.wireDrag.layoutCount <= before.wireDrag.layoutCount, '连线布局次数应降低或持平');
    assert.equal(after.view.reloads, 0);
    assert.ok(after.repeatedViewMemory.stableHeapDeltaMB < 1, '首次渲染后的重复切换应保持稳定内存');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
