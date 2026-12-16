(() => {
  const embedded = new URLSearchParams(location.search).get('embedded') === '1' && parent !== window;
  const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const maxDocuments = workspace => Math.max(1, Number(workspace?.preferences?.maxDocuments) || 20);
  let standaloneEngine;
  let pendingWrite = Promise.resolve();

  function bridge() {
    if (!embedded) return null;
    if (!parent.workbenchWorkflowBridge) throw Error('主工作台尚未就绪。');
    return parent.workbenchWorkflowBridge;
  }

  function engine() {
    return standaloneEngine ||= window.ZhixuModules.createStorageEngine({ uid: newId });
  }

  async function read(id) {
    const host = bridge();
    if (host) return host.read(id);
    const storage = engine();
    await storage.flushIdbWrites();
    const workspace = storage.loadInitialState();
    if (storage.needsInitialHydration()) await storage.hydrateAll(workspace);
    if (id) await storage.ensureProjectHydrated(id, workspace);
    return workspace;
  }

  function markup(html) {
    const template = document.createElement('template');
    template.innerHTML = html || '';
    return template.content;
  }

  function documentText(project, cite = false) {
    const body = markup(project?.html);
    body.querySelectorAll('style,script').forEach(node => node.remove());
    if (cite) {
      const indexes = new Map((project.records || []).map((record, index) => [record.id, index + 1]));
      body.querySelectorAll('[data-cite]').forEach(node => {
        const index = indexes.get(node.dataset.cite);
        node.textContent = index ? `[资料${index}]` : '〔出处待核〕';
      });
    }
    return [...body.childNodes].map(node => node.textContent.trim()).filter(Boolean).join('\n');
  }

  function headings(body) {
    return [...body.children].filter(node => /^H[1-6]$/.test(node.tagName));
  }

  function sections(project) {
    return headings(markup(project?.html)).map(node => node.textContent.trim() || '未命名章节');
  }

  function sameRecord(left, right) {
    if (left.id && left.id === right.id) return true;
    if (left.doi && right.doi) return String(left.doi).toLowerCase() === String(right.doi).toLowerCase();
    if (left.docId && right.docId) return left.docId === right.docId;
    if (left.sourceId && right.sourceId) return left.sourceId === right.sourceId;
    return false;
  }

  function markdownBody(markdown) {
    const sanitize = html => DOMPurify.sanitize(html, {
      FORBID_TAGS: ['img', 'input', 'form', 'style', 'svg', 'math'],
      FORBID_ATTR: ['id', 'name', 'class', 'style'],
      ALLOW_DATA_ATTR: false,
    });
    const html = EasyMDE.prototype.markdown.call({ options: { renderingConfig: { sanitizerFunction: sanitize } } }, markdown);
    return markup(html);
  }

  function renderMarkdown(markdown, records = []) {
    const body = markdownBody(markdown);
    citeText(body, match => {
      const badge = document.createElement('span');
      const record = records[Number(match[1]) - 1];
      badge.className = 'workflow-citation';
      badge.textContent = record ? match[0] : '〔出处待核〕';
      if (record) badge.title = record.title || match[0];
      return badge;
    });
    return body;
  }

  function citeText(body, citation) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const citeNodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement?.closest('pre,code,a') && /\[资料\d+\]/.test(node.textContent)) citeNodes.push(node);
    }
    for (const node of citeNodes) {
      const next = document.createDocumentFragment();
      let start = 0;
      for (const match of node.textContent.matchAll(/\[资料(\d+)\]/g)) {
        next.append(node.textContent.slice(start, match.index));
        start = match.index + match[0].length;
        next.append(citation(match));
      }
      next.append(node.textContent.slice(start));
      node.replaceWith(next);
    }
  }

  function makeContent(result, records, library) {
    const body = markdownBody(result.markdown);
    citeText(body, match => {
      const record = result.records?.[Number(match[1]) - 1];
      if (!record) return '〔出处待核〕';
      let item = records.find(saved => sameRecord(saved, record));
      if (!item) {
        const saved = library.find(saved => sameRecord(saved, record));
        item = { ...record, ...saved, id: saved?.id || record.id || newId(), savedAt: Date.now() };
        records.push(item);
      }
      const cite = document.createElement('span');
      cite.dataset.cite = item.id;
      cite.contentEditable = 'false';
      cite.tabIndex = 0;
      cite.setAttribute('role', 'button');
      cite.textContent = '[引用]';
      return cite;
    });
    if (!body.firstElementChild) {
      const paragraph = document.createElement('p');
      paragraph.append(body);
      body.append(paragraph);
    }
    return body;
  }

  function prepareWrite(workspace, result, { id, title, section = '', expectedHtml, marker }) {
    let project = workspace.projects.find(item => item.id === id);
    if (id && !project) throw Error('目标文档已移除，请重新选择。');
    if (project?._idbBody || project?._idbRecords) throw Error('目标文档尚未完整加载，请重试。');
    if (!project) {
      const limit = maxDocuments(workspace);
      if (workspace.projects.length >= limit) throw Error(`我的文档已达 ${limit} 份上限，请选已有文档。`);
      if (!title) throw Error('请填写新文档名称。');
      project = { id: newId(), title, html: '', records: [], style: 'GB/T 7714' };
    }
    let snapshot;
    const before = project.html || '';
    const template = document.createElement('template');
    template.innerHTML = before;
    if (!marker || !template.content.getElementById(marker)) {
      if (id && expectedHtml !== undefined && before !== expectedHtml) throw Error('目标文档刚刚发生变化，请重新选择追加位置。');
      const records = [...(project.records || [])];
      const body = makeContent(result, records, workspace.library || []);
      if (marker) body.firstElementChild.id = marker;
      let after = null;
      if (section !== '') {
        const outline = headings(template.content);
        const index = Number(section);
        const heading = outline[index];
        if (!heading) throw Error('目标章节已变化，请重新选择。');
        after = outline.slice(index + 1).find(node => node.tagName <= heading.tagName) || null;
      }
      template.content.insertBefore(body, after);
      if (before && workspace.snapshots?.[project.id]?.[0]?.html !== before) {
        snapshot = { ts: Date.now(), html: before, title: project.title, chars: documentText(project).replace(/\s/g, '').length, manual: false };
      }
      project = { ...project, html: template.innerHTML, records };
    }
    return { project, snapshot };
  }

  function write(result, options) {
    const commit = async () => {
      const prepare = workspace => prepareWrite(workspace, result, options);
      const host = bridge();
      if (host) return host.write(options.id, prepare);
      const workspace = await read(options.id);
      const { project, snapshot } = prepare(workspace);
      const index = workspace.projects.findIndex(item => item.id === project.id);
      if (index < 0) workspace.projects.push(project);
      else workspace.projects[index] = project;
      if (snapshot) workspace.snapshots[project.id] = [snapshot, ...(workspace.snapshots[project.id] || [])].slice(0, 40);
      workspace.current = project.id;
      workspace.completed = true;
      const storage = engine();
      storage.markProjectDirty(project.id);
      storage.persistWorkspace(workspace);
      await storage.flushIdbWrites();
      return project;
    };
    const resultPromise = pendingWrite.then(commit);
    pendingWrite = resultPromise.catch(() => {});
    return resultPromise;
  }

  window.workbenchWorkflowWorkspace = { maxDocuments, read, documentText, sections, renderMarkdown, write, newId };
})();
