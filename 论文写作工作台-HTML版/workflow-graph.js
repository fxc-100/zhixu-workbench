(() => {
  const input = (label, type = 'text', required = false) => ({ label, type, required });
  const output = (label, type = 'text') => ({ label, type });
  const nodes = {
    task: { name: '任务输入', category: '输入', lane: 'input', color: 'input', outputs: { text: output('任务文本') }, fields: [{ key: 'text', label: '任务或已有材料', type: 'textarea', placeholder: '输入研究主题、写作要求或已有材料…' }] },
    document: { name: '读取文档', category: '输入', lane: 'input', color: 'input', outputs: { text: output('文档内容'), papers: output('引用文献', 'papers') }, fields: [{ key: 'project', label: '工作台文档', type: 'project' }] },
    library: { name: '图书馆文献', category: '输入', lane: 'input', color: 'input', outputs: { papers: output('选中的文献', 'papers') }, fields: [{ key: 'records', label: '选取文献', type: 'library' }] },
    search: { name: '检索文献', category: '研究', lane: 'input', color: 'research', inputs: { query: input('主题文本') }, outputs: { papers: output('文献列表', 'papers') }, fields: [{ key: 'query', label: '检索词', type: 'text', placeholder: '填写关键词，或连接主题文本' }] },
    evidence: { name: '提取证据', category: '研究', lane: 'execute', color: 'research', inputs: { text: input('研究要求'), papers: input('文献列表', 'papers') }, outputs: { text: output('证据摘要') }, role: 'read', instruction: '提取与任务相关的证据和局限。区分摘要、题录和实际提供的原文，只有原文可核验才给出原文细节与页码。' },
    challenge: { name: '分析研究边界', category: '研究', lane: 'execute', color: 'research', inputs: { text: input('研究内容'), papers: input('文献列表', 'papers') }, outputs: { text: output('边界分析') }, role: 'challenge', instruction: '找出可能的反例、研究设计局限和结论适用边界。区分有依据的反例、假设与待核实的问题。' },
    outline: { name: '组织提纲', category: '写作', lane: 'execute', color: 'writing', inputs: { text: input('任务文本'), papers: input('参考文献', 'papers') }, outputs: { text: output('写作提纲') }, role: 'outline', instruction: '根据任务与材料拟定结构清晰的论文提纲，说明章节目标、逻辑和待补证据。' },
    merge: { name: '汇总文本', category: '写作', lane: 'execute', color: 'writing', inputs: { a: input('材料一', 'text', true), b: input('材料二'), c: input('材料三'), d: input('材料四') }, outputs: { text: output('合并文本') } },
    draft: { name: '生成预稿', category: '写作', lane: 'execute', color: 'writing', inputs: { task: input('任务文本', 'text', true), notes: input('提纲或证据'), papers: input('参考文献', 'papers') }, outputs: { text: output('预稿文本') }, role: 'delivery', instruction: '根据任务与已有材料撰写 Markdown 预稿。保留关键限制与可核验出处，缺少数据或证据的内容标为待补。此稿将交给审对节点复核，不是终稿。' },
    'input-review': { name: '复核输入', category: '写作', lane: 'review', color: 'writing', inputs: { task: input('任务指令', 'text', true), notes: input('补充材料'), papers: input('参考文献', 'papers') }, outputs: { text: output('输入复核意见'), verdict: output('输入结论') }, role: 'review', instruction: '检查任务指令是否明确、约束是否完整、所给文献是否足以支撑任务。指出缺失项与可执行的补充建议。不要执行任务本身。输出中把结论分成「可保留」「应修正」「待确认」三段。' },
    review: { name: '复核预结果', category: '写作', lane: 'review', color: 'writing', inputs: { draft: input('待核对预结果', 'text', true), notes: input('对照材料'), papers: input('参考文献', 'papers') }, outputs: { text: output('复核报告'), verdict: output('复核结论') }, role: 'review', instruction: '独立核对预结果中的事实、引文和所给证据。明确列出可保留、应修正和待确认的内容，逐项给出简短依据和修改建议，并把结论分成对应的三段。只有题录或摘要时，把需要全文才能确认的结论、页码和表号标为待核实。' },
    combine: { name: '结合定稿', category: '写作', lane: 'review', color: 'writing', inputs: { draft: input('预结果', 'text', true), inputVerdict: input('输入复核'), resultVerdict: input('结果复核'), papers: input('参考文献', 'papers') }, outputs: { text: output('终稿') }, role: 'delivery', fields: [{ key: 'mode', label: '合成方式', type: 'select', options: [['assemble', '确定性拼接（默认，不耗 AI）'], ['polish', 'AI 润色后输出']] }, { key: 'instruction', label: '补充要求', type: 'textarea', placeholder: '可选，例如章节顺序或文风' }], instruction: '综合预结果与两路复核意见生成终稿：采纳复核中明确要求修正的项，待确认项标注为待补，保持 [资料N] 标注。' },
    preview: { name: '预览结果', category: '输出', lane: 'output', color: 'output', inputs: { text: input('文本结果', 'text', true) }, sink: true },
    manuscript: { name: '写入文档', category: '输出', lane: 'output', color: 'output', inputs: { text: input('正文内容', 'text', true) }, fields: [{ key: 'project', label: '目标文档', type: 'target' }, { key: 'title', label: '新文档名称', type: 'text', placeholder: '写入新文档时填写' }], sink: true },
  };
  // 兼容旧工作流里的节点 type：核对材料 → 复核预结果
  const typeAliases = { review_old: 'review' };
  const canonicalType = type => Object.hasOwn(typeAliases, type) ? typeAliases[type] : type;
  const canonicalPortType = type => type === 'verdict' ? 'text' : type;
  const upgrade = flow => ({ ...flow, nodes: flow.nodes.map(node => ({ ...node, type: canonicalType(node.type) })) });
  Object.values(nodes).forEach(spec => {
    spec.inputs ||= {};
    spec.outputs ||= {};
    spec.fields ||= spec.role ? [{ key: 'instruction', label: '补充要求', type: 'textarea', placeholder: '可选，例如指定章节、长度或写作风格' }] : [];
  });

  const lengthLabels = { concise: '精简', standard: '标准', detailed: '详尽' };
  const lengthTargets = { concise: '约 250–500 字', standard: '约 600–1200 字', detailed: '约 1200–2400 字' };
  const defaultLengths = { outline: 'standard', draft: 'detailed', evidence: 'standard', challenge: 'concise', combine: 'detailed' };
  for (const [type, initialLength] of Object.entries(defaultLengths)) {
    const options = [initialLength, ...Object.keys(lengthLabels).filter(key => key !== initialLength)]
      .map(key => [key, lengthLabels[key]]);
    nodes[type].fields.push({ key: 'length', label: '输出篇幅', type: 'select', options });
  }
  nodes.search.fields.push(
    { key: 'source', label: '检索范围', type: 'select', options: [['wanfang', '万方'], ['multi', '综合多源'], ['mixed', '混合去重']] },
    { key: 'rows', label: '返回条数', type: 'select', options: [['4', '4 条'], ['8', '8 条'], ['12', '12 条']] },
  );

  function makeNode(type, x, y) {
    if (!Object.hasOwn(nodes, type)) throw Error(`找不到节点类型 ${type}。`);
    return { id: crypto.randomUUID(), type, x, y, config: {} };
  }

  const templates = [
    { id: 'literature-review', name: '文献综述全流程', description: '从主题和文献出发，提取证据、组织提纲、起草并复核。' },
    { id: 'chapter-draft', name: '论文章节起草', description: '结合当前章节与已有资料，起草并核对正文。' },
    { id: 'manuscript-review', name: '已有稿件深度审校与润色', description: '检查研究边界、事实与引用，整理可采纳的修订。' },
    { id: 'topic-outline', name: '选题破题与提纲规划', description: '从文献与研究空白出发，组织论文提纲。' },
    { id: 'proposal-reading', name: '开题报告 / 文献阅读速览', description: '提取多篇文献的证据与局限，整理开题所需材料。' },
  ];
  const templateSteps = {
    'literature-review': [
      ['papers', 'papers', 'evidence', 'papers'], ['task', 'text', 'evidence', 'text'],
      ['evidence', 'text', 'outline', 'text'], ['task', 'text', 'draft', 'task'],
      ['outline', 'text', 'merge', 'a'], ['evidence', 'text', 'merge', 'b'], ['merge', 'text', 'draft', 'notes'],
      ['papers', 'papers', 'draft', 'papers'], ['draft', 'text', 'review', 'draft'],
      ['papers', 'papers', 'review', 'papers'], ['draft', 'text', 'combine', 'draft'],
      ['review', 'verdict', 'combine', 'resultVerdict'], ['combine', 'text', 'preview', 'text'],
    ],
    'chapter-draft': [
      ['task', 'text', 'draft', 'task'], ['document', 'text', 'draft', 'notes'], ['papers', 'papers', 'draft', 'papers'],
      ['draft', 'text', 'review', 'draft'], ['papers', 'papers', 'review', 'papers'],
      ['draft', 'text', 'combine', 'draft'], ['review', 'verdict', 'combine', 'resultVerdict'], ['combine', 'text', 'preview', 'text'],
    ],
    'manuscript-review': [
      ['document', 'text', 'challenge', 'text'], ['papers', 'papers', 'challenge', 'papers'],
      ['document', 'text', 'review', 'draft'], ['challenge', 'text', 'review', 'notes'], ['papers', 'papers', 'review', 'papers'],
      ['document', 'text', 'combine', 'draft'], ['challenge', 'text', 'combine', 'inputVerdict'],
      ['review', 'verdict', 'combine', 'resultVerdict'], ['combine', 'text', 'preview', 'text'],
    ],
    'topic-outline': [
      ['task', 'text', 'evidence', 'text'], ['papers', 'papers', 'evidence', 'papers'],
      ['evidence', 'text', 'challenge', 'text'], ['task', 'text', 'merge', 'a'], ['challenge', 'text', 'merge', 'b'],
      ['merge', 'text', 'outline', 'text'], ['papers', 'papers', 'outline', 'papers'], ['outline', 'text', 'preview', 'text'],
    ],
    'proposal-reading': [
      ['task', 'text', 'evidence', 'text'], ['papers', 'papers', 'evidence', 'papers'],
      ['evidence', 'text', 'outline', 'text'], ['papers', 'papers', 'outline', 'papers'], ['outline', 'text', 'preview', 'text'],
    ],
  };

  function initial(name, template, context = {}) {
    const flow = { id: crypto.randomUUID(), name, nodes: [], edges: [], groups: [] };
    if (!template) return flow;
    if (Object.hasOwn(templateSteps, template)) return buildTemplate(flow, template, context);
    if (template === 'finalize') {
      const specs = [
        ['task', 60, 100], ['library', 60, 300],
        ['draft', 380, 180],
        ['input-review', 700, 60], ['review', 700, 300],
        ['combine', 1020, 180], ['preview', 1340, 180],
      ];
      flow.nodes = specs.map(([type, x, y]) => makeNode(type, x, y));
      flow.nodes[0].config.text = '在此填写研究主题与写作要求…';
      const [task, library, draft, inputReview, resultReview, combine, preview] = flow.nodes;
      const edges = [
        [task, 'text', draft, 'task'], [library, 'papers', draft, 'papers'],
        [task, 'text', inputReview, 'task'], [library, 'papers', inputReview, 'papers'],
        [draft, 'text', resultReview, 'draft'], [library, 'papers', resultReview, 'papers'],
        [draft, 'text', combine, 'draft'],
        [inputReview, 'verdict', combine, 'inputVerdict'],
        [resultReview, 'verdict', combine, 'resultVerdict'],
        [combine, 'text', preview, 'text'],
      ];
      let current = flow;
      for (const [from, out, to, into] of edges) current = connect(current, { from: from.id, out, to: to.id, into: into });
      return current;
    }
    const typeList = template === 'review' ? ['task', 'library', 'review', 'preview'] : ['task', 'search', 'draft', 'preview'];
    flow.nodes = typeList.map((type, index) => makeNode(type, 52 + index * 285, index === 1 ? 308 : 180));
    const [first, second, third, last] = flow.nodes;
    const edges = template === 'review' ? [
      [first, 'text', third, 'draft'], [second, 'papers', third, 'papers'], [third, 'text', last, 'text'],
    ] : [
      [first, 'text', second, 'query'], [first, 'text', third, 'task'],
      [second, 'papers', third, 'papers'], [third, 'text', last, 'text'],
    ];
    let current = flow;
    for (const [from, out, to, into] of edges) current = connect(current, { from: from.id, out, to: to.id, into });
    return current;
  }

  function buildTemplate(flow, template, { project, section, library = [] }) {
    const records = [...new Set([...(project?.records || []), ...library].map(record => record.id).filter(Boolean))].slice(0, 8);
    const task = templates.find(item => item.id === template);
    const defaults = {
      task: { text: [project?.title && '当前文档：' + project.title, section && '当前章节：' + section, task.description].filter(Boolean).join('\n') },
      document: { project: project?.id },
      papers: records.length ? { records } : { source: 'multi', rows: '8', query: project?.title || '' },
    };
    const edges = templateSteps[template];
    const keys = [...new Set(['task', ...edges.flatMap(([from, , to]) => [from, to])])];
    const lanes = { input: 0, execute: 1, review: 2, output: 3 };
    const row = [0, 0, 0, 0];
    const byKey = new Map();
    for (const key of keys) {
      if (key === 'document' && !project && template !== 'manuscript-review') continue;
      if (key === 'document' && !project) { byKey.set(key, byKey.get('task')); continue; }
      const type = key === 'papers' ? records.length ? 'library' : 'search' : key;
      const lane = lanes[nodes[type].lane];
      const node = makeNode(type, 60 + lane * 320, 100 + row[lane]++ * 255);
      Object.assign(node.config, defaults[key]);
      if (template === 'manuscript-review' && type === 'combine') node.config.mode = 'polish';
      if (template === 'proposal-reading' && type === 'evidence') node.config.instruction = '逐篇列出研究对象、核心论据和局限，再比较共识和分歧。';
      byKey.set(key, node);
      flow.nodes.push(node);
    }
    let next = flow;
    if (!records.length && !project) next = connect(next, { from: byKey.get('task').id, out: 'text', to: byKey.get('papers').id, into: 'query' });
    for (const [from, out, to, into] of edges) {
      if (byKey.has(from)) next = connect(next, { from: byKey.get(from).id, out, to: byKey.get(to).id, into });
    }
    return next;
  }

  function connect(flow, edge, remove) {
    const source = flow.nodes.find(node => node.id === edge.from);
    const target = flow.nodes.find(node => node.id === edge.to);
    const out = source && Object.hasOwn(nodes[source.type].outputs, edge.out) && nodes[source.type].outputs[edge.out];
    const into = target && Object.hasOwn(nodes[target.type].inputs, edge.into) && nodes[target.type].inputs[edge.into];
    if (!out || !into || canonicalPortType(out.type) !== canonicalPortType(into.type)) throw Error('请选择类型相同的输入和输出端口。');
    const edges = flow.edges.filter(link => link.id !== remove && !(link.to === edge.to && link.into === edge.into));
    const seen = new Set();
    function reaches(id) {
      if (id === edge.from) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return edges.some(link => link.from === id && reaches(link.to));
    }
    if (reaches(edge.to)) throw Error('这条连线会形成循环。');
    return { ...flow, edges: [...edges, { ...edge, id: crypto.randomUUID() }] };
  }

  function load(data) {
    if (data?.format !== 'zhixu-node-workflow' || ![1, 2].includes(data.version)) throw Error('请选择知序工作流 JSON 文件。');
    if (!Array.isArray(data.nodes) || !Array.isArray(data.edges) || data.nodes.length > 200 || data.edges.length > 800) throw Error('工作流节点或连线数据无效。');
    const result = initial(String(data.name || '导入的工作流').slice(0, 80));
    const ids = new Map();
    for (const node of data.nodes) {
      const type = canonicalType(node?.type);
      if (typeof node?.id !== 'string' || ids.has(node.id) || !Object.hasOwn(nodes, type)) throw Error('工作流包含未知或重复的节点。');
      const position = value => Number.isFinite(value) ? Math.max(-100000, Math.min(value, 100000)) : 0;
      const entry = makeNode(type, position(node.x), position(node.y));
      entry.collapsed = node.collapsed === true;
      if (node.pauseAfter === true) entry.pauseAfter = true;
      for (const field of nodes[entry.type].fields) {
        const value = node.config?.[field.key];
        if (field.type === 'library' && Array.isArray(value)) entry.config[field.key] = value.filter(item => typeof item === 'string').slice(0, 100);
        else if (typeof value === 'string') entry.config[field.key] = value.slice(0, 30000);
      }
      ids.set(node.id, entry.id);
      result.nodes.push(entry);
    }
    let flow = result;
    for (const edge of data.edges) {
      const next = { from: ids.get(edge?.from), out: edge?.out, to: ids.get(edge?.to), into: edge?.into };
      if (flow.edges.some(link => link.to === next.to && link.into === next.into)) throw Error('单个输入端口只能有一条连线。');
      flow = connect(flow, next);
    }
    for (const group of Array.isArray(data.groups) ? data.groups.slice(0, 100) : []) {
      const members = Array.isArray(group?.members) ? [...new Set(group.members.map(id => ids.get(id)).filter(Boolean))] : [];
      if (members.length > 1) flow.groups.push({ id: crypto.randomUUID(), name: String(group.name || '节点分组').slice(0, 60), members });
    }
    return flow;
  }

  function trace(flow, selected = []) {
    const targets = selected.length ? selected : flow.nodes.filter(node => nodes[node.type].sink).map(node => node.id);
    if (!targets.length) throw Error('请先添加「预览结果」或「写入文档」节点，也可以选择节点运行选中分支。');
    const index = new Map(flow.nodes.map(node => [node.id, node]));
    const dependencies = new Map(flow.nodes.map(node => [node.id, {}]));
    flow.edges.forEach(edge => { dependencies.get(edge.to)[edge.into] = edge; });
    const required = new Set();
    const errors = [];
    function visit(id) {
      if (required.has(id)) return;
      required.add(id);
      const node = index.get(id);
      if (!node) throw Error('选中的节点已被移除。');
      const links = dependencies.get(id);
      const spec = nodes[node.type];
      for (const [port, descriptor] of Object.entries(spec.inputs)) {
        if (descriptor.required && !links[port]) errors.push({ id, message: `「${spec.name}」缺少「${descriptor.label}」输入。` });
      }
      if (node.type === 'task' && !node.config.text?.trim()) errors.push({ id, message: '请填写任务输入。' });
      if (node.type === 'document' && !node.config.project) errors.push({ id, message: '请选择要读取的文档。' });
      if (node.type === 'library' && !node.config.records?.length) errors.push({ id, message: '请选取图书馆文献。' });
      if (node.type === 'search' && !node.config.query?.trim() && !links.query) errors.push({ id, message: '请为文献检索填写关键词或连接主题文本。' });
      if (spec.role && !Object.keys(links).length) errors.push({ id, message: `请先为「${spec.name}」连接材料。` });
      Object.values(links).forEach(link => visit(link.from));
    }
    targets.forEach(visit);
    return { targets, index, dependencies, required, total: required.size, errors };
  }

  function signature(flow) {
    return JSON.stringify([flow.nodes.map(({ id, type, config }) => [id, type, config]), flow.edges.map(({ from, out, to, into }) => [from, out, to, into])]);
  }

  function recordKey(record) {
    if (record.doi) return 'doi:' + String(record.doi).trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');
    if (record.docId) return 'doc:' + record.docId;
    return 'id:' + (record.id || record.sourceId || record.title);
  }

  function material(inputs) {
    const records = [];
    const indexes = new Map();
    const originals = new Map();
    const texts = Object.entries(inputs).flatMap(([key, value]) => {
      value.originals?.forEach((excerpt, id) => { if (excerpt || !originals.has(id)) originals.set(id, excerpt); });
      const remap = value.records?.map(record => {
        if (!record) return null;
        const identity = recordKey(record);
        if (!indexes.has(identity)) {
          records.push(record);
          indexes.set(identity, records.length);
        }
        return indexes.get(identity);
      });
      if (typeof value.text !== 'string') return [];
      const text = value.text.replace(/\[资料(\d+)\]/g, (_, position) => {
        const index = remap?.[Number(position) - 1];
        return index ? `[资料${index}]` : '〔出处待核〕';
      });
      return [{ key, text }];
    });
    return { records, texts, originals };
  }

  async function fillOriginals(records, originals, live, signal) {
    if (!live.readOriginal) return originals;
    await Promise.all(records.slice(0, 12).map(async record => {
      const id = recordKey(record);
      if (!originals.has(id)) originals.set(id, await live.readOriginal(record, signal));
    }));
    return originals;
  }

  function describeMaterial(records, originals, live) {
    if (!records.length) return '';
    const index = live.cap(live.describe(records), 1800);
    let remaining = 1900;
    const excerpts = records.flatMap((record, offset) => {
      const excerpt = originals.get(recordKey(record));
      if (!excerpt || remaining < 140) return [];
      const line = '[资料' + (offset + 1) + '] 原文切片：' + live.cap(excerpt, Math.min(650, remaining - 35));
      remaining -= line.length + 1;
      return [line];
    });
    return ['资料索引（未提供实际原文切片的条目仅能依据所列题录或摘要）', index, ...excerpts].filter(Boolean).join('\n');
  }

  // 审对结论采用文本端口，并保留独立的结构化预览。
  function toVerdict(text) {
    const source = String(text || '');
    const markers = ['可保留', '应修正', '待确认'];
    const positions = markers.map(label => ({ label, at: source.indexOf(label) })).filter(item => item.at >= 0);
    if (!positions.length) return source.slice(0, 400);
    positions.sort((a, b) => a.at - b.at);
    return positions.map((item, index) => {
      const start = item.at + item.label.length;
      const end = index + 1 < positions.length ? positions[index + 1].at : source.length;
      return `${item.label}：${source.slice(start, end).trim().replace(/^[：:、\s]+/, '')}`.slice(0, 1600);
    }).join('\n').slice(0, 4000);
  }

  function extractPending(text) {
    const source = String(text || '');
    const at = source.indexOf('待确认');
    if (at < 0) return '';
    const rest = source.slice(at + 3).split(/\n\s*(?:可保留|应修正|待确认)/)[0];
    const body = rest.trim().replace(/^[：:、\s]+/, '');
    return body ? `待确认清单\n${body.slice(0, 1200)}` : '';
  }

  async function execute(plan, workspace, live, cache, signal, report, { confirmed = new Set() } = {}) {
    const pending = new Map();
    const paused = new Set();
    const pauseSignal = Symbol('workflow-pause');
    function reportResult(node, state, result) {
      const shouldPause = node.pauseAfter && !confirmed.has(node.id);
      report(node.id, { state: shouldPause ? 'paused' : state, values: result.values, stamp: result.stamp });
      if (shouldPause) paused.add(node.id);
    }
    const catalog = new Map([...workspace.library || [], ...workspace.projects.flatMap(project => project.records || [])].map(item => [item.id, item]));
    function visit(id) {
      if (pending.has(id)) return pending.get(id);
      const node = plan.index.get(id);
      const links = Object.entries(plan.dependencies.get(id));
      const promise = (async () => {
        const entries = await Promise.all(links.map(async ([port, link]) => [port, link.out, await visit(link.from)]));
        signal.throwIfAborted();
        if (paused.size) throw pauseSignal;
        const inputs = Object.fromEntries(entries.map(([port, out, result]) => [port, result.values[out]]));
        const project = node.type === 'document' ? workspace.projects.find(item => item.id === node.config.project) : null;
        const papers = node.type === 'library' ? (node.config.records || []).map(item => catalog.get(item)).filter(Boolean) : null;
        const key = JSON.stringify([node.type, node.config, entries.map(([port, out, result]) => [port, out, result.stamp]), project?.html, project?.records, papers]);
        const previous = cache.get(id);
        if (previous?.key === key) {
          reportResult(node, 'cached', previous);
          return previous;
        }
        report(id, { state: 'running' });
        try {
          const values = await processNode(node, inputs, project, papers, workspace, live, signal, text => report(id, { state: 'running', text }));
          signal.throwIfAborted();
          const result = { key, stamp: crypto.randomUUID(), values };
          cache.set(id, result);
          reportResult(node, 'done', result);
          return result;
        } catch (error) {
          if (!signal.aborted) report(id, { state: 'error', message: error.message || '节点运行失败。' });
          throw error;
        }
      })();
      pending.set(id, promise);
      return promise;
    }
    await Promise.allSettled(plan.targets.map(visit));
    const settled = await Promise.allSettled(pending.values());
    signal.throwIfAborted();
    const failed = settled.find(item => item.status === 'rejected' && item.reason !== pauseSignal);
    if (failed) throw failed.reason;
    return paused.size ? { state: 'paused', nodes: [...paused] } : { state: 'done' };
  }

  async function processNode(node, inputs, project, papers, workspace, live, signal, stream) {
    const spec = nodes[node.type];
    if (node.type === 'task') return { text: { text: node.config.text, records: [] } };
    if (node.type === 'document') {
      if (!project) throw Error('选中的工作台文档已移除。');
      const records = project.records || [];
      return { text: { text: workspace.documentText(project, true), records }, papers: { records } };
    }
    if (node.type === 'library') {
      if (!papers.length) throw Error('选中的文献已找不到，请重新选择。');
      const originals = await fillOriginals(papers, new Map(), live, signal);
      return { papers: { records: papers, originals } };
    }
    if (node.type === 'search') {
      const query = (node.config.query?.trim() || inputs.query?.text.trim() || '').slice(0, 100).toWellFormed();
      if (!query) throw Error('检索主题为空。');
      return { papers: { records: await live.findPapers(query, signal, node.config) } };
    }
    if (spec.sink) return { text: inputs.text };
    const { records, texts, originals } = material(inputs);
    if (node.type === 'evidence' || node.type === 'draft') await fillOriginals(records, originals, live, signal);
    const length = Object.hasOwn(lengthLabels, node.config.length) ? node.config.length : defaultLengths[node.type];
    const lengthHint = length && '篇幅档位：' + lengthLabels[length] + '，' + lengthTargets[length] + '，按任务所需完整展开。';
    if (node.type === 'merge') return { text: { text: texts.map(item => item.text).join('\n\n'), records, originals } };
    if (node.type === 'combine') {
      const content = Object.fromEntries(texts.map(({ key, text }) => [key, text]));
      const draft = content.draft || '';
      const notes = [content.inputVerdict && `【输入复核】\n${content.inputVerdict}`,
        content.resultVerdict && `【结果复核】\n${content.resultVerdict}`].filter(Boolean).join('\n\n');
      const pending = [extractPending(content.inputVerdict), extractPending(content.resultVerdict)].filter(Boolean).join('\n');
      if (node.config.mode === 'polish') {
        const prompt = [spec.instruction, lengthHint, node.config.instruction && `补充要求：${live.cap(node.config.instruction, 600)}`,
          `预结果：\n${live.cap(draft, 3300)}`, notes && `复核意见：\n${live.cap(notes, 1700)}`,
          live.cap(describeMaterial(records, originals, live), 2050)].filter(Boolean).join('\n\n');
        const text = await live.generate(spec.role, prompt, signal, stream, { length });
        return { text: { text: pending ? `${text}\n\n${pending}` : text, records, originals } };
      }
      const composed = ['# 终稿', draft.trim(), notes && `## 审对意见（结合依据）\n${notes}`, pending].filter(Boolean).join('\n\n');
      return { text: { text: composed, records, originals } };
    }
    const supplied = texts.map(item => `【${spec.inputs[item.key].label}】\n${live.cap(item.text, 3200)}`).join('\n\n');
    const prompt = [spec.instruction, '请在现有材料范围内工作。用资料索引里的 [资料N] 标注依据。', lengthHint,
      node.config.instruction && `补充要求：${live.cap(node.config.instruction, 600)}`, live.cap(supplied, 3350),
      describeMaterial(records, originals, live)].filter(Boolean).join('\n\n');
    let text;
    try { text = await live.generate(spec.role, prompt, signal, stream, { length }); }
    catch (error) {
      const upstreamFailure = error.status >= 500;
      const searchFailure = spec.role === 'search' && (upstreamFailure || [402, 429].includes(error.status));
      if (signal.aborted || !(searchFailure || spec.role === 'review' && upstreamFailure)) throw error;
      text = await live.generate(spec.role, prompt, signal, stream, { fallback: true, length });
    }
    const values = { text: { text, records, originals } };
    if (spec.outputs.verdict) values.verdict = { text: toVerdict(text), records, originals };
    return values;
  }

  window.zhixuWorkflowGraph = { nodes, templates, initial, makeNode, connect, load, upgrade, trace, signature, execute, toVerdict };
})();
