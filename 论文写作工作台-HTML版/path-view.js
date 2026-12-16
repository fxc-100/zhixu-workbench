(() => {
  'use strict';
  const graph = window.zhixuWorkflowGraph;
  const specOf = n => graph.nodes[n.type] || { name: n.type, fields: [], outputs: {}, inputs: {} };
  const noteOf = n => specOf(n).fields.filter(f => f.type === 'text' || f.type === 'textarea').map(f => n.config && n.config[f.key]).filter(v => typeof v === 'string' && v.trim()).join('\n');
  const nameOf = node => node.label || specOf(node).name;
  function orderNodes(flow) {
    const idx = new Map(flow.nodes.map((n, i) => [n.id, i]));
    const indeg = new Map(flow.nodes.map(n => [n.id, 0]));
    const out = new Map(flow.nodes.map(n => [n.id, []]));
    flow.edges.forEach(e => { if (indeg.has(e.to) && out.has(e.from)) { indeg.set(e.to, indeg.get(e.to) + 1); out.get(e.from).push(e.to); } });
    const ready = flow.nodes.filter(n => indeg.get(n.id) === 0).map(n => n.id);
    const order = [];
    while (ready.length) {
      ready.sort((a, b) => idx.get(a) - idx.get(b));
      const id = ready.shift();
      order.push(id);
      out.get(id).forEach(t => { indeg.set(t, indeg.get(t) - 1); if (indeg.get(t) === 0) ready.push(t); });
    }
    const cyclic = order.length < flow.nodes.length;
    if (cyclic) flow.nodes.forEach(n => { if (!order.includes(n.id)) order.push(n.id); });
    return order;
  }

  const normType = t => {
    const map = { next: 'next', detour: 'detour', branch: 'branch', gap: 'gap', '补下一步': 'next', '绕卡点': 'detour', '加分支': 'branch', '挑漏洞': 'gap' };
    return typeof t === 'string' ? map[t.trim()] || null : null;
  };
  const squeeze = s => String(s || '').replace(/\s+/g, '');
  function quotesNote(reason, note) {
    const r = squeeze(reason), n = squeeze(note);
    if (!n) return false;
    const quotes = String(reason).match(/[「『"“']([^」』"”']{4,})[」』"”']/g) || [];
    if (quotes.some(q => n.includes(squeeze(q.slice(1, -1))))) return true;
    for (let i = 0; i + 8 <= n.length; i++) if (r.includes(n.slice(i, i + 8))) return true;
    return n.length < 8 && r.includes(n);
  }
  function parseList(text) {
    let raw = String(text || '').trim();
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) raw = fence[1].trim();
    try {
      const data = JSON.parse(raw);
      if (Array.isArray(data)) return data;
      if (data && Array.isArray(data.suggestions)) return data.suggestions;
    } catch { /* fall through */ }
    return null;
  }
  function audit(list, flow, ignored = []) {
    const byId = new Map(flow.nodes.map(n => [n.id, n]));
    const seen = new Set();
    const kept = [];
    for (const s of list) {
      if (!s || typeof s !== 'object') continue;
      const type = normType(s.type);
      if (!type || typeof s.attachTo !== 'string' || !byId.has(s.attachTo)) continue;
      const host = byId.get(s.attachTo);
      const spec = specOf(host);
      if (!spec.outputs.text && !spec.outputs.papers) continue;
      if (typeof s.title !== 'string' || !s.title.trim() || s.title.length > 80) continue;
      if (typeof s.note !== 'string' || !s.note.trim() || s.note.length > 400) continue;
      if (typeof s.reason !== 'string' || !s.reason.trim()) continue;
      if (!quotesNote(s.reason, noteOf(host))) continue;
      const title = s.title.trim();
      if (seen.has(title) || ignored.some(x => x.title === title)) continue;
      seen.add(title);
      kept.push({ type, attachTo: s.attachTo, title, note: s.note.trim(), reason: s.reason.trim() });
    }
    return kept.slice(0, 5);
  }
  function buildPrompt(flow, ignored, cap) {
    const order = orderNodes(flow);
    const byId = new Map(flow.nodes.map(node => [node.id, node]));
    const steps = order.map((id, i) => { const n = byId.get(id); return (i + 1) + '. [' + n.id + '] ' + nameOf(n) + '：' + (cap(noteOf(n), 200) || '（无笔记）'); }).join('\n');
    const links = flow.edges.map(e => byId.has(e.from) && byId.has(e.to) ? nameOf(byId.get(e.from)) + ' → ' + nameOf(byId.get(e.to)) : '').filter(Boolean).join('；') || '（无连线）';
    const negative = ignored.length ? '\n用户已忽略以下方向，不要重复类似建议：\n' + ignored.map(s => '- ' + s.title + '（' + s.note + '）').join('\n') + '\n' : '';
    return '你是论文写作参谋。顺着用户自己的思路做外延，不改写已有节点，不代写正文。\n下面是用户当前工作流的步骤清单（按依赖顺序）与连线：\n【步骤】\n' + steps + '\n【连线】\n' + links + '\n' + negative + '\n从四个视角各自独立地给建议：补下一步(next)、绕卡点(detour)、加分支(branch)、挑漏洞(gap)。共给 3–5 条。只输出 JSON 数组，不要任何其他文字。每条格式：\n{"type":"next|detour|branch|gap","attachTo":"必须是上面清单中真实存在的节点ID","title":"不超过20字的短标题","note":"一两句具体建议","reason":"必须用引号原样引用该挂点节点笔记里的原话，并说明为什么"}\nreason 中的引用必须逐字来自对应节点的笔记，否则该条会被丢弃。';
  }

  window.workbenchWorkflowIdeas = { buildPrompt, parseList, audit, noteOf };
})();
