(() => {
  'use strict';
  window.ZhixuModules ||= {};
  window.ZhixuModules.createWorkflowInspector = function createWorkflowInspector(deps) {
    const { root, graph, workspace, live, getFlow, getData, getRuntime, fieldFor, setPause,
      rename, setRecords, saveRevision, runStep, runFrom, adopt, close, notice } = deps;
    let nodeId = '', shownState, ideasRequest, ideaFlowId;
    const rejected = [];
    const make = (tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    function button(text, action, cls = 'button') {
      const item = make('button', cls, text);
      item.type = 'button';
      item.onclick = action;
      return item;
    }
    function label(text, field) {
      const wrapper = make('label', 'runner-label');
      wrapper.append(make('span', '', text), field);
      return wrapper;
    }
    function libraryPicker(records, chosen, change) {
      const container = make('div', 'inspector-library');
      const search = make('input');
      search.type = 'search';
      search.placeholder = '按题名、作者或 DOI 筛选';
      const list = make('div', 'inspector-library-list');
      const info = make('p', 'runner-step-status');
      const selected = new Set(chosen);
      const refresh = () => {
        const query = search.value.trim().toLocaleLowerCase();
        const filtered = records.filter(item => [item.title, item.author, item.doi].filter(Boolean).join(' ').toLocaleLowerCase().includes(query));
        list.replaceChildren(...filtered.map(item => {
          const row = make('label', 'runner-pause');
          const check = make('input');
          check.type = 'checkbox';
          check.value = item.id;
          check.checked = selected.has(item.id);
          check.onchange = () => {
            if (check.checked) selected.add(item.id);
            else selected.delete(item.id);
            info.textContent = '已选 ' + selected.size + ' 篇';
            change?.([...selected]);
          };
          row.append(check, make('span', '', item.title || '未命名文献'));
          return row;
        }));
        if (!filtered.length) list.append(make('p', 'runner-step-status', '没有匹配的文献。'));
        info.textContent = '已选 ' + selected.size + ' 篇';
      };
      search.oninput = refresh;
      refresh();
      container.append(label('筛选文献', search), info, list);
      return { container, selected };
    }

    const head = make('div', 'inspector-heading');
    const heading = make('h2');
    const collapse = button('收起', close);
    collapse.setAttribute('aria-label', '收起节点详情');
    head.append(heading, collapse);
    const config = make('div', 'inspector-config');
    const result = make('div', 'inspector-result');
    const ideas = make('div', 'inspector-ideas');
    root.append(head, config, result, ideas);

    function show(node) {
      if (!node) {
        ideasRequest?.abort();
        nodeId = '';
        return;
      }
      const spec = graph.nodes[node.type];
      heading.textContent = node.label || spec.name;
      if (nodeId === node.id) { update(node.id, getRuntime(node.id)); return; }
      ideasRequest?.abort();
      nodeId = node.id;
      shownState = null;
      const data = getData();
      const name = make('input');
      name.value = node.label || '';
      name.placeholder = spec.name;
      name.maxLength = 80;
      name.onchange = () => rename(node.id, name.value.trim());
      const fields = [label('节点名称', name)];
      for (const field of spec.fields) {
        if (field.type !== 'library') { fields.push(fieldFor(node, field, data)); continue; }
        const catalog = new Map([...data.library, ...data.projects.flatMap(project => project.records || [])].filter(record => record.id).map(record => [record.id, record]));
        fields.push(libraryPicker([...catalog.values()], node.config[field.key] || [], ids => setRecords(node.id, field.key, ids)).container);
      }
      const pause = make('input');
      pause.type = 'checkbox';
      pause.checked = Boolean(node.pauseAfter);
      pause.onchange = () => setPause(node.id, pause.checked);
      const pauseLabel = make('label', 'runner-pause');
      pauseLabel.append(pause, '跑完暂停等我确认');
      if (!spec.sink) fields.push(pauseLabel);
      const actions = make('div', 'runner-actions');
      actions.append(button('单步运行', () => runStep(node.id), 'button primary'), button('从此步重跑下游', () => runFrom(node.id)));
      config.replaceChildren(...fields, actions);

      if (ideaFlowId !== getFlow().id) { ideaFlowId = getFlow().id; rejected.length = 0; }
      const suggestionList = make('div', 'inspector-idea-results');
      const status = make('p', 'runner-step-status');
      status.setAttribute('role', 'status');
      const expand = button('AI 思路扩展建议', async () => {
        const helper = window.workbenchWorkflowIdeas;
        const flow = getFlow();
        if (!flow.nodes.some(item => helper.noteOf(item).trim())) { status.textContent = '先给节点填写任务或补充要求，让建议引用你的原话。'; return; }
        expand.disabled = true;
        status.textContent = '正在生成建议…';
        const controller = new AbortController();
        ideasRequest = controller;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
        try {
          const prompt = helper.buildPrompt(flow, rejected, live.cap);
          const reply = await live.generate('outline', prompt, signal);
          signal.throwIfAborted();
          const parsed = helper.parseList(reply);
          if (!parsed) throw Error('没有读到有效的建议列表，请重试。');
          const suggestions = helper.audit(parsed, getFlow(), rejected);
          status.textContent = suggestions.length ? '可采纳 ' + suggestions.length + ' 条建议' : '本次建议未通过笔记引用核对。';
          suggestionList.replaceChildren(...suggestions.map(suggestion => {
            const card = make('article', 'inspector-idea');
            const actions = make('div', 'runner-actions');
            actions.append(button('采纳为节点', () => {
              if (adopt(suggestion)) card.remove();
            }, 'button primary'), button('忽略', () => { rejected.push(suggestion); card.remove(); }));
            card.append(make('strong', '', suggestion.title), make('p', '', suggestion.note), make('p', 'runner-step-status', suggestion.reason), actions);
            return card;
          }));
        } catch (error) {
          if (!controller.signal.aborted) status.textContent = error.message || '建议生成失败。';
        } finally { expand.disabled = false; }
      });
      ideas.replaceChildren(expand, status, suggestionList);
      update(node.id, getRuntime(node.id));
    }

    function update(id, state) {
      if (id !== nodeId || shownState === state) return;
      shownState = state;
      const values = state?.values;
      if (state?.state === 'running' && state.text) {
        const running = result.querySelector('.runner-stream') || make('pre', 'runner-stream');
        running.textContent = state.text;
        if (!running.parentNode) result.replaceChildren(running);
        return;
      }
      result.replaceChildren();
      if (state?.message) result.append(make('p', 'runner-write-error', state.message));
      if (!values) return;
      if (values.text?.text) {
        const markdown = make('div', 'runner-markdown');
        markdown.append(workspace.renderMarkdown(values.text.text, values.text.records));
        result.append(markdown);
      }
      if (values.verdict?.text) {
        const verdict = make('div', 'verdict-card');
        verdict.append(make('strong', '', '审对结论'), workspace.renderMarkdown(values.verdict.text, values.verdict.records));
        result.append(verdict);
      }
      if (values.papers) {
        const list = make('ul');
        for (const record of values.papers.records) list.append(make('li', '', record.title));
        result.append(list);
      }
      result.append(button('人工修订', () => {
        if (result.querySelector('.runner-revision')) return;
        const form = make('div', 'runner-revision');
        let text, picker, sources;
        if (values.text?.text !== undefined) {
          text = make('textarea');
          text.value = values.text.text;
          text.rows = 8;
          form.append(label('修订文本', text));
        }
        if (values.papers) {
          sources = new Map([...getData().library, ...values.papers.records].filter(record => record.id).map(record => [record.id, record]));
          picker = libraryPicker([...sources.values()], values.papers.records.map(record => record.id));
          form.append(picker.container);
        }
        const actions = make('div', 'runner-actions');
        actions.append(button('取消', () => form.remove()), button('保存修改', () => saveRevision(id, {
          ...(text ? { text: text.value } : {}),
          ...(picker ? { records: [...picker.selected].map(key => sources.get(key)) } : {}),
        }), 'button primary'));
        form.append(actions);
        result.append(form);
        form.querySelector('textarea,input')?.focus();
      }));
    }

    return { show, update };
  };
})();
