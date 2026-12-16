(() => {
  const get = id => document.getElementById(id);
  const graph = window.zhixuWorkflowGraph;
  const workbench = window.workbenchWorkflowWorkspace;
  const live = window.workbenchWorkflowLive;
  const canvas = get('canvas');
  const storeKey = 'zhixu-node-workflows-v1';
  const svg = 'http://www.w3.org/2000/svg';
  const lanes = [
    { key: 'input', label: '输入指令类', hint: '任务、文档与文献来源' },
    { key: 'execute', label: '执行类', hint: '分析、提纲与预稿生成' },
    { key: 'review', label: '审对类', hint: '复核输入与预结果，结合定稿' },
    { key: 'output', label: '交付出口', hint: '预览与写入工作台文档' },
  ];
  const categories = ['输入', '研究', '写作', '输出'];
  const typeNames = { text: '文本', papers: '文献' };
  const searchAliases = { search: '找论文 搜论文 搜文献 查文献 搜索文献', library: '已有文献 导入资料', task: '接单 提问 已有材料', review: '复核预结果 审查 检查引用 核查', 'input-review': '复核输入 检查任务 输入审对 复核指令', combine: '结合定稿 汇总终稿 生成最终结果', draft: '起草 写预稿 写正文' };
  const stateLabels = { running: '运行中', done: '完成', cached: '已复用', error: '出错', pending: '等待', paused: '待确认', canceled: '已取消' };
  const nodeViews = new Map();
  const ports = new Map();
  const runtimes = new Map();
  const caches = new Map();
  const history = new Map();
  const jobs = [];
  const camera = { x: 0, y: 0, scale: 1 };
  const wirePaths = new Map();
  let geometry, wireFrame, pointerFrame, pointerSample, snapPort, matchOrigin, pendingWire;
  let store;
  try { store = JSON.parse(localStorage.getItem(storeKey)); } catch { /* Start with the local template. */ }
  if (!Array.isArray(store?.flows) || !store.flows.length) {
    const example = graph.initial('文献检索与起草', 'research');
    store = { active: example.id, flows: [example] };
  }
  store.flows = store.flows.map(graph.upgrade);
  let flow = store.flows.find(item => item.id === store.active) || store.flows[0];
  let selected = new Set(), selectedEdge, errors = [], activeJob, gesture, cable, pickerPoint, pickerCable, mapBounds, noticeTimer, linkError = '';
  let mode = 'select', space = false, skipClick = false;
  let lastBlankClick;
  const embedded = new URLSearchParams(location.search).get('embedded') === '1' && parent !== window;
  const runnerRoot = get('workflow-runner');
  let view = new URLSearchParams(location.search).get('view') === 'canvas' ? 'canvas' : 'runner';
  let fittedFlow;
  const currentJob = () => jobs.findLast(item => item.flowId === flow.id);
  const runner = window.ZhixuModules.createWorkflowRunner({
    root: runnerRoot, graph, workspace: workbench, getFlow: () => flow, getData: () => workspaceData,
    getStatus: currentJob, createTemplate, fieldFor, setPause, saveRevision, runFrom, resume, stop: stopRun,
    notice: notify, refresh: refreshWorkspace,
  });
  const inspectorRoot = get('workflow-inspector');
  let inspectorSelection, inspectorClosed = false;
  const inspector = window.ZhixuModules.createWorkflowInspector({
    root: inspectorRoot, graph, workspace: workbench, live, getFlow: () => flow, getData: () => workspaceData,
    getRuntime: id => runtimes.get(flow.id)?.get(id), fieldFor, setPause,
    rename: renameNode, setRecords: setField, saveRevision, runStep, runFrom, adopt: adoptIdea, notice: notify,
    close: () => { inspectorClosed = true; renderInspector(); },
  });
  const postContext = () => { if (embedded) parent.postMessage('zhixu-workflow-context', location.origin); };
  let selectedText = '';
  if (embedded) {
    const back = document.querySelector('.wordmark');
    back.replaceChildren('← 返回正文');
    back.setAttribute('aria-label', '返回正文');
    back.addEventListener('click', event => {
      event.preventDefault();
      parent.postMessage('zhixu-workflow-close', location.origin);
    });
    get('workflow-chat').addEventListener('click', event => {
      event.preventDefault();
      parent.postMessage('zhixu-workflow-chat', location.origin);
    });
    document.addEventListener('selectionchange', () => {
      const current = getSelection();
      const value = current?.toString().trim() || '';
      if (value === selectedText) return;
      selectedText = value;
      postContext();
    });
  }
  function workflowContext(item) {
    const display = runtimes.get(item.id);
    const items = [...item.nodes].sort((a,b) => item === flow ? Number(selected.has(b.id))-Number(selected.has(a.id)) : 0).map(node => {
      const spec = graph.nodes[node.type];
      const data = display?.get(node.id);
      const title = node.label || spec?.name || node.type;
      const config = Object.entries(node.config || {}).filter(([, value])=>typeof value==='string'||typeof value==='number').map(([key,value])=>key+'：'+String(value).slice(0,360)).join('，');
      const result = Object.values(data?.values || {}).map(value => value?.text || value?.records?.map(record=>record.title).join('、')).filter(Boolean).join('\n');
      const output = result || data?.text || data?.message || '';
      const text = [item === flow && selected.has(node.id) ? '当前选中的节点' : '', config, stateLabels[data?.state], output.slice(0,2600)].filter(Boolean).join('\n');
      return {title, text: text || '工作流节点：'+title};
    });
    const names=new Map(item.nodes.map(node=>[node.id,node.label||graph.nodes[node.type]?.name||node.type]));
    if (item.edges.length) items.splice(item === flow ? selected.size : 0, 0, {title:'节点连线',text:item.edges.map(edge=>names.get(edge.from)+' → '+names.get(edge.to)).join('、')});
    return {id:item.id,title:item.name,items};
  }
  window.workbenchCanvasChatContext = (all=false) => ({...workflowContext(flow),selection:selectedText,...(all?{flows:store.flows.map(workflowContext)}:{})});

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  }

  function notify(message) {
    const label = get('notice');
    label.textContent = message;
    label.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { label.hidden = true; }, 3800);
  }

  let saveTimer = 0, maxSaveTimer = 0, savePending = false;
  function save() {
    savePending = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 220);
    if (!maxSaveTimer) maxSaveTimer = setTimeout(flushSave, 1200);
  }

  function flushSave() {
    clearTimeout(saveTimer);
    clearTimeout(maxSaveTimer);
    saveTimer = maxSaveTimer = 0;
    if (!savePending) return;
    try {
      localStorage.setItem(storeKey, JSON.stringify(store));
      savePending = false;
      get('save-state').textContent = '已保存';
      get('save-state').removeAttribute('data-error');
    } catch {
      get('save-state').textContent = '保存失败';
      get('save-state').setAttribute('data-error', '');
    }
  }

  function stack() {
    if (!history.has(flow.id)) history.set(flow.id, { undo: [], redo: [] });
    return history.get(flow.id);
  }

  function replace(next) {
    if (flow !== next) {
      const previousNodes = new Map(flow.nodes.map(node => [node.id, node]));
      const nextIds = new Set(next.nodes.map(node => node.id));
      const changed = new Set(next.nodes.filter(node => {
        const previous = previousNodes.get(node.id);
        return previous && (previous.config !== node.config || previous.type !== node.type);
      }).map(node => node.id));
      for (const id of previousNodes.keys()) if (!nextIds.has(id)) changed.add(id);
      if (flow.edges !== next.edges) {
        const oldLinks = new Set(flow.edges.map(edge => edge.id));
        const newLinks = new Set(next.edges.map(edge => edge.id));
        for (const edge of next.edges) if (!oldLinks.has(edge.id)) changed.add(edge.to);
        for (const edge of flow.edges) if (!newLinks.has(edge.id)) changed.add(edge.to);
      }
      for (const id of changed) for (const edge of next.edges) if (edge.from === id) changed.add(edge.to);
      const display = runtimes.get(flow.id);
      const cache = caches.get(flow.id);
      for (const id of changed) {
        display?.delete(id);
        cache?.delete(id);
      }
      if (changed.size) errors = [];
    }
    const index = store.flows.findIndex(item => item.id === flow.id);
    store.flows[index] = next;
    flow = next;
    save();
  }

  function commit(next, redraw = true, before = flow) {
    const entry = stack();
    entry.undo.push(before);
    if (entry.undo.length > 45) entry.undo.shift();
    entry.redo.length = 0;
    replace(next);
    if (redraw) render();
    else { renderResults(); renderFlows(); }
  }

  function undo(redo = false) {
    const entry = stack();
    const from = redo ? entry.redo : entry.undo;
    if (!from.length) return;
    (redo ? entry.undo : entry.redo).push(flow);
    replace(from.pop());
    selected = new Set([...selected].filter(id => flow.nodes.some(node => node.id === id)));
    selectedEdge = null;
    closePicker();
    render();
  }

  function useFlow(next) {
    flushSave();
    flow = next;
    store.active = next.id;
    selected = new Set();
    selectedEdge = null;
    errors = [];
    closePicker();
    setLibrary(false);
    save();
    flushSave();
    render();
    fitOnOpen();
  }

  function newFlow(template) {
    const name = template === 'research' ? '文献检索与起草' : template === 'review' ? '材料与引用核对' : template === 'finalize' ? '审对定稿' : '未命名工作流';
    const next = graph.initial(name, template);
    store.flows.push(next);
    useFlow(next);
  }

  async function createTemplate(template) {
    const workspace = await workbench.read();
    const project = workspace.projects.find(item => item.id === workspace.current);
    const editor = embedded ? parent.document.getElementById('editor') : null;
    const anchor = embedded ? parent.getSelection()?.anchorNode : null;
    const headings = editor ? [...editor.querySelectorAll(':scope > :is(h1,h2,h3,h4,h5,h6)')] : [];
    const active = anchor && editor?.contains(anchor)
      ? headings.findLast(heading => heading.contains(anchor) || (heading.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING))
      : null;
    const section = active?.textContent.trim() || workbench.sections(project)[0];
    workspaceData = workspace;
    const next = graph.initial(template.name, template.id, { project, section, library: workspace.library });
    store.flows.push(next);
    useFlow(next);
  }

  function setView(next) {
    view = next;
    canvas.hidden = next !== 'canvas';
    runnerRoot.hidden = !canvas.hidden;
    get('view-canvas').setAttribute('aria-pressed', String(!canvas.hidden));
    get('view-runner').setAttribute('aria-pressed', String(canvas.hidden));
    if (canvas.hidden) renderRunner();
    else {
      geometry = null;
      renderResults();
      paintSelection();
      if (fittedFlow !== flow.id) fitOnOpen();
    }
    renderInspector();
  }

  function renderInspector() {
    const id = selected.size === 1 ? selected.values().next().value : null;
    const node = id ? flow.nodes.find(item => item.id === id) : null;
    if (id !== inspectorSelection) { inspectorSelection = id; inspectorClosed = false; }
    inspectorRoot.hidden = canvas.hidden || !node || inspectorClosed;
    const toggle = get('toggle-inspector');
    toggle.hidden = !node;
    toggle.setAttribute('aria-expanded', String(!inspectorRoot.hidden));
    if (!canvas.hidden) inspector.show(node);
  }

  function renameNode(id, label) {
    const nodes = flow.nodes.map(node => node.id === id ? { ...node, label } : node);
    commit({ ...flow, nodes });
  }

  function setField(id, field, value) {
    const nodes = flow.nodes.map(node => node.id === id ? { ...node, config: { ...node.config, [field]: value } } : node);
    commit({ ...flow, nodes }, false);
  }

  function adoptIdea(suggestion) {
    const host = flow.nodes.find(node => node.id === suggestion.attachTo);
    if (!host || !window.workbenchWorkflowIdeas.audit([suggestion], flow).length) {
      notify('挂接节点或笔记已变化，请重新生成建议。');
      return false;
    }
    const type = { next: 'outline', branch: 'evidence', detour: 'challenge', gap: 'challenge' }[suggestion.type];
    const node = graph.makeNode(type, host.x + 280, host.y + 76);
    node.label = suggestion.title;
    node.config.instruction = suggestion.note;
    const out = graph.nodes[host.type].outputs.text ? 'text' : 'papers';
    const into = out === 'text' ? 'text' : 'papers';
    const next = graph.connect({ ...flow, nodes: [...flow.nodes, node] }, { from: host.id, out, to: node.id, into });
    commit(next);
    notify('已添加「' + node.label + '」。');
    return true;
  }

  function setPause(id, pauseAfter) {
    const nodes = flow.nodes.map(node => node.id === id ? { ...node, pauseAfter } : node);
    commit({ ...flow, nodes }, false);
  }

  function saveRevision(id, edits) {
    const cache = caches.get(flow.id);
    const entry = cache?.get(id);
    const display = runtimes.get(flow.id);
    const current = display?.get(id);
    if (!entry || current?.stamp !== entry.stamp) { notify('本步结果已更新，请重新打开修改。'); return; }
    const values = { ...entry.values };
    if (Object.hasOwn(edits, 'text')) {
      values.text = { ...values.text, text: edits.text };
      if (values.verdict) values.verdict = { ...values.verdict, text: graph.toVerdict(edits.text) };
    }
    if (edits.records) values.papers = { ...values.papers, records: edits.records };
    const stamp = crypto.randomUUID();
    cache.set(id, { ...entry, values, stamp, manual: true });
    const revised = { state: current.state === 'paused' ? 'paused' : 'done', values, stamp };
    display.set(id, revised);
    updateNode(id);
    renderRunner();
    postContext();
    notify('已保存本步修改。');
  }

  function runFrom(id) {
    if (get('run-graph').disabled) return;
    const downstream = new Set([id]);
    for (const nodeId of downstream) {
      for (const edge of flow.edges) if (edge.from === nodeId) downstream.add(edge.to);
    }
    const parents = new Set(flow.edges.map(edge => edge.from));
    const targets = [...downstream].filter(nodeId => !parents.has(nodeId));
    const job = currentJob();
    const cache = caches.get(flow.id);
    for (const nodeId of downstream) if (nodeId !== id || !cache?.get(id)?.manual) cache?.delete(nodeId);
    enqueue(targets.length ? targets : [id], new Set([...(job?.confirmed || []), ...(job?.paused || []), id]));
  }

  function runStep(id) {
    if (get('run-graph').disabled) return;
    caches.get(flow.id)?.delete(id);
    enqueue([id]);
  }

  function resume() {
    const job = currentJob();
    if (job?.state !== 'paused') return;
    enqueue(job.plan.targets, new Set([...job.confirmed, ...job.paused]));
  }

  function stopRun() {
    const job = currentJob();
    if (job?.state === 'running') job.controller.abort();
    else if (job && ['paused', 'pending'].includes(job.state)) {
      job.state = 'canceled';
      renderQueue();
    }
  }

  let workspaceData = { projects: [], library: [] };
  let workspaceRequest = 0;
  const hostEditor = embedded ? parent.document.getElementById('editor') : null;
  function syncPaper() {
    const selectedPaper = hostEditor?.dataset.paper || workspaceData.preferences?.paper;
    document.documentElement.dataset.paper = ['warm', 'dark'].includes(selectedPaper) ? selectedPaper : 'white';
    if (!canvas.hidden) drawMap();
  }
  if (hostEditor) new MutationObserver(syncPaper).observe(hostEditor, { attributes: true, attributeFilter: ['data-paper'] });
  else window.addEventListener('storage', event => { if (event.key === 'zhixu-workspace-v1') void refreshWorkspace(); });

  async function refreshWorkspace() {
    const request = ++workspaceRequest;
    try {
      const workspace = await workbench.read();
      if (request !== workspaceRequest) return;
      workspaceData = workspace;
      syncPaper();
      const active = document.activeElement;
      if (!active?.matches('input,textarea,select')) {
        renderNodes();
        renderResults();
      }
    } catch (error) { notify(error.message); }
  }
  window.workbenchRefreshWorkflowWorkspace = refreshWorkspace;

  function fieldFor(node, field, data) {
    const wrapper = element('label', 'node-field');
    wrapper.append(element('span', '', field.label));
    const select = ['project', 'target', 'library', 'select'].includes(field.type);
    const control = element(select ? 'select' : field.type === 'textarea' ? 'textarea' : 'input');
    control.dataset.field = field.key;
    if (field.type === 'select') {
      (field.options || []).forEach(([value, label]) => control.add(new Option(label, value)));
      control.value = node.config[field.key] || field.options?.[0]?.[0] || '';
    } else if (select) {
      if (field.type === 'library') {
        control.multiple = true;
        control.size = 3;
        const records = new Map([...data.library || [], ...data.projects.flatMap(project => project.records || [])].map(record => [record.id, record]));
        for (const [id, record] of records) {
          const option = new Option(record.title || '未命名文献', id);
          option.selected = node.config[field.key]?.includes(id) || false;
          control.add(option);
        }
        if (!records.size) { const option = new Option('文献库暂无文献', ''); option.disabled = true; control.add(option); }
      } else {
        control.add(new Option(field.type === 'target' ? '新建文档' : '选择文档', ''));
        data.projects.forEach(project => control.add(new Option(project.title, project.id)));
        if (node.config[field.key] && !data.projects.some(project => project.id === node.config[field.key])) control.add(new Option('原文档已移除', node.config[field.key]));
        control.value = node.config[field.key] || '';
      }
    } else {
      control.value = node.config[field.key] || '';
      control.placeholder = field.placeholder || '';
      control.maxLength = field.type === 'textarea' ? 30000 : 180;
      if (field.type === 'textarea') control.rows = 3;
    }
    let recorded = false;
    control.addEventListener('focus', () => { recorded = false; });
    control.addEventListener(select ? 'change' : 'input', () => {
      const value = control.multiple ? [...control.selectedOptions].map(option => option.value) : control.value;
      const next = { ...flow, nodes: flow.nodes.map(item => item.id === node.id ? { ...item, config: { ...item.config, [field.key]: value } } : item) };
      if (recorded && !select) replace(next);
      else commit(next, false);
      recorded = true;
    });
    wrapper.append(control);
    return wrapper;
  }

  function portButton(node, key, descriptor, direction) {
    const port = element('button', 'port');
    const socket = element('span', 'socket');
    const text = element('span', '', descriptor.label);
    const spec = { id: node.id, key, label: descriptor.label, type: descriptor.type, direction, socket };
    port.dataset.port = `${node.id}/${direction}/${key}`;
    port.dataset.direction = direction;
    port.dataset.type = descriptor.type;
    port.title = `${direction === 'in' ? '输入' : '输出'} · ${typeNames[descriptor.type]}`;
    port.setAttribute('aria-label', `${descriptor.label}，${port.title}`);
    const connected = flow.edges.some(edge => direction === 'in' ? edge.to === node.id && edge.into === key : edge.from === node.id && edge.out === key);
    port.toggleAttribute('data-connected', connected);
    port.append(...(direction === 'in' ? [socket, text] : [text, socket]));
    ports.set(port.dataset.port, spec);
    spec.button = port;
    return port;
  }

  function renderNodes() {
    geometry = null;
    matchOrigin = undefined;
    nodeViews.clear();
    ports.clear();
    const cards = flow.nodes.map(node => {
      const spec = graph.nodes[node.type];
      const card = element('article', 'workflow-node');
      card.dataset.nodeId = node.id;
      card.dataset.nodeType = node.type;
      card.dataset.lane = spec.lane || 'input';
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      const head = element('header', 'node-head ' + spec.color + (spec.lane === 'review' ? ' review-node' : ''));
      const indicator = element('span', 'node-status');
      const fold = element('button', 'fold-node', node.collapsed ? '+' : '−');
      fold.setAttribute('aria-label', `${node.collapsed ? '展开' : '折叠'}${spec.name}`);
      fold.addEventListener('click', () => collapse([node.id]));
      head.append(element('h2', '', node.label || spec.name), indicator, fold);
      card.tabIndex = 0;
      card.onkeydown = event => {
        if (event.target !== card || event.key !== 'Enter') return;
        selected = new Set([node.id]);
        selectedEdge = null;
        paintSelection();
      };
      const columns = element('div', 'ports');
      for (const [direction, set] of [['in', spec.inputs], ['out', spec.outputs]]) {
        const column = element('div', 'port-column');
        Object.entries(set).forEach(([key, descriptor]) => column.append(portButton(node, key, descriptor, direction)));
        columns.append(column);
      }
      const body = element('div', 'node-body');
      body.hidden = node.collapsed === true;
      const result = element('div', 'node-result');
      body.append(result);
      card.append(head, columns, body);
      nodeViews.set(node.id, { card, indicator, result });
      return card;
    });
    get('graph-nodes').replaceChildren(...cards);
  }

  function updateNode(id) {
    const view = nodeViews.get(id);
    if (!view) return;
    const data = runtimes.get(flow.id)?.get(id);
    view.card.dataset.state = data?.state || '';
    const status = data?.state === 'running' && data.text ? '正在生成' : stateLabels[data?.state] || '';
    if (view.indicator.textContent !== status) view.indicator.textContent = status;
    renderNodeResult(view.result, flow.nodes.find(item => item.id === id), data);
    inspector.update(id, data);
  }

  function renderNodeResult(result, node, data) {
    const text = data?.values?.text?.text || data?.text || '';
    const verdict = data?.values?.verdict?.text;
    const papers = data?.values?.papers?.records;
    const input = node && Object.values(node.config || {}).find(value => typeof value === 'string' && value.trim());
    const summary = text ? live.cap(text.trim(), 68) : live.cap(input, 56);
    const verdictSummary = verdict ? live.cap(verdict.split('\n')[0], 52) : '';
    const key = [summary, verdictSummary, papers?.length, data?.message, data?.written, node?.type].join('\u0001');
    if (result.dataset.preview === key) return;
    result.dataset.preview = key;
    const parts = [];
    if (verdictSummary) {
      const card = element('section', 'verdict-card');
      card.append(element('strong', '', '审对结论'), element('span', '', verdictSummary));
      parts.push(card);
    } else if (summary) parts.push(element('p', 'node-summary', summary));
    if (papers) parts.push(element('p', 'node-summary', papers.length ? papers.length + ' 篇文献' : '未找到匹配的文献'));
    if (data?.message) parts.push(element('p', 'node-error', data.message));
    if (node?.type === 'manuscript' && data?.values?.text?.text) {
      const write = element('button', 'button primary', data.written ? '已写入' : '写入正文');
      write.disabled = Boolean(data.written);
      write.addEventListener('click', () => {
        const current = flow.nodes.find(item => item.id === node.id);
        const output = runtimes.get(flow.id)?.get(node.id);
        if (current && output?.values?.text) void writeDocument(current, output);
      });
      parts.push(write);
      if (data.written) {
        const link = element('a', '', '打开工作台文档');
        link.href = 'index.html';
        if (embedded) link.onclick = event => {
          event.preventDefault();
          parent.postMessage('zhixu-workflow-close', location.origin);
        };
        parts.push(link);
      }
    }
    result.replaceChildren(...parts);
  }

  async function writeDocument(node, data) {
    try {
      const id = node.config.project || '';
      const current = await workbench.read(id);
      const project = current.projects.find(item => item.id === id);
      const title = node.config.title?.trim() || '';
      const result = data.values.text;
      const saved = await workbench.write({ markdown: result.text, records: result.records || [] }, {
        id, title, section: '', expectedHtml: project?.html || '', marker: `workflow-${node.id}-${data.stamp || crypto.randomUUID()}`,
      });
      data.written = saved.id;
      void refreshWorkspace();
      updateNode(node.id);
      notify(`已写入「${saved.title}」。`);
    } catch (error) { notify(error.message); }
  }

  function paintSelection() {
    postContext();
    nodeViews.forEach(({ card }, id) => card.toggleAttribute('data-selected', selected.has(id)));
    get('selection-tools').hidden = !selected.size && !selectedEdge;
    get('run-selection').hidden = !selected.size;
    get('group-selection').hidden = selected.size < 2;
    drawWires();
    renderGuide();
    renderInspector();
  }

  function renderGroups() {
    get('groups').replaceChildren(...flow.groups.flatMap(group => {
      const bounds = box(group.members);
      if (!bounds) return [];
      const area = element('div', 'group');
      Object.assign(area.style, { left: `${bounds.left - 14}px`, top: `${bounds.top - 33}px`, width: `${bounds.width + 28}px`, height: `${bounds.height + 48}px` });
      const title = element('button', '', group.name);
      title.title = '重命名分组';
      title.addEventListener('click', () => {
        const name = prompt('分组名称', group.name)?.trim();
        if (name) commit({ ...flow, groups: flow.groups.map(item => item.id === group.id ? { ...item, name: name.slice(0, 60) } : item) });
      });
      area.append(title);
      return [area];
    }));
  }

  function renderResults() {
    nodeViews.forEach((_, id) => updateNode(id));
    renderGroups();
    drawWires();
    renderGuide();
    renderRunner();
  }

  function renderRunner() {
    if (runnerRoot.hidden) return;
    runner.render();
    const display = runtimes.get(flow.id);
    flow.nodes.forEach(node => runner.update(node.id, display?.get(node.id)));
    runner.updateStatus();
  }

  function render() {
    get('flow-name').value = flow.name;
    get('empty-state').hidden = Boolean(flow.nodes.length);
    get('canvas-count').textContent = `${flow.nodes.length} 个节点 · ${flow.edges.length} 条连线`;
    renderFlows();
    renderNodes();
    renderResults();
    paintSelection();
    drawMap();
  }

  function renderFlows() {
    get('flow-list').replaceChildren(...store.flows.map(item => {
      const row = element('div', 'flow-row');
      const button = element('button', 'flow-item', item.name);
      button.setAttribute('aria-current', item.id === flow.id ? 'true' : 'false');
      button.addEventListener('click', () => useFlow(item));
      const controls = element('div', 'flow-row-actions');
      const rename = element('button', 'button', '重命名');
      rename.onclick = () => {
        const name = prompt('工作流名称', item.name)?.trim().slice(0, 80);
        if (!name) return;
        if (flow.id === item.id) { get('flow-name').value = name; commit({ ...flow, name }, false); }
        else { item.name = name; save(); renderFlows(); }
      };
      const copy = element('button', 'button', '复制');
      copy.onclick = () => copyFlow(item);
      const deleteButton = element('button', 'button', '删除');
      deleteButton.disabled = store.flows.length === 1;
      deleteButton.onclick = () => deleteFlow(item);
      controls.append(rename, copy, deleteButton);
      row.append(button, controls);
      return row;
    }));
  }

  function copyFlow(item) {
    const copy = structuredClone(item);
    copy.id = crypto.randomUUID();
    copy.name = item.name.slice(0, 74) + ' · 副本';
    const ids = new Map(copy.nodes.map(node => [node.id, crypto.randomUUID()]));
    copy.nodes.forEach(node => { node.id = ids.get(node.id); });
    copy.edges.forEach(edge => { edge.id = crypto.randomUUID(); edge.from = ids.get(edge.from); edge.to = ids.get(edge.to); });
    copy.groups.forEach(group => { group.id = crypto.randomUUID(); group.members = group.members.map(id => ids.get(id)); });
    store.flows.push(copy);
    useFlow(copy);
  }

  function deleteFlow(item) {
    if (store.flows.length < 2 || !confirm('删除工作流「' + item.name + '」？')) return;
    for (const job of jobs.filter(job => job.flowId === item.id)) {
      if (job.state === 'running') job.controller.abort();
      if (job.state === 'pending' || job.state === 'paused') job.state = 'canceled';
    }
    store.flows = store.flows.filter(flow => flow.id !== item.id);
    runtimes.delete(item.id);
    caches.delete(item.id);
    history.delete(item.id);
    if (flow.id === item.id) useFlow(store.flows[0]);
    else { save(); renderFlows(); }
  }

  function focusNode(id) {
    const node = flow.nodes.find(item => item.id === id);
    if (!node) return;
    selected = new Set([id]);
    selectedEdge = null;
    if (node.collapsed) collapse([id]);
    paintSelection();
    fit([id]);
  }

  function renderGuide() {
    const status = get('guide-text');
    const stop = get('guide-stop');
    const locate = get('guide-node');
    const link = cable || pickerCable;
    const display = runtimes.get(flow.id);
    const job = jobs.findLast(item => item.flowId === flow.id && (item.state === 'pending' || item.state === 'running'));
    const last = jobs.findLast(item => item.flowId === flow.id);
    const running = flow.nodes.filter(node => display?.get(node.id)?.state === 'running');
    const problem = errors[0];
    let target, message;
    if (link) {
      const { port } = link;
      const direction = port.direction === 'out' ? '左侧输入' : '右侧输出';
      message = pickerCable ? `给「${port.label}」选一个可连接的节点。` : `连接「${port.label}」：选高亮的${direction}，或在空白处添加节点。`;
    } else if (job) {
      target = running[0]?.id;
      const steps = `${job.completed.size}/${job.plan.total} 步`;
      if (job.state === 'pending') message = '等待运行，可继续在画布上编辑。';
      else if (running.length) message = `正在运行 ${running.map(node => `「${graph.nodes[node.type].name}」`).join('、')} · ${steps}`;
      else message = `运行中 · ${steps}`;
    } else if (problem) {
      message = problem.message;
      target = problem.id;
    } else if (linkError) {
      message = linkError;
    } else if (selectedEdge) {
      message = '连线已选中。点「删除」移除，或从输入端重新拖线。';
    } else if (last?.state === 'done' && display) {
      message = `已完成 ${last.completed.size} 步。点开节点可看检索结果、草稿或核对依据。`;
      target = [...last.plan.targets].find(id => display.has(id));
    } else if (last?.state === 'paused' && display) {
      message = '已暂停等待确认，可在任务面板继续运行。';
    } else if (last?.state === 'canceled' && display) {
      message = '已停止。可检查已完成的节点，或重新运行。';
    } else if (!flow.nodes.length) {
      message = '从「任务输入」开始，也可以添加文献或文档。';
    } else if (selected.size || !flow.edges.length) {
      message = '从右侧圆点连到下一节点左侧。也可以先点输出，再点高亮的输入。';
    } else {
      message = '填写「任务输入」后点运行。要加一步，可搜索「找论文」，或从圆点拖出连线。';
    }
    if (status.textContent !== message) status.textContent = message;
    status.toggleAttribute('data-error', Boolean(!job && !link && (problem || linkError)));
    get('guide-cancel').hidden = !link;
    get('quick-add').hidden = !flow.nodes.length;
    locate.hidden = !target || Boolean(link);
    locate.textContent = !job && !problem ? '查看结果' : '查看节点';
    locate.onclick = target ? () => focusNode(target) : null;
    stop.hidden = !job || Boolean(link);
    stop.textContent = job?.state === 'pending' ? '撤出队列' : '停止';
    stop.onclick = job ? () => {
      if (job.state === 'running') job.controller.abort();
      else { job.state = 'canceled'; renderQueue(); }
    } : null;
    get('run-graph').disabled = Boolean(job);
  }

  function measureGeometry() {
    const rect = canvas.getBoundingClientRect();
    const nodes = new Map(flow.nodes.map(node => [node.id, node]));
    const dimensions = new Map();
    const sockets = new Map();
    for (const [id, { card }] of nodeViews) {
      dimensions.set(id, { width: card.offsetWidth || 238, height: card.offsetHeight || 110 });
    }
    for (const port of ports.values()) {
      const node = nodes.get(port.id);
      const bounds = port.socket.getBoundingClientRect();
      sockets.set(port, {
        x: (bounds.left + bounds.width / 2 - rect.left - camera.x) / camera.scale - node.x,
        y: (bounds.top + bounds.height / 2 - rect.top - camera.y) / camera.scale - node.y,
      });
    }
    return { rect, nodes, dimensions, sockets };
  }

  function local(x, y) {
    const { rect } = geometry ||= measureGeometry();
    return { x: x - rect.left, y: y - rect.top };
  }

  function world(x, y) {
    const point = local(x, y);
    return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
  }

  function socketCenter(port) {
    const layout = geometry ||= measureGeometry();
    const offset = layout.sockets.get(port);
    const node = layout.nodes.get(port.id);
    return offset && node ? { x: offset.x + node.x, y: offset.y + node.y } : null;
  }

  function shapeWire(path, from, to, className) {
    const bend = Math.max(47, Math.abs(to.x - from.x) / 2.35);
    const line = `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
    if (path.getAttribute('d') !== line) path.setAttribute('d', line);
    if (path.getAttribute('class') !== className) path.setAttribute('class', className);
  }

  function compatible(a, b) { return a && b && a.id !== b.id && a.direction !== b.direction && a.type === b.type; }

  // 磁吸：拖线落点附近（屏幕像素 28px 内）找最近的兼容端口，降低精确点击难度
  function nearCompatiblePort(clientX, clientY, origin) {
    const point = world(clientX, clientY);
    let best = null, bestDistance = 28;
    for (const spec of ports.values()) {
      if (!compatible(origin, spec)) continue;
      const center = socketCenter(spec);
      if (!center) continue;
      const distance = Math.hypot(center.x - point.x, center.y - point.y) * camera.scale;
      if (distance < bestDistance) { bestDistance = distance; best = spec; }
    }
    return best;
  }

  function markSnap(port) {
    if (port === snapPort) return;
    snapPort?.button.removeAttribute('data-snap');
    snapPort = port;
    snapPort?.button.setAttribute('data-snap', '');
  }

  function drawWires() {
    if (!wireFrame && !canvas.hidden) wireFrame = requestAnimationFrame(paintWires);
  }

  function paintWires() {
    wireFrame = 0;
    if (canvas.hidden) return;
    const layer = get('wires');
    const activeEdges = new Set();
    const display = runtimes.get(flow.id);
    for (const edge of flow.edges) {
      if (edge.id === cable?.replaces) continue;
      const from = ports.get(`${edge.from}/out/${edge.out}`);
      const to = ports.get(`${edge.to}/in/${edge.into}`);
      if (!from || !to) continue;
      const a = socketCenter(from), b = socketCenter(to);
      if (!a || !b) continue;
      activeEdges.add(edge.id);
      let entry = wirePaths.get(edge.id);
      if (!entry) {
        entry = { wire: document.createElementNS(svg, 'path'), pulse: document.createElementNS(svg, 'path'), hit: document.createElementNS(svg, 'path') };
        entry.hit.dataset.edge = edge.id;
        wirePaths.set(edge.id, entry);
        layer.append(entry.wire, entry.pulse, entry.hit);
      }
      shapeWire(entry.wire, a, b, `wire ${from.type}${edge.id === selectedEdge ? ' selected' : ''}`);
      const pulsing = ['done', 'cached', 'paused'].includes(display?.get(edge.from)?.state) && display?.get(edge.to)?.state === 'running';
      entry.pulse.toggleAttribute('hidden', !pulsing);
      if (pulsing) shapeWire(entry.pulse, a, b, 'wire active-flow');
      shapeWire(entry.hit, a, b, 'wire-hit');
    }
    for (const [id, entry] of wirePaths) {
      if (activeEdges.has(id)) continue;
      entry.wire.remove();
      entry.pulse.remove();
      entry.hit.remove();
      wirePaths.delete(id);
    }
    const start = cable?.point ? socketCenter(cable.port) : null;
    if (start) {
      const [a, b] = cable.port.direction === 'out' ? [start, cable.point] : [cable.point, start];
      if (!pendingWire) {
        pendingWire = document.createElementNS(svg, 'path');
        layer.append(pendingWire);
      }
      shapeWire(pendingWire, a, b, 'wire pending ' + cable.port.type);
    } else if (pendingWire) {
      pendingWire.remove();
      pendingWire = null;
    }
    const origin = cable?.port || null;
    if (origin !== matchOrigin) {
      matchOrigin = origin;
      for (const port of ports.values()) {
        port.button.toggleAttribute('data-match', Boolean(compatible(origin, port)));
        port.button.toggleAttribute('data-origin', origin === port);
      }
    }
  }

  function box(ids) {
    const entries = flow.nodes.filter(node => ids.includes(node.id));
    if (!entries.length) return null;
    const left = Math.min(...entries.map(node => node.x));
    const top = Math.min(...entries.map(node => node.y));
    const { dimensions } = geometry ||= measureGeometry();
    const right = Math.max(...entries.map(node => node.x + (dimensions.get(node.id)?.width || 238)));
    const bottom = Math.max(...entries.map(node => node.y + (dimensions.get(node.id)?.height || 110)));
    return { left, top, width: right - left, height: bottom - top };
  }

  function updateView() {
    get('world').style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
    const spacing = 22 * camera.scale;
    const gridSize = spacing * 2 ** Math.max(0, Math.ceil(Math.log2(12 / spacing)));
    canvas.style.backgroundPosition = `${camera.x}px ${camera.y}px`;
    canvas.style.backgroundSize = `${gridSize}px ${gridSize}px`;
    get('zoom-level').textContent = `${Math.round(camera.scale * 100)}%`;
    drawWires();
    if (!gesture?.moved) drawMap();
  }

  function fit(ids = [...selected]) {
    const area = box(ids.length ? ids : flow.nodes.map(node => node.id));
    const top = get('guide-text').parentElement.offsetHeight + 24;
    const height = canvas.clientHeight - top - 55;
    camera.scale = area ? Math.max(.15, Math.min(1, (canvas.clientWidth - 42) / area.width, (height - 18) / area.height)) : 1;
    camera.x = area ? (canvas.clientWidth - area.width * camera.scale) / 2 - area.left * camera.scale : 0;
    camera.y = area ? top + (height - area.height * camera.scale) / 2 - area.top * camera.scale : 0;
    updateView();
  }

  function fitOnOpen() {
    if (canvas.hidden) return;
    fittedFlow = flow.id;
    const first = flow.nodes.find(node => node.type === 'task') || flow.nodes[0];
    fit(canvas.clientWidth < 570 && first ? [first.id] : []);
  }

  // 按三类 lane 分列 + 拓扑深度排行的显式布局，纳入撤销栈
  function autoLayout() {
    if (!flow.nodes.length) return;
    const specOf = node => graph.nodes[node.type];
    const incoming = new Map(flow.nodes.map(node => [node.id, []]));
    flow.edges.forEach(edge => incoming.get(edge.to)?.push(edge.from));
    const depth = new Map();
    const resolving = new Set();
    function depthOf(id) {
      if (depth.has(id)) return depth.get(id);
      if (resolving.has(id)) return 0; // 防御性：成环图已由 connect 拦截，此处兜底
      resolving.add(id);
      const parents = incoming.get(id) || [];
      const value = parents.length ? Math.max(...parents.map(depthOf)) + 1 : 0;
      resolving.delete(id);
      depth.set(id, value);
      return value;
    }
    flow.nodes.forEach(node => depthOf(node.id));
    const columnX = { input: 60, execute: 380, review: 700, output: 1020 };
    const byLane = new Map();
    flow.nodes.forEach(node => {
      const lane = specOf(node).lane || 'input';
      if (!byLane.has(lane)) byLane.set(lane, []);
      byLane.get(lane).push(node);
    });
    const positions = new Map();
    for (const [lane, list] of byLane) {
      list.sort((a, b) => (depth.get(a.id) - depth.get(b.id)) || a.x - b.x);
      const baseX = columnX[lane] ?? 60;
      list.forEach((node, index) => positions.set(node.id, { x: baseX, y: 80 + index * 210 }));
    }
    const next = { ...flow, nodes: flow.nodes.map(node => ({ ...node, ...positions.get(node.id) })) };
    commit(next);
    fit([]);
    notify('已按输入 / 执行 / 审对 / 出口整理布局，可按 Ctrl+Z 撤销。');
  }

  function zoom(factor, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
    const next = Math.max(.12, Math.min(2.5, camera.scale * factor));
    camera.x = x - (x - camera.x) * next / camera.scale;
    camera.y = y - (y - camera.y) * next / camera.scale;
    camera.scale = next;
    updateView();
  }

  function drawMap() {
    const map = get('minimap');
    if (map.hidden) return;
    const ctx = map.getContext('2d');
    ctx.clearRect(0, 0, map.width, map.height);
    const area = box(flow.nodes.map(node => node.id));
    if (!area) { mapBounds = null; return; }
    const scale = Math.min((map.width - 12) / area.width, (map.height - 12) / area.height);
    mapBounds = { left: area.left, top: area.top, scale };
    const x = value => 6 + (value - area.left) * scale;
    const y = value => 6 + (value - area.top) * scale;
    const theme = getComputedStyle(canvas);
    ctx.fillStyle = theme.getPropertyValue('--map-node').trim();
    flow.nodes.forEach(node => ctx.fillRect(x(node.x), y(node.y), 238 * scale, (nodeViews.get(node.id)?.card.offsetHeight || 100) * scale));
    ctx.strokeStyle = theme.getPropertyValue('--accent').trim();
    ctx.strokeRect(x(-camera.x / camera.scale), y(-camera.y / camera.scale), canvas.clientWidth * scale / camera.scale, canvas.clientHeight * scale / camera.scale);
  }

  function addNode(type, point, fromCable, matchKey) {
    const node = graph.makeNode(type, point.x, point.y);
    let next = { ...flow, nodes: [...flow.nodes, node] };
    if (fromCable) {
      const from = fromCable.port;
      const otherDirection = from.direction === 'out' ? 'in' : 'out';
      next = graph.connect(next, connection(from, { id: node.id, direction: otherDirection, key: matchKey }), fromCable.replaces);
    }
    selected = new Set([node.id]);
    selectedEdge = null;
    closePicker();
    commit(next);
    const card = nodeViews.get(node.id).card.getBoundingClientRect();
    const area = canvas.getBoundingClientRect();
    if (card.left < area.left + 8 || card.right > area.right - 8 || card.bottom > area.bottom - 46) {
      fit(canvas.clientWidth >= 680 && flow.nodes.length <= 6 ? [] : [node.id]);
    }
  }

  function listNodes(container, query, inPicker = false) {
    const term = query.trim().toLowerCase();
    const result = [];
    const groups = inPicker ? categories.map(key => ({ key })) : lanes;
    for (const group of groups) {
      const key = group.key;
      const entries = Object.entries(graph.nodes).flatMap(([type, spec]) => {
        const laneOf = spec.lane || 'input';
        if ((inPicker ? spec.category : laneOf) !== key) return [];
        const haystack = `${spec.name} ${spec.category} ${type} ${searchAliases[type] || ''}`.toLowerCase();
        if (!inPicker || !pickerCable) return haystack.includes(term) ? [{ type, spec }] : [];
        const { direction, type: kind } = pickerCable.port;
        const matches = Object.entries(direction === 'out' ? spec.inputs : spec.outputs).filter(([, port]) => port.type === kind);
        return matches.filter(([, port]) => `${haystack} ${port.label}`.includes(term)).map(([key, port]) => ({ type, spec, key, portLabel: matches.length > 1 ? port.label : '' }));
      });
      if (!entries.length) continue;
      if (!inPicker) {
        const heading = element('h2', 'lane-heading', group.label);
        heading.dataset.lane = key;
        if (group.hint) heading.append(element('small', '', group.hint));
        result.push(heading);
      }
      for (const { type, spec, key, portLabel } of entries) {
        const button = element('button', inPicker ? 'picker-item' : 'library-item');
        button.dataset.addNode = type;
        button.dataset.lane = spec.lane || 'input';
        if (key) button.dataset.matchPort = key;
        button.append(element('span', 'tile-icon ' + spec.color, spec.category[0]), element('span', '', spec.name));
        if (portLabel) button.append(element('small', 'picker-port-label', portLabel));
        button.addEventListener('click', () => {
          const rect = canvas.getBoundingClientRect();
          const point = inPicker ? pickerPoint : world(rect.left + canvas.clientWidth / 2 - 110, rect.top + canvas.clientHeight / 2 - 70);
          while (!inPicker && flow.nodes.some(node => Math.abs(node.x - point.x) < 20 && Math.abs(node.y - point.y) < 20)) { point.x += 26; point.y += 26; }
          addNode(type, point, inPicker ? pickerCable : null, key);
        });
        if (!inPicker) {
          button.draggable = true;
          button.addEventListener('dragstart', event => { event.dataTransfer.setData('application/x-zhixu-node', type); event.dataTransfer.effectAllowed = 'copy'; });
        }
        result.push(button);
      }
    }
    container.replaceChildren(...(result.length ? result : [element('p', 'category', '没有匹配的节点')]));
  }

  function openPicker(x, y, fromCable = null, placement = world(x, y)) {
    pickerPoint = placement;
    pickerCable = fromCable;
    cable = null;
    drawWires();
    const point = local(x, y);
    const panel = get('picker');
    const search = get('picker-search');
    const context = get('picker-context');
    context.hidden = !fromCable;
    context.textContent = fromCable ? `可连接「${fromCable.port.label}」的节点` : '';
    panel.hidden = false;
    search.value = '';
    listNodes(get('picker-list'), '', true);
    panel.style.left = `${Math.max(7, Math.min(canvas.clientWidth - panel.offsetWidth - 7, point.x))}px`;
    panel.style.top = `${Math.max(7, Math.min(canvas.clientHeight - panel.offsetHeight - 7, point.y))}px`;
    renderGuide();
    search.focus({ preventScroll: true });
  }

  function quickAdd() {
    const area = canvas.getBoundingClientRect();
    const guide = get('guide-text').parentElement.getBoundingClientRect();
    const left = area.left + Math.max(20, (area.width - 238 * camera.scale) / 2);
    const top = area.top + Math.round(area.height * .60);
    const placement = world(left, top);
    while (flow.nodes.some(node => Math.abs(node.x - placement.x) < 110 && Math.abs(node.y - placement.y) < 100)) placement.x += 120;
    openPicker(area.left + 14, guide.bottom + 8, null, placement);
  }

  function closePicker() {
    get('picker').hidden = true;
    pickerCable = null;
    cable = null;
    drawWires();
    renderGuide();
  }

  function connection(a, b) {
    const [out, into] = a.direction === 'out' ? [a, b] : [b, a];
    return { from: out.id, out: out.key, to: into.id, into: into.key };
  }

  function finishCable(port) {
    if (!compatible(cable?.port, port)) {
      linkError = '端口类型不同，无法连接。请选高亮的兼容端口，或把线拖到空白处新建节点。';
      notify(linkError); renderGuide(); return;
    }
    try {
      const next = graph.connect(flow, connection(cable.port, port), cable.replaces);
      cable = null;
      linkError = '';
      commit(next);
      notify('连线已接好。');
    } catch (error) {
      linkError = error.message || '连线失败。';
      notify(linkError); renderGuide();
    }
  }

  function startCable(port) {
    linkError = '';
    const edge = port.direction === 'in' && flow.edges.find(item => item.to === port.id && item.into === port.key);
    return edge ? { port: ports.get(`${edge.from}/out/${edge.out}`), replaces: edge.id } : { port };
  }

  function collapse(ids = [...selected]) {
    if (!ids.length) return;
    const open = flow.nodes.some(node => ids.includes(node.id) && !node.collapsed);
    commit({ ...flow, nodes: flow.nodes.map(node => ids.includes(node.id) ? { ...node, collapsed: open } : node) });
  }

  function duplicate() {
    if (!selected.size) return;
    const clones = [];
    for (const node of flow.nodes) {
      if (!selected.has(node.id)) continue;
      const copy = graph.makeNode(node.type, node.x + 40, node.y + 40);
      copy.config = JSON.parse(JSON.stringify(node.config || {}));
      if (node.collapsed) copy.collapsed = true;
      clones.push(copy);
    }
    selected = new Set(clones.map(node => node.id));
    selectedEdge = null;
    commit({ ...flow, nodes: [...flow.nodes, ...clones] });
    notify(`已复制 ${clones.length} 个节点（不含连线）。`);
  }

  function group() {
    if (selected.size < 2) return;
    const members = [...selected];
    commit({ ...flow, groups: [...flow.groups, { id: crypto.randomUUID(), name: '节点分组', members }] });
  }

  function remove() {
    if (!selected.size && !selectedEdge) return;
    const nodes = flow.nodes.filter(node => !selected.has(node.id));
    const edges = flow.edges.filter(edge => edge.id !== selectedEdge && !selected.has(edge.from) && !selected.has(edge.to));
    const groups = flow.groups.map(group => ({ ...group, members: group.members.filter(id => !selected.has(id)) })).filter(group => group.members.length > 1);
    selected.clear();
    selectedEdge = null;
    commit({ ...flow, nodes, edges, groups });
  }

  function applyMode() {
    canvas.toggleAttribute('data-hand', mode === 'hand' || space);
    get('mode-select').setAttribute('aria-pressed', mode === 'select');
    get('mode-hand').setAttribute('aria-pressed', mode === 'hand');
  }

  function editable(target) { return Boolean(target.closest('input, textarea, select, [contenteditable=true]')); }
  function portAt(target) { return ports.get(target?.closest('[data-port]')?.dataset.port); }
  function onBlank(target) { return target && canvas.contains(target) && !target.closest('.workflow-node, [data-edge], button, input, .picker, .group button, .minimap, .canvas-guide'); }

  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || ![0, 1].includes(event.button)) return;
    skipClick = false;
    const { target } = event;
    if (editable(target) || target.closest('.picker, .canvas-tools, .selection-controls, .minimap, .fold-node, .node-result button, .group button, .empty-state, .canvas-guide')) return;
    const origin = portAt(target);
    if (origin && mode !== 'hand' && !space) {
      gesture = { kind: 'wire', origin, x: event.clientX, y: event.clientY };
    } else if (mode === 'hand' || space || event.button === 1) {
      gesture = { kind: 'pan', view: { ...camera }, x: event.clientX, y: event.clientY };
    } else {
      const edge = target.closest('[data-edge]');
      if (edge) { selected.clear(); selectedEdge = edge.dataset.edge; paintSelection(); return; }
      const card = target.closest('.workflow-node');
      selectedEdge = null;
      if (card) {
        const id = card.dataset.nodeId;
        if (event.shiftKey) selected.has(id) ? selected.delete(id) : selected.add(id);
        else if (!selected.has(id)) selected = new Set([id]);
        if (target.closest('.node-head') && selected.has(id)) {
          const starts = new Map(flow.nodes.filter(node => selected.has(node.id)).map(node => [node.id, { x: node.x, y: node.y }]));
          gesture = { kind: 'nodes', starts, before: structuredClone(flow), x: event.clientX, y: event.clientY };
        }
      } else if (onBlank(target)) {
        if (!event.shiftKey) selected.clear();
        gesture = event.shiftKey ? { kind: 'box', previous: new Set(selected), x: event.clientX, y: event.clientY }
          : { kind: 'pan', view: { ...camera }, x: event.clientX, y: event.clientY };
        if (!get('picker').hidden) closePicker();
      }
      paintSelection();
    }
    if (gesture) {
      gesture.pointer = event.pointerId;
      geometry = measureGeometry();
    }
    canvas.focus({ preventScroll: true });
  });

  function movePointer(event) {
    if (!gesture || event.pointerId !== gesture.pointer) {
      if (cable) { cable.point = world(event.clientX, event.clientY); drawWires(); }
      return;
    }
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    if (!gesture.moved) {
      gesture.moved = true;
      if (!canvas.hasPointerCapture(event.pointerId) && event.type !== 'pointerup') canvas.setPointerCapture(event.pointerId);
      if (gesture.kind === 'wire') { cable = startCable(gesture.origin); renderGuide(); }
      if (gesture.kind === 'pan') canvas.setAttribute('data-dragging', '');
    }
    switch (gesture.kind) {
      case 'wire': {
        cable.point = world(event.clientX, event.clientY);
        markSnap(nearCompatiblePort(event.clientX, event.clientY, cable.port));
        drawWires();
        break;
      }
      case 'pan': camera.x = gesture.view.x + dx; camera.y = gesture.view.y + dy; updateView(); break;
      case 'nodes':
        for (const [id, original] of gesture.starts) {
          const node = geometry.nodes.get(id);
          node.x = Math.round(original.x + dx / camera.scale);
          node.y = Math.round(original.y + dy / camera.scale);
          const card = nodeViews.get(node.id).card;
          card.style.left = `${node.x}px`;
          card.style.top = `${node.y}px`;
        }
        drawWires(); break;
      case 'box': {
        const shape = get('selection-box');
        const origin = local(gesture.x, gesture.y);
        Object.assign(shape.style, { left: `${origin.x + Math.min(dx, 0)}px`, top: `${origin.y + Math.min(dy, 0)}px`, width: `${Math.abs(dx)}px`, height: `${Math.abs(dy)}px` });
        shape.hidden = false;
        const x1 = Math.min(gesture.x, event.clientX), x2 = Math.max(gesture.x, event.clientX);
        const y1 = Math.min(gesture.y, event.clientY), y2 = Math.max(gesture.y, event.clientY);
        selected = new Set(gesture.previous);
        const bounds = geometry.rect;
        geometry.nodes.forEach((node, id) => {
          const size = geometry.dimensions.get(id);
          const x = bounds.left + camera.x + node.x * camera.scale;
          const y = bounds.top + camera.y + node.y * camera.scale;
          if (size && x <= x2 && x + size.width * camera.scale >= x1 && y <= y2 && y + size.height * camera.scale >= y1) selected.add(id);
        });
        nodeViews.forEach(({ card }, id) => card.toggleAttribute('data-selected', selected.has(id)));
        break;
      }
    }
  }

  canvas.addEventListener('pointermove', event => {
    if (!gesture && !cable) return;
    pointerSample = event;
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      const sample = pointerSample;
      pointerSample = null;
      if (sample) movePointer(sample);
    });
  });

  function finishPointer(event) {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    if (pointerFrame) cancelAnimationFrame(pointerFrame);
    if (pointerSample && event.type !== 'pointercancel') movePointer(event);
    pointerFrame = 0;
    pointerSample = null;
    const current = gesture;
    gesture = null;
    skipClick = Boolean(current.moved);
    canvas.removeAttribute('data-dragging');
    get('selection-box').hidden = true;
    if (current.kind === 'nodes' && current.moved) { geometry = null; commit(flow, false, current.before); drawMap(); return; }
    if (current.kind === 'box' && current.moved) paintSelection();
    if (current.kind === 'pan' && current.moved) drawMap();
    if (current.kind !== 'wire') return;
    if (event.type === 'pointercancel') { closePicker(); return; }
    skipClick = true;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!current.moved) {
      if (cable && cable.port !== current.origin) finishCable(current.origin);
      else if (cable) { cable = null; drawWires(); }
      else { cable = startCable(current.origin); cable.point = world(event.clientX, event.clientY); drawWires(); }
    } else {
      const snapped = nearCompatiblePort(event.clientX, event.clientY, cable?.port);
      const destination = portAt(target) || snapped;
      if (destination) {
        finishCable(destination);
        if (cable) { cable = null; drawWires(); }
      } else if (onBlank(target)) openPicker(event.clientX, event.clientY, cable);
      else { cable = null; drawWires(); }
    }
    markSnap(null);
    renderGuide();
  }

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);
  canvas.addEventListener('pointerleave', event => { if (!canvas.hasPointerCapture(event.pointerId) && gesture && !gesture.moved) gesture = null; });
  canvas.addEventListener('click', event => {
    if (skipClick && event.detail) return;
    if (onBlank(event.target)) {
      if (cable) { openPicker(event.clientX, event.clientY, cable); return; }
      const near = lastBlankClick && event.timeStamp - lastBlankClick.time < 350 && Math.hypot(event.clientX - lastBlankClick.x, event.clientY - lastBlankClick.y) < 7;
      if (event.detail === 2 || near) {
        lastBlankClick = null;
        openPicker(event.clientX, event.clientY);
      } else lastBlankClick = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      return;
    }
    const port = portAt(event.target);
    if (!port) return;
    if (cable && cable.port !== port) finishCable(port);
    else { cable = startCable(port); cable.point = socketCenter(port); drawWires(); renderGuide(); }
  });
  canvas.addEventListener('contextmenu', event => { if (onBlank(event.target)) { event.preventDefault(); openPicker(event.clientX, event.clientY); } });
  canvas.addEventListener('wheel', event => {
    if (event.target.closest('.node-body, .picker')) return;
    event.preventDefault();
    const point = local(event.clientX, event.clientY);
    zoom(event.deltaY < 0 ? 1.10 : .91, point.x, point.y);
  }, { passive: false });

  function showQueue(open = true) {
    get('queue-panel').hidden = !open;
    get('toggle-queue').setAttribute('aria-expanded', open);
    renderQueue();
  }

  function renderQueue() {
    renderGuide();
    if (!runnerRoot.hidden) runner.updateStatus();
    const pending = jobs.filter(job => job.state === 'pending' || job.state === 'running').length;
    get('queue-count').hidden = !pending;
    get('queue-count').textContent = String(pending);
    get('queue-list').replaceChildren(...(jobs.length ? jobs.slice(-30).reverse().map(job => {
      const row = element('div', 'queue-row');
      row.append(element('strong', '', job.name), element('small', '', `${stateLabels[job.state]} · ${job.completed.size}/${job.plan.total}`));
      if (job.state === 'pending' || job.state === 'running') {
        const cancel = element('button', 'button', job.state === 'running' ? '停止' : '移除');
        cancel.addEventListener('click', () => {
          if (job.state === 'pending') { job.state = 'canceled'; renderQueue(); }
          else job.controller.abort();
        });
        row.append(cancel);
      }
      return row;
    }) : [element('p', 'category', '还没有运行记录。')]));
    get('error-panel').hidden = !errors.length;
    get('error-list').replaceChildren(...errors.map(problem => {
      const button = element('button', 'error-item', problem.message);
      if (problem.id) button.addEventListener('click', () => { selected = new Set([problem.id]); paintSelection(); fit(); });
      else button.disabled = true;
      return button;
    }));
  }

  function enqueue(selection = [], confirmed = new Set()) {
    if (get('run-graph').disabled) return;
    const snapshot = structuredClone(flow);
    try {
      const plan = graph.trace(snapshot, selection);
      errors = plan.errors;
      if (errors.length) {
        const display = new Map(runtimes.get(flow.id));
        errors.forEach(problem => display.set(problem.id, { state: 'error', message: problem.message }));
        runtimes.set(flow.id, display);
        renderResults();
        if (view === 'canvas') focusNode(errors[0].id);
        else notify(errors[0].message);
        return;
      }
      jobs.push({ flowId: snapshot.id, name: snapshot.name, signature: graph.signature(snapshot), plan, confirmed, state: 'pending', completed: new Set(), controller: new AbortController() });
      renderQueue();
      void processQueue();
    } catch (error) {
      errors = [{ message: error.message }];
      renderQueue();
      notify(error.message);
    }
  }

  async function processQueue() {
    if (activeJob) return;
    const job = jobs.find(item => item.state === 'pending');
    if (!job) return;
    activeJob = job;
    job.state = 'running';
    job.errors = [];
    const previous = runtimes.get(job.flowId);
    const display = new Map(previous);
    job.plan.required.forEach(id => display.delete(id));
    const matches = () => store.flows.some(item => item.id === job.flowId && graph.signature(item) === job.signature);
    if (matches()) runtimes.set(job.flowId, display);
    if (!caches.has(job.flowId)) caches.set(job.flowId, new Map());
    if (flow.id === job.flowId && matches()) { errors = job.errors; renderResults(); }
    renderQueue();
    try {
      const workspace = await workbench.read();
      const result = await graph.execute(job.plan, { ...workspace, documentText: workbench.documentText }, live, caches.get(job.flowId), job.controller.signal, (id, data) => {
        if (['done', 'cached', 'paused'].includes(data.state)) job.completed.add(id);
        if (data.state === 'error') job.errors.push({ id, message: data.message });
        const prior = previous?.get(id);
        const changed = display.get(id)?.state !== data.state;
        display.set(id, data.stamp && data.stamp === prior?.stamp && prior.written ? { ...data, written: prior.written } : data);
        if (flow.id === job.flowId && runtimes.get(job.flowId) === display) {
          updateNode(id);
          if (!runnerRoot.hidden) runner.update(id, display.get(id));
          if (changed) { renderGroups(); drawWires(); drawMap(); }
        }
        if (data.state !== 'running' || !data.text) renderQueue();
      }, { confirmed: job.confirmed });
      job.state = result?.state || 'done';
      job.paused = result?.nodes;
    } catch (error) {
      job.state = job.controller.signal.aborted ? 'canceled' : 'error';
      if (job.state === 'error' && !job.errors.length) job.errors.push({ message: error.message });
      if (job.state === 'canceled') {
        display.forEach((entry, id) => { if (entry.state === 'running') display.set(id, { state: 'canceled' }); });
        if (flow.id === job.flowId && runtimes.get(job.flowId) === display) renderResults();
      }
    } finally {
      if (job.state === 'done' && flow.id === job.flowId) notify('工作流已完成。');
      activeJob = null;
      renderQueue();
      void processQueue();
    }
  }

  async function importFlow(file) {
    if (!file) return;
    try {
      if (file.size > 5_000_000) throw Error('工作流 JSON 超过 5 MB。');
      const imported = JSON.parse(await file.text());
      const next = graph.load(imported);
      next.nodes.forEach((node, index) => {
        if (typeof imported.nodes[index].label === 'string') node.label = imported.nodes[index].label.trim().slice(0, 80);
      });
      store.flows.push(next);
      useFlow(next);
      notify('已导入工作流。');
    } catch (error) { notify(`导入失败：${error.message}`); }
    finally { get('workflow-file').value = ''; }
  }

  function exportFlow() {
    flushSave();
    const json = JSON.stringify({ format: 'zhixu-node-workflow', version: 2, ...flow }, null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = element('a');
    link.href = url;
    link.download = `${flow.name.replace(/[\\/:*?"<>|]/g, ' ')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showLibrary(nodes) {
    get('tab-nodes').setAttribute('aria-pressed', nodes);
    get('tab-flows').setAttribute('aria-pressed', !nodes);
    get('node-library').hidden = !nodes;
    get('flow-library').hidden = nodes;
  }

  function setLibrary(open) {
    get('library-panel').hidden = !open;
    get('toggle-library').setAttribute('aria-expanded', open);
    if (open) showLibrary(false);
    drawWires();
  }

  get('flow-name').addEventListener('change', event => {
    const name = event.target.value.trim() || '未命名工作流';
    event.target.value = name;
    if (name !== flow.name) commit({ ...flow, name }, false);
  });
  get('tab-nodes').onclick = () => showLibrary(true);
  get('tab-flows').onclick = () => showLibrary(false);
  get('toggle-library').onclick = () => setLibrary(get('library-panel').hidden);
  get('new-flow').onclick = () => newFlow();
  document.querySelectorAll('[data-template]').forEach(button => {
    button.onclick = () => newFlow(button.dataset.template);
  });
  get('library-search').oninput = event => listNodes(get('node-list'), event.target.value);
  get('picker-search').oninput = event => listNodes(get('picker-list'), event.target.value, true);
  get('picker-search').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); get('picker-list').querySelector('button')?.click(); } };
  get('quick-add').onclick = quickAdd;
  get('auto-layout').onclick = autoLayout;
  get('guide-cancel').onclick = () => { closePicker(); canvas.focus({ preventScroll: true }); };
  get('empty-add').onclick = () => { const rect = canvas.getBoundingClientRect(); openPicker(rect.left + canvas.clientWidth / 2 - 75, rect.top + canvas.clientHeight / 3); };
  get('run-graph').onclick = () => enqueue();
  get('view-runner').onclick = () => setView('runner');
  get('view-canvas').onclick = () => setView('canvas');
  get('toggle-inspector').onclick = () => { inspectorClosed = !inspectorClosed; renderInspector(); };
  get('run-selection').onclick = () => enqueue([...selected]);
  get('group-selection').onclick = group;
  get('delete-selection').onclick = remove;
  get('toggle-queue').onclick = () => showQueue(get('queue-panel').hidden);
  get('close-queue').onclick = () => showQueue(false);
  get('import-flow').onclick = () => get('workflow-file').click();
  get('workflow-file').onchange = event => { void importFlow(event.target.files[0]); };
  get('export-flow').onclick = exportFlow;
  get('mode-hand').onclick = () => { mode = 'hand'; applyMode(); };
  get('mode-select').onclick = () => { mode = 'select'; applyMode(); };
  get('zoom-in').onclick = () => zoom(1.2);
  get('zoom-out').onclick = () => zoom(.83);
  get('fit-graph').onclick = () => fit();
  get('toggle-map').onclick = () => { const map = get('minimap'); map.hidden = !map.hidden; get('toggle-map').setAttribute('aria-pressed', !map.hidden); drawMap(); };
  get('minimap').onclick = event => {
    if (!mapBounds) return;
    const { left, top, scale } = mapBounds;
    camera.x = canvas.clientWidth / 2 - (left + (event.offsetX - 6) / scale) * camera.scale;
    camera.y = canvas.clientHeight / 2 - (top + (event.offsetY - 6) / scale) * camera.scale;
    updateView();
  };

  canvas.addEventListener('dragover', event => {
    if (event.dataTransfer.types.some(type => ['Files', 'application/x-zhixu-node'].includes(type))) event.preventDefault();
  });
  canvas.addEventListener('drop', event => {
    event.preventDefault();
    const type = event.dataTransfer.getData('application/x-zhixu-node');
    if (Object.hasOwn(graph.nodes, type)) addNode(type, world(event.clientX, event.clientY));
    else if (event.dataTransfer.files.length) void importFlow(event.dataTransfer.files[0]);
  });

  window.addEventListener('keydown', event => {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && ['enter', 'o', 's'].includes(key)) {
      event.preventDefault();
      if (key === 'enter') { document.activeElement?.blur(); enqueue(); }
      if (key === 'o') get('workflow-file').click();
      if (key === 's') { document.activeElement?.blur(); flushSave(); }
      return;
    }
    if (key === 'escape') { closePicker(); selected.clear(); selectedEdge = null; paintSelection(); canvas.focus(); return; }
    if (editable(event.target)) return;
    if (command && ['z', 'y', 'g', 'd', 'l'].includes(key)) {
      event.preventDefault();
      if (key === 'g') group();
      else if (key === 'd') duplicate();
      else if (key === 'l') autoLayout();
      else undo(key === 'y' || event.shiftKey);
    } else if (event.altKey && key === 'c') { event.preventDefault(); collapse(); }
    else if (key === 'delete' || key === 'backspace') { event.preventDefault(); remove(); }
    else if (key === 'h' || key === 'v') { mode = key === 'h' ? 'hand' : 'select'; applyMode(); }
    else if (key === ' ' && !event.target.closest('button, a')) { event.preventDefault(); space = true; applyMode(); }
    else if (key === '.') fit();
    else if (key === 'contextmenu' || key === 'f10' && event.shiftKey) { event.preventDefault(); get('empty-add').click(); }
  });
  window.addEventListener('keyup', event => { if (event.key === ' ') { space = false; applyMode(); } });
  window.addEventListener('blur', () => { space = false; applyMode(); flushSave(); });
  window.addEventListener('beforeunload', flushSave);
  window.addEventListener('pagehide', flushSave);
  document.addEventListener('blur', flushSave, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
  const watchCanvas = new ResizeObserver(() => {
    if (!gesture) geometry = null;
    drawWires();
    if (!gesture?.moved) drawMap();
  });
  watchCanvas.observe(canvas);

  listNodes(get('node-list'), '');
  store.active = flow.id;
  save();
  flushSave();
  setView(view);
  render();
  fitOnOpen();
  void refreshWorkspace();
})();
