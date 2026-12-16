(() => {
  'use strict';
  window.ZhixuModules ||= {};
  window.ZhixuModules.createWorkflowRunner = function createWorkflowRunner(deps) {
    const { root, graph, workspace, getFlow, getData, getStatus, createTemplate, fieldFor,
      setPause, saveRevision, runFrom, resume, stop, notice } = deps;
    const stages = new Map();
    let structure = '', oldProjects, oldLibrary;
    let writeResult;

    function make(tag, className, text) {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (text !== undefined) el.textContent = text;
      return el;
    }

    function button(text, click, className = 'button') {
      const el = make('button', className, text);
      el.type = 'button';
      el.addEventListener('click', click);
      return el;
    }

    const shell = make('div', 'runner-shell');
    const chooser = make('details', 'runner-templates');
    chooser.open = true;
    chooser.append(make('summary', '', '从学术写作模板开始'));
    const tiles = make('div', 'runner-tiles');
    for (const template of graph.templates) {
      const tile = button('', async () => {
        tile.disabled = true;
        try { await createTemplate(template); chooser.open = false; }
        catch (error) { notice(error.message); }
        finally { tile.disabled = false; }
      }, 'runner-tile');
      tile.append(make('strong', '', template.name), make('span', '', template.description));
      tiles.append(tile);
    }
    chooser.append(tiles);
    const header = make('header', 'runner-heading');
    const title = make('h1');
    const context = make('p');
    const status = make('div', 'runner-status');
    status.setAttribute('role', 'status');
    const actions = make('div', 'runner-actions');
    header.append(title, context, status, actions);
    const steps = make('ol', 'runner-steps');
    const dialog = make('dialog', 'runner-dialog');
    const form = make('form');
    const dialogTitle = make('h2', '', '写入正文');
    dialogTitle.id = 'workflow-write-title';
    dialog.setAttribute('aria-labelledby', dialogTitle.id);
    const mode = make('select');
    for (const [value, label] of [['section', '插入当前文档指定章节'], ['append', '追加当前文档末尾'], ['new', '新建文档']]) mode.add(new Option(label, value));
    const section = make('select');
    const newTitle = make('input');
    newTitle.maxLength = 80;
    function label(text, control) {
      const wrapper = make('label', 'runner-label');
      wrapper.append(make('span', '', text), control);
      return wrapper;
    }
    const sectionField = label('目标章节', section);
    const titleField = label('新文档名称', newTitle);
    const feedback = make('p', 'runner-write-error');
    feedback.setAttribute('role', 'alert');
    const save = make('button', 'button primary', '确认写入');
    save.type = 'submit';
    const cancel = button('取消', () => dialog.close());
    const dialogActions = make('div', 'runner-actions');
    dialogActions.append(cancel, save);
    const preview=make('details','runner-write-preview');
    const proposed=make('ins');
    proposed.style.cssText='display:block;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;max-height:24vh;text-decoration:none';
    preview.append(make('summary','','新增正文'),proposed);
    form.append(dialogTitle, label('写入方式', mode), sectionField, titleField, preview, feedback, dialogActions);
    dialog.append(form);
    shell.append(chooser, header, steps);
    root.append(shell, dialog);

    mode.onchange = () => {
      sectionField.hidden = mode.value !== 'section';
      titleField.hidden = mode.value !== 'new';
      feedback.textContent = '';
    };
    form.onsubmit = async event => {
      event.preventDefault();
      save.disabled = true;
      cancel.disabled = true;
      feedback.textContent = '';
      try {
        const { project, value, node, stamp } = writeResult;
        const creating = mode.value === 'new';
        const targetSection = mode.value === 'section' ? section.value : '';
        const saved = await workspace.write({ markdown: value.text, records: value.records || [] }, {
          id: creating ? '' : project?.id, title: creating ? newTitle.value.trim() : '',
          section: targetSection, expectedHtml: creating ? '' : project?.html,
          marker: 'workflow-' + node.id + '-' + stamp + '-' + mode.value + '-' + targetSection,
        });
        dialog.close();
        notice('已写入「' + saved.title + '」。');
        deps.refresh();
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        save.disabled = false;
        cancel.disabled = false;
      }
    };
    dialog.addEventListener('cancel', event => { if (save.disabled) event.preventDefault(); });

    async function openWrite(node, value, stamp) {
      try {
        const state = await workspace.read();
        const project = state.projects.find(item => item.id === state.current);
        const headings = workspace.sections(project);
        section.replaceChildren(...headings.map((name, index) => new Option(name, String(index))));
        mode.options[0].disabled = !headings.length;
        mode.options[1].disabled = !project;
        mode.value = headings.length ? 'section' : project ? 'append' : 'new';
        newTitle.value = getFlow().name.slice(0, 80);
        proposed.textContent=value.text;
        preview.open=true;
        writeResult = { project: project && {...project}, node, value, stamp };
        mode.onchange();
        dialog.showModal();
      } catch (error) { notice(error.message); }
    }

    function ordered(flow) {
      const seen = new Set();
      const index = new Map(flow.nodes.map(node => [node.id, node]));
      const inputs = new Map();
      for (const edge of flow.edges) {
        if (!inputs.has(edge.to)) inputs.set(edge.to, []);
        inputs.get(edge.to).push(edge.from);
      }
      const result = [];
      function add(node) {
        if (!node || seen.has(node.id)) return;
        seen.add(node.id);
        (inputs.get(node.id) || []).forEach(id => add(index.get(id)));
        result.push(node);
      }
      flow.nodes.forEach(add);
      return result;
    }

    const labels = { pending: '等待运行', running: '生成中', paused: '待确认', done: '完成', cached: '已复用', canceled: '已停止', error: '运行出错' };

    function render() {
      const flow = getFlow(), data = getData();
      title.textContent = flow.name;
      const project = data.projects.find(item => item.id === data.current);
      context.textContent = [project?.title && '当前文档 · ' + project.title,
        data.library.length ? '图书馆 ' + data.library.length + ' 篇文献' : '图书馆暂无文献'].filter(Boolean).join('　');
      const key = JSON.stringify([flow.id, flow.nodes.map(node => [node.id, node.label]), flow.edges.map(edge => edge.id)]);
      if (key === structure && oldProjects === data.projects && oldLibrary === data.library) {
        for (const node of flow.nodes) {
          const row = stages.get(node.id);
          const fields = row?.li.querySelector('.runner-fields');
          if (!fields) continue;
          for (const control of fields.querySelectorAll('[data-field]')) {
            if (control === document.activeElement) continue;
            const value = node.config[control.dataset.field];
            if (control.multiple) {
              for (const option of control.options) option.selected = value?.includes(option.value) || false;
            } else {
              const entry = graph.nodes[node.type].fields.find(field => field.key === control.dataset.field);
              control.value = value || entry.options?.[0]?.[0] || '';
            }
          }
          const pause = fields.querySelector('.runner-pause input');
          if (pause) pause.checked = Boolean(node.pauseAfter);
        }
        return;
      }
      structure = key;
      oldProjects = data.projects;
      oldLibrary = data.library;
      stages.clear();
      const list = ordered(flow).map((node, index) => {
        const spec = graph.nodes[node.type];
        const li = make('li', 'runner-step');
        li.dataset.runnerNode = node.id;
        li.dataset.runnerType = node.type;
        const head = make('div', 'runner-step-heading');
        const name = make('h2', '', node.label || spec.name);
        const badge = make('span', 'runner-step-status', '就绪');
        head.append(make('span', 'runner-step-number', String(index + 1)), name, badge);
        const fields = make('div', 'runner-fields');
        for (const field of spec.fields) fields.append(fieldFor(node, field, data));
        if (!spec.sink) {
          const pause = make('input');
          pause.type = 'checkbox';
          pause.checked = Boolean(node.pauseAfter);
          pause.onchange = () => setPause(node.id, pause.checked);
          const pauseLabel = make('label', 'runner-pause');
          pauseLabel.append(pause, '跑完暂停等我确认');
          fields.append(pauseLabel);
        }
        const output = make('div', 'runner-output');
        li.append(head);
        if (fields.childElementCount) li.append(fields);
        li.append(output);
        stages.set(node.id, { li, badge, output, state: undefined });
        return li;
      });
      steps.replaceChildren(...list);
    }

    function editOutput(node, values, view) {
      if (view.querySelector('.runner-revision')) return;
      const editor = make('div', 'runner-revision');
      const text = typeof values.text?.text === 'string' ? make('textarea') : null;
      const selected = new Set((values.papers?.records || []).map(record => record.id));
      const papers = new Map([...(values.papers?.records || []), ...getData().library].filter(record => record.id).map(record => [record.id, record]));
      if (text) {
        text.value = values.text.text;
        text.rows = 7;
        editor.append(label('修改本步输出', text));
      }
      if (values.papers) {
        const search = make('input');
        search.type = 'search';
        const choices = make('div', 'runner-paper-choices');
        function filter() {
          const query = search.value.toLocaleLowerCase();
          choices.replaceChildren(...[...papers.values()].filter(record => record.title?.toLocaleLowerCase().includes(query)).map(record => {
            const item = make('label', 'runner-pause'), check = make('input');
            check.type = 'checkbox';
            check.checked = selected.has(record.id);
            check.onchange = () => check.checked ? selected.add(record.id) : selected.delete(record.id);
            item.append(check, record.title);
            return item;
          }));
        }
        search.oninput = filter;
        filter();
        editor.append(label('筛选并调整本步文献', search), choices);
      }
      const editActions = make('div', 'runner-actions');
      editActions.append(button('取消', () => editor.remove()), button('保存修改', () => {
        saveRevision(node.id, {
          ...(text ? { text: text.value } : {}),
          ...(values.papers ? { records: [...selected].map(id => papers.get(id)) } : {}),
        });
      }, 'button primary'));
      editor.append(editActions);
      view.append(editor);
      (text || editor.querySelector('input'))?.focus();
    }

    function update(id, state) {
      const row = stages.get(id);
      if (!row || row.state === state) return;
      row.state = state;
      row.li.dataset.state = state?.state || '';
      row.badge.textContent = labels[state?.state] || '就绪';
      const node = getFlow().nodes.find(item => item.id === id);
      const output = row.output;
      if (!state) { output.replaceChildren(); return; }
      if (state.state === 'running' && state.text) {
        const existing = output.querySelector('.runner-stream') || make('pre', 'runner-stream');
        existing.textContent = state.text;
        if (!existing.parentNode) output.replaceChildren(existing);
        return;
      }
      output.replaceChildren();
      if (state.message) output.append(make('p', 'runner-write-error', state.message));
      const values = state.values;
      if (!values) return;
      const result = values.text;
      if (result?.text) {
        const markdown = make('div', 'runner-markdown');
        markdown.append(workspace.renderMarkdown(result.text, result.records));
        output.append(markdown);
      }
      if (values.papers) {
        const list = make('ul', 'runner-references');
        for (const record of values.papers.records) list.append(make('li', '', record.title || '未命名文献'));
        output.append(list.childElementCount ? list : make('p', '', '本步未找到文献。'));
      }
      const tools = make('div', 'runner-actions');
      if (result?.text) {
        tools.append(button('写入正文', () => void openWrite(node, result, state.stamp)), button('复制 Markdown', async () => {
          try { await navigator.clipboard.writeText(result.text); notice('已复制 Markdown。'); }
          catch { notice('剪贴板不可用，请选中结果后复制。'); }
        }));
      }
      if (!graph.nodes[node.type].sink && state.state !== 'running') {
        tools.append(button('修改输出', () => editOutput(node, values, output)), button('从本步重跑下游', () => runFrom(id)));
      }
      if (tools.childElementCount) output.append(tools);
    }

    let jobKey;
    function updateStatus() {
      const job = getStatus();
      const key = [job?.state || '', job?.completed.size || 0, job?.plan.total || 0].join('/');
      if (jobKey === key) return;
      jobKey = key;
      status.textContent = job ? labels[job.state] + '　' + job.completed.size + ' / ' + job.plan.total : '';
      actions.replaceChildren();
      if (job?.state === 'paused') actions.append(button('确认并继续', resume, 'button primary'), button('停止并保留已完成步骤', stop));
      if (job?.state === 'running' || job?.state === 'pending') actions.append(button('停止并保留已完成步骤', stop));
    }

    return { render, update, updateStatus };
  };
})();
