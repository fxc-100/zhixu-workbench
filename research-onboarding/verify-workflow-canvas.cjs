/* 画布工作流回归：三类节点 / 审对双路复核 / 结合定稿 / 连线体验 / 兼容与写回 */
const { launch } = require('puppeteer-core');
const assert = require('node:assert/strict');
const BASE = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';
const STORE = 'zhixu-node-workflows-v1';

(async () => {
  let browser;
  try {
    browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());

    // 先准备一个干净的工作区（含 1 篇文献，供 library 节点使用）
    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await page.evaluate(() => {
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true, profile: { role: '研究生', stage: '' }, current: '',
        projects: [],
        library: [{ id: 'lib1', title: '测试文献', sourceType: 'catalog', provider: 'wanfang', availability: 'fulltext' }],
        categories: [{ id: 'uncategorized', name: '未分类' }], trash: [], snapshots: {}
      }));
      localStorage.removeItem('zhixu-node-workflows-v1');
    });

    // 用 finalize 模板初始化画布状态
    await page.goto(`${BASE}/workflow-canvas.html?view=canvas`, { waitUntil: 'networkidle0' });
    await page.evaluate(() => {
      const graph = window.zhixuWorkflowGraph;
      const flow = graph.initial('审对定稿', 'finalize');
      localStorage.setItem('zhixu-node-workflows-v1', JSON.stringify({ active: flow.id, flows: [flow] }));
    });
    await page.reload({ waitUntil: 'networkidle0' });

    // 1. 页面无异常 + 全局接口 + 三类分区
    assert.deepEqual(errors, [], `页面异常：${errors.join(' | ')}`);
    const globals = await page.evaluate(() => ({
      graph: typeof window.zhixuWorkflowGraph?.execute,
      live: typeof window.workbenchWorkflowLive?.generate,
      workspace: typeof window.workbenchWorkflowWorkspace?.write,
    }));
    assert.deepEqual(globals, { graph: 'function', live: 'function', workspace: 'function' }, '画布全局接口缺失');
    await page.click('#toggle-library');
    const laneHeads = await page.$$eval('#node-list .lane-heading', els => els.map(el => el.textContent));
    assert.equal(laneHeads.length, 4, `应有 4 个分区标题，实际 ${laneHeads.length}`);
    assert.match(laneHeads.join('|'), /输入指令类/);
    assert.match(laneHeads.join('|'), /执行类/);
    assert.match(laneHeads.join('|'), /审对类/);
    console.log('PASS 1 页面无异常 + 全局接口 + 三类分区');

    // 2. 三个新节点可添加、字段可编辑（select 渲染）
    const nodeTypes = await page.evaluate(() => {
      const g = window.zhixuWorkflowGraph;
      return ['input-review', 'review', 'combine'].every(t => !!g.nodes[t]);
    });
    assert.equal(nodeTypes, true, '新节点规格缺失');
    const combineSpec = await page.evaluate(() => window.zhixuWorkflowGraph.nodes.combine);
    assert.equal(combineSpec.outputs.text.type, 'text');
    assert.equal(combineSpec.inputs.inputVerdict.type, 'text');
    assert.equal(combineSpec.inputs.resultVerdict.type, 'text');
    assert.equal(combineSpec.fields[0].type, 'select', '合成方式应为 select 字段');
    console.log('PASS 2 新节点规格 + 文本端口 + select 字段');

    // 3. 连线约束：文本复核连线通过，文献类型不匹配及成环被拒
    const constraints = await page.evaluate(() => {
      const g = window.zhixuWorkflowGraph;
      const flow = g.initial('t', 'finalize');
      const [task, library, draft, inputReview, resultReview, combine, preview] = flow.nodes;
      library.config.records = ['lib1'];
      let mismatch = '', cycle = '';
      const connected = g.connect(flow, { from: task.id, out: 'text', to: combine.id, into: 'inputVerdict' });
      const reviewCounts = [0, 1, 2].map(count => g.trace({ ...flow, edges: flow.edges.filter(edge => !edge.into.endsWith('Verdict') || count === 2 || count === 1 && edge.into === 'inputVerdict') }).errors);
      try { g.connect(flow, { from: library.id, out: 'papers', to: combine.id, into: 'inputVerdict' }); }
      catch (e) { mismatch = e.message; }
      try { g.connect(flow, { from: combine.id, out: 'text', to: draft.id, into: 'task' }); }
      catch (e) { cycle = e.message; }
      return { mismatch, cycle, reviewCounts, connected: connected.edges.some(edge => edge.from === task.id && edge.to === combine.id && edge.into === 'inputVerdict') };
    });
    assert.equal(constraints.connected, true);
    assert.deepEqual(constraints.reviewCounts, [[], [], []]);
    assert.match(constraints.mismatch, /类型相同/, '文献→文本应被拒');
    assert.match(constraints.cycle, /循环/, '成环应被拒');
    console.log('PASS 3 连线约束（类型校验 + 成环拦截）');

    // 4-6. stub live.generate / findPapers，跑 finalize 模板，验证审对双路与结合定稿、缓存
    const calls = await page.evaluate(() => {
      window.__genCalls = [];
      window.workbenchWorkflowLive.generate = async (role, prompt, signal, stream, opts) => {
        window.__genCalls.push({ role, prompt });
        const reply = role === 'review'
          ? (prompt.includes('任务指令') ? '可保留：任务明确。\n应修正：补充文献范围。\n待确认：样本来源。'
            : '可保留：方法可用。\n应修正：补充样本量。\n待确认：页码。')
          : '这是预稿正文 [资料1]，结论有限。';
        stream?.(reply);
        return reply;
      };
      window.workbenchWorkflowLive.findPapers = async () => [];
      return true;
    });
    assert.equal(calls, true);
    await page.evaluate(() => {
      const graph = window.zhixuWorkflowGraph;
      const flow = graph.initial('审对定稿', 'finalize');
      flow.nodes.find(n => n.type === 'task').config.text = '研究主题：样本量与结论普适性';
      flow.nodes.find(n => n.type === 'library').config.records = ['lib1'];
      localStorage.setItem('zhixu-node-workflows-v1', JSON.stringify({ active: flow.id, flows: [flow] }));
    });
    await page.reload({ waitUntil: 'networkidle0' });
    // 重载后 reinstall stub
    await page.evaluate(() => {
      window.__genCalls = [];
      window.workbenchWorkflowLive.generate = async (role, prompt, signal, stream) => {
        window.__genCalls.push({ role, prompt });
        const reply = role === 'review'
          ? (prompt.includes('任务指令') ? '可保留：任务明确。\n应修正：补充文献范围。\n待确认：样本来源。'
            : '可保留：方法可用。\n应修正：补充样本量。\n待确认：页码。')
          : '这是预稿正文 [资料1]，结论有限。';
        stream?.(reply);
        return reply;
      };
      window.workbenchWorkflowLive.findPapers = async () => [];
    });
    await page.click('#run-graph');
    await page.waitForFunction(() => {
      const s = JSON.parse(localStorage.getItem('zhixu-node-workflows-v1'));
      const f = s.flows.find(x => x.id === s.active);
      return !!f;
    }, { timeout: 5000 });
    // 等待运行完成：所有节点进入 done/cached，且引导条显示「已完成」
    await page.waitForFunction(() => {
      const nodes = [...document.querySelectorAll('.workflow-node')];
      const guide = document.querySelector('#guide-text')?.textContent || '';
      return nodes.length >= 7 && nodes.every(n => ['done', 'cached'].includes(n.dataset.state)) && guide.includes('已完成');
    }, { timeout: 15000 });
    const runInfo = await page.evaluate(() => {
      const calls = window.__genCalls;
      const nodes = [...document.querySelectorAll('.workflow-node')];
      const combineCard = nodes.find(n => n.dataset.nodeType === 'combine');
      return {
        callCount: calls.length,
        roles: calls.map(c => c.role),
        inputReviewPrompt: calls.find(c => c.prompt.includes('任务指令'))?.prompt || '',
        resultReviewPrompt: calls.find(c => c.prompt.includes('待核对预结果'))?.prompt || '',
        combineText: combineCard?.querySelector('.node-result')?.textContent || '',
        verdictCards: document.querySelectorAll('.verdict-card').length,
      };
    });
    assert.ok(runInfo.roles.includes('review'), '应调用 review 角色');
    assert.ok(runInfo.roles.includes('delivery'), '应调用 delivery 角色');
    assert.match(runInfo.inputReviewPrompt, /任务指令|研究主题/, '输入复核 prompt 应含输入指令材料');
    assert.match(runInfo.resultReviewPrompt, /待核对预结果|预稿正文/, '结果复核 prompt 应含预结果材料');
    assert.match(runInfo.combineText, /终稿|审对意见/, '结合定稿应输出终稿与审对意见');
    assert.ok(runInfo.verdictCards >= 2, `应渲染至少 2 个审对结论卡片，实际 ${runInfo.verdictCards}`);
    console.log('PASS 4 审对双路复核执行（输入/预结果分别触发 review）');

    // 5. 缓存复用：同图二次运行，generate 调用数不增
    const before = await page.evaluate(() => window.__genCalls.length);
    await page.click('#run-graph');
    await page.waitForFunction(() => document.querySelectorAll('.workflow-node[data-state="cached"]').length >= 2, { timeout: 10000 });
    const after = await page.evaluate(() => window.__genCalls.length);
    assert.equal(after, before, `缓存命中后不应再调 generate（前 ${before} 后 ${after}）`);
    console.log('PASS 5 缓存复用（二次运行零新增调用）');

    // 6. 结合定稿 assemble 模式（默认）：文本含预结果与两路意见
    assert.match(runInfo.combineText, /输入复核|结果复核/, 'assemble 应含两路复核意见');
    console.log('PASS 6 结合定稿 assemble 模式');

    // 7. finalize 模板一键建图 + autoLayout 分列
    const layout = await page.evaluate(() => {
      const graph = window.zhixuWorkflowGraph;
      let flow = graph.initial('新流程', 'finalize');
      const types = flow.nodes.map(n => [n.type, n.x]);
      return { count: flow.nodes.length, edges: flow.edges.length, types };
    });
    assert.equal(layout.count, 7, 'finalize 模板应有 7 个节点');
    assert.equal(layout.edges, 10, 'finalize 模板应有 10 条边');
    const xByType = Object.fromEntries(layout.types);
    assert.equal(xByType.task, 60, '任务节点应在输入列 x=60');
    assert.equal(xByType.draft, 380, '预稿节点应在执行列 x=380');
    assert.equal(xByType.combine, 1020, '结合定稿应在审对列 x=1020');
    console.log('PASS 7 finalize 模板一键建图（7 节点 / 10 连线，三列就位）');

    // 8. 旧 v1 工作流 JSON 导入 roundtrip
    const compat = await page.evaluate(() => {
      const g = window.zhixuWorkflowGraph;
      const legacy = {
        format: 'zhixu-node-workflow', version: 1, name: '旧流程',
        nodes: [
          { id: 'n1', type: 'task', x: 0, y: 0, config: { text: '旧任务' } },
          { id: 'n2', type: 'draft', x: 300, y: 0, config: {} },
          { id: 'n3', type: 'review_old', x: 600, y: 0, config: {} },
          { id: 'n4', type: 'preview', x: 900, y: 0, config: {} },
        ],
        edges: [
          { from: 'n1', out: 'text', to: 'n2', into: 'task' },
          { from: 'n2', out: 'text', to: 'n3', into: 'draft' },
          { from: 'n3', out: 'verdict', to: 'n4', into: 'text' },
        ],
        groups: []
      };
      const loaded = g.load(legacy);
      const v2 = g.load({ ...legacy, version: 2 });
      return { nodes: loaded.nodes.length, edges: loaded.edges.length, taskText: loaded.nodes[0].config.text, review: loaded.nodes[2].type, legacyPort: v2.edges[2].out };
    });
    assert.equal(compat.nodes, 4);
    assert.equal(compat.edges, 3);
    assert.equal(compat.review, 'review');
    assert.equal(compat.legacyPort, 'verdict');
    assert.equal(compat.taskText, '旧任务');
    console.log('PASS 8 旧版 v1 工作流兼容');

    // 9. verdict 端口渲染 + 审对节点头部样式
    const ui = await page.evaluate(() => ({
      reviewHeads: document.querySelectorAll('.node-head.review-node').length,
      portTypes: [...new Set([...document.querySelectorAll('.port')].map(port => port.dataset.type))].sort(),
    }));
    assert.ok(ui.reviewHeads >= 3, `审对节点应应用 review-node 样式，实际 ${ui.reviewHeads}`);
    assert.deepEqual(ui.portTypes, ['papers', 'text']);
    console.log('PASS 9 审对视觉分区与文本、文献两类端口');

    // 10. manuscript 写回正文
    const written = await page.evaluate(async () => {
      const g = window.zhixuWorkflowGraph;
      const flow = g.initial('写回测试', 'finalize');
      const manuscript = g.makeNode('manuscript', 1400, 180);
      manuscript.config.project = '';
      manuscript.config.title = '画布终稿';
      flow.nodes.push(manuscript);
      flow.edges.push({ id: 'e-write', from: flow.nodes.find(n => n.type === 'combine').id, out: 'text', to: manuscript.id, into: 'text' });
      // 直接调工作区写回
      const result = await window.workbenchWorkflowWorkspace.write(
        { markdown: '# 终稿\n\n来自画布的结果 [资料1]', records: [{ id: 'lib1', title: '测试文献' }] },
        { id: '', title: '画布终稿', section: '', expectedHtml: '', marker: 'workflow-test-1' }
      );
      const state = JSON.parse(localStorage.getItem('zhixu-workspace-v1'));
      return { saved: !!result?.id, hasCite: /data-cite/.test(state.projects.find(p => p.id === result?.id)?.html || ''), count: state.projects.length };
    });
    assert.equal(written.saved, true, '写回应返回项目 id');
    assert.equal(written.hasCite, true, '写回正文应生成 data-cite 引用锚点');
    console.log('PASS 10 manuscript 结果写回正文');

    // 11. 自动布局：打乱坐标后点按钮，节点按 lane 分四列
    const layoutCheck = await page.evaluate(() => {
      const g = window.zhixuWorkflowGraph;
      const store = JSON.parse(localStorage.getItem('zhixu-node-workflows-v1'));
      const flow = store.flows.find(f => f.id === store.active);
      // 打乱坐标
      const shuffled = { ...flow, nodes: flow.nodes.map((n, i) => ({ ...n, x: i * 10, y: i * 5 })) };
      const idx = store.flows.findIndex(f => f.id === store.active);
      store.flows[idx] = shuffled;
      localStorage.setItem('zhixu-node-workflows-v1', JSON.stringify(store));
      return { firstX: shuffled.nodes[0].x };
    });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.click('#auto-layout');
    await page.waitForFunction(() => {
      const s = JSON.parse(localStorage.getItem('zhixu-node-workflows-v1'));
      const f = s.flows.find(x => x.id === s.active);
      return f.nodes.some(n => n.x === 60) && f.nodes.some(n => n.x === 380);
    }, { timeout: 5000 });
    const afterLayout = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('zhixu-node-workflows-v1'));
      const f = s.flows.find(x => x.id === s.active);
      return [...new Set(f.nodes.map(n => n.x))].sort((a, b) => a - b);
    });
    assert.deepEqual(afterLayout, [60, 380, 700, 1020], `自动布局应按四列排列，实际 ${afterLayout}`);
    console.log('PASS 11 一键自动布局（按输入/执行/审对/出口四列）');

    assert.deepEqual(errors, [], `运行期间页面异常：${errors.join(' | ')}`);
    console.log('\n全部画布回归通过 ✓');
  } catch (error) {
    console.error('FAIL', error.stack || error.message);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
