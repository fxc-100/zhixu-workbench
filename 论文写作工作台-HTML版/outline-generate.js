(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const editor = $('editor');
  const projects = $('projects');
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.id = 'outline-start';
  trigger.className = 'button small';
  trigger.textContent = '生成目录';
  document.querySelector('.editor-tools').append(trigger);

  const dialog = document.createElement('dialog');
  dialog.className = 'ai-write-dialog';
  dialog.setAttribute('aria-labelledby', 'outline-title');
  dialog.innerHTML = `
    <form method="dialog"><button class="ai-write-close" value="cancel" aria-label="关闭">×</button></form>
    <h2 id="outline-title">生成目录</h2>
    <label for="outline-target">插入位置</label>
    <select id="outline-target" aria-describedby="outline-placement"></select>
    <p class="muted" id="outline-placement"></p>
    <div class="outline-meta-grid">
      <label>目录层级<select id="outline-depth"><option value="multi">含一/二/三级多级标题（按缩进）</option><option value="single">仅当前层级标题</option></select></label>
      <label>参考论文模板<select id="outline-template"></select></label>
    </div>
    <label for="outline-requirements">我的想法或要求（可选）</label>
    <textarea id="outline-requirements" rows="3" maxlength="2000" placeholder="例如：侧重文献综述，方法尚未确定"></textarea>
    <p class="muted">文档题目、现有标题和填写的要求会发送给 AI；二级请缩进 2 格、三级缩进 4 格。</p>
    <div class="ai-writing-actions">
      <button type="button" class="button primary" id="outline-generate">生成目录</button>
      <button type="button" class="button" id="outline-apply-template">按模板预填多级目录</button>
      <button type="button" class="button" id="outline-stop" hidden>停止</button>
    </div>
    <p role="status" id="outline-status"></p>
    <label for="outline-result">章节标题（每行一项，缩进表示二/三级，可编辑）</label>
    <textarea id="outline-result" rows="8" placeholder="生成结果会显示在这里"></textarea>
    <button type="button" class="button primary" id="outline-insert" disabled>插入目录</button>`;
  document.body.append(dialog);

  const target = $('outline-target');
  const depthPicker = $('outline-depth');
  const templatePicker = $('outline-template');
  const applyTemplateBtn = $('outline-apply-template');
  const placement = $('outline-placement');
  const requirements = $('outline-requirements');
  const output = $('outline-result');
  const status = $('outline-status');
  const run = $('outline-generate');
  const stop = $('outline-stop');
  const insert = $('outline-insert');
  let session;
  let controller;
  let cursor;

  function workspaceInfo() {
    try {
      const ws = (typeof window.workbenchChatState === 'function' ? window.workbenchChatState() : null)
        || JSON.parse(localStorage.getItem('zhixu-workspace-v1') || '{}');
      const role = ws.profile?.role || '';
      const proj = (ws.projects || []).find(p => p.id === projects.value);
      return { role: proj?.role || role, templateId: proj?.templateId || '' };
    } catch { return { role: '', templateId: '' }; }
  }

  function availableTemplates() {
    if (window.workbenchTemplates?.list) {
      const { role, templateId } = workspaceInfo();
      return { list: window.workbenchTemplates.list(role), preferredId: templateId };
    }
    const D = window.ZHIXU_DATA?.chapterTemplates || {};
    const { role, templateId } = workspaceInfo();
    const roleList = /本科/.test(role) ? (D.undergraduate || []) : /研究生|硕士|博士/.test(role) ? (D.graduate || []) : (D.other || []);
    const merged = [...roleList, ...Object.values(D).flat()].filter(t => t?.headings?.length);
    return { list: [...new Map(merged.map(t => [t.id, t])).values()], preferredId: templateId };
  }

  function cleanTitle(line) {
    return line.trim()
      .replace(/^#{1,6}\s*/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^(?:第\s*[一二三四五六七八九十百零〇\d]+\s*[章节篇部][\s：:、.]*|[（(][一二三四五六七八九十百零〇\d]+[）)]\s*|[一二三四五六七八九十百零〇\d]+[、)）]\s*|\d+(?:\.\d+)*[.．]\s*(?!\d)|\d+(?:\.\d+)+\s+)/u, '')
      .trim();
  }

  const titleKey = title => cleanTitle(title.normalize('NFKC')).toLowerCase().replace(/[\s\p{P}]/gu, '');

  function headingRole(title) {
    if (/^(?:正文(?:论述|部分)?|论文正文|主体(?:内容|部分)?|(?:研究内容与)?拟定论文大纲|mainbody)$/.test(title)) return 'body';
    if (/^(?:摘要|中英文摘要|中文摘要|英文摘要|关键词|前言|引言|绪论|导论|课题基本信息|abstract|introduction|preface)$/.test(title)) return 'opening';
    if (/^(?:(?:主要|研究)?结论|总结|小结|结语)(?:(?:与|及|和)?(?:展望|建议|讨论|不足|未来展望|对策建议))*$|^(?:参考文献|附录|致谢|谢辞|conclusions?$|references$|appendix|appendices|acknowledg[e]?ments?$)/.test(title)) return 'ending';
    return '';
  }

  function planOutline(title) {
    const headings = Array.from(editor.querySelectorAll('h1,h2,h3,h4,h5,h6'))
      .filter(node => !node.closest('table,[contenteditable="false"]'))
      .map((node, index) => {
        const name = node.textContent.trim();
        const key = titleKey(name);
        const role = headingRole(key) || headingRole(titleKey(cleanTitle(name).split(/[：:（(]/, 1)[0]));
        return {node, index, name, key, level:Number(node.tagName[1]), role};
      });
    const [first, ...rest] = headings;
    const hasTitle = first?.level === 1 && !first.role && rest.every(heading => heading.level > 1) &&
      (first.key === titleKey(title) || rest.some(heading => heading.role));
    const chapters = hasTitle ? rest : headings;
    const rootLevel = chapters.length ? Math.min(...chapters.map(heading => heading.level)) : 2;
    const ending = chapters.find(heading => heading.role === 'ending' && heading.level === rootLevel);
    const lastIndex = ending?.index ?? headings.length;
    const destinations = chapters.filter(chapter => chapter.name && chapter.index < lastIndex && chapter.level < 6 &&
      (chapter.role === 'body' || (!chapter.role && chapter.level <= rootLevel + 1)))
      .map(section => {
        const next = headings.slice(section.index + 1).find(heading => heading.level <= section.level ||
          (heading.role === 'ending' && heading.level === section.level + 1));
        return {section, next, level:section.level + 1};
      });
    const current = cursor?.pid === projects.value && editor.contains(cursor.range.startContainer)
      ? headings.findLast(heading => cursor.range.comparePoint(heading.node, 0) <= 0) : null;
    const atCursor = current && !['opening', 'ending'].includes(current.role) && destinations.findLast(({section, next}) =>
      section.index <= current.index && current.index < (next?.index ?? headings.length));
    const preferred = destinations.find(({section}) => section.role === 'body') ||
      atCursor || (destinations.length === 1 ? destinations[0] : null);
    const root = {next:ending, level:rootLevel};
    destinations.push(root);
    return {headings, destinations, initial:destinations.indexOf(preferred || root)};
  }

  function describe(destination) {
    const {section, next} = destination;
    if (section) return `作为「${section.name}」的下一级标题，插入${next ? `在「${next.name}」之前` : '在该节末尾'}。`;
    return `以当前文稿的章节层级添加${next ? `，位于「${next.name}」之前` : '到文稿末尾'}。`;
  }

  function currentDocument() {
    if (!session || projects.value !== session.pid || editor.innerHTML !== session.html) return false;
    const {section, next} = session.destinations[Number(target.value)];
    return (!section || editor.contains(section.node)) && (!next || editor.contains(next.node));
  }

  function resetPreview() {
    const dest = session.destinations[Number(target.value)];
    placement.textContent = describe(dest);
    depthPicker.value = dest.section ? 'single' : 'multi';
    output.value = '';
    insert.disabled = true;
    status.textContent = '';
  }

  function setGenerating(busy) {
    run.disabled = busy;
    target.disabled = busy;
    depthPicker.disabled = busy;
    templatePicker.disabled = busy;
    applyTemplateBtn.disabled = busy;
    stop.hidden = !busy;
  }

  document.addEventListener('selectionchange', () => {
    const selection = getSelection();
    if (!selection.rangeCount || !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) return;
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(true);
    cursor = {pid:projects.value, range};
  });
  window.addEventListener('workbench-project-change', () => { cursor = null; });
  trigger.addEventListener('mousedown', event => event.preventDefault());
  trigger.onclick = () => {
    if (!projects.value || !editor.isContentEditable) return;
    controller?.abort();
    controller = null;
    setGenerating(false);
    const title = $('project-title').textContent;
    session = {pid:projects.value, html:editor.innerHTML, title, ...planOutline(title)};
    target.replaceChildren(...session.destinations.map(({section, next}, i) => new Option(
      section ? `在「${section.name}」下添加小节` : next ? `在「${next.name}」前添加同级章节` : '添加同级章节到文末', String(i),
    )));
    target.value = String(session.initial);
    const { list, preferredId } = availableTemplates();
    const byUniv = new Map();
    for (const t of list) {
      const u = t.university || '通用（不限高校）';
      if (!byUniv.has(u)) byUniv.set(u, []);
      byUniv.get(u).push(t);
    }
    templatePicker.innerHTML = [...byUniv.entries()].map(([u, items]) => `<optgroup label="${u.replace(/[&<>"']/g, '')}">${items.map(t => `<option value="${t.id.replace(/[&<>"']/g, '')}">${t.name.replace(/[&<>"']/g, '')}${t.levels >= 3 ? '（含三级）' : ''}</option>`).join('')}</optgroup>`).join('');
    if (list.some(t => t.id === preferredId)) templatePicker.value = preferredId;
    applyTemplateBtn.hidden = !list.length;
    requirements.value = '';
    resetPreview();
    dialog.showModal();
  };
  target.onchange = resetPreview;

  function uniqueTitles(value) {
    const seen = new Set([titleKey(session.title), ...session.headings.map(heading => heading.key)]);
    const entries = [];
    let duplicates = 0;
    const allowNested = depthPicker.value === 'multi';
    for (const rawLine of value.split(/\r?\n/)) {
      const indentMatch = rawLine.match(/^([ \t]*)/);
      const spaces = indentMatch ? indentMatch[1].replace(/\t/g, '  ').length : 0;
      const offset = allowNested ? (spaces >= 4 ? 2 : spaces >= 2 ? 1 : 0) : 0;
      const title = cleanTitle(rawLine);
      const key = titleKey(title);
      if (!key) continue;
      if (seen.has(key)) {
        duplicates += 1;
        continue;
      }
      seen.add(key);
      entries.push({ title, offset });
    }
    const formatted = entries.map(e => `${'  '.repeat(e.offset)}${e.title}`);
    return { titles: formatted, entries, duplicates };
  }

  output.addEventListener('input', () => {
    insert.disabled = !uniqueTitles(output.value).entries.length;
  });

  applyTemplateBtn.onclick = () => {
    const { list } = availableTemplates();
    const tpl = list.find(t => t.id === templatePicker.value);
    if (!tpl) return;
    depthPicker.value = 'multi';
    const rawLines = tpl.headings.map(item => typeof item === 'string' ? item : item.sub ? `  ${item.sub}` : `    ${item.sub3}`);
    const { titles, duplicates } = uniqueTitles(rawLines.join('\n'));
    output.value = titles.join('\n');
    insert.disabled = !titles.length;
    status.textContent = !titles.length ? '当前文稿已包含所选模板的全部标题。'
      : duplicates ? `已按「${tpl.name}」填入多级目录（已跳过 ${duplicates} 条现有重复标题），请核对后插入。`
      : `已按「${tpl.name}」填入一/二/三级目录，可编辑后点击插入目录。`;
  };

  run.onclick = async () => {
    if (controller) return;
    if (!currentDocument()) {
      status.textContent = '文档结构已更新，请重新打开生成目录。';
      return;
    }
    const context = session.headings.filter(heading => heading.name).slice(0, 60)
      .map(heading => `${'#'.repeat(heading.level)} ${heading.name.slice(0, 100)}`).join('\n');
    const destination = session.destinations[Number(target.value)];
    const { list } = availableTemplates();
    const selectedTpl = list.find(t => t.id === templatePicker.value);
    const useMulti = depthPicker.value === 'multi' && !destination.section;
    const focus = destination.section
      ? `只拟定「${destination.section.name}」下的直接小节，内容应符合该节用途。`
      : useMulti
        ? `请参考${selectedTpl ? `「${selectedTpl.name}」` : '学术论文'}结构规范，生成包含一、二、三级标题的完整层级目录（一级标题顶格写，二级标题行首缩进 2 个空格，三级标题行首缩进 4 个空格）。`
        : context ? '拟定可补充到现有文档结构中的同级章节。' : '为空白文稿拟定完整的章节结构。';
    const exclusions = context ? '避免重新生成已有标题。保留现有摘要、引言、结论、参考文献等模板章节。' : '';
    const lineGuide = useMulti ? '每行一个标题，使用行首缩进（0/2/4 空格）区分一/二/三级。' : '请提出 3 至 6 个章节标题，每行一个。';
    const prompt = `论文题目：${session.title}\n现有目录：\n${context || '空白'}\n插入位置：${describe(destination)}\n作者要求：${requirements.value.trim() || '未提供'}\n${focus}${lineGuide}${exclusions}不要添加编号、解释或正文。不要编造研究对象、研究方法、数据或结论。`;
    const request = new AbortController();
    controller = request;
    setGenerating(true);
    insert.disabled = true;
    output.value = '';
    status.textContent = '正在生成目录…';

    try {
      const pid = document.getElementById('projects')?.value || '';
      const response = await fetch('/api/ai/chat', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...(pid?{projectId:pid}:{}),messages:[{role:'user', content:prompt}]}), signal:request.signal,
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.error?.message || problem.error || '生成失败');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '', done = false;
      function readEvent(line) {
        if (!line.trim()) return;
        const event = JSON.parse(line);
        if (event.error) throw new Error(event.error?.message || event.error);
        if (controller === request && event.text) output.value += event.text;
        if (event.done) done = true;
      }
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        buffer += decoder.decode(part.value, {stream:true});
        const lines = buffer.split('\n');
        buffer = lines.pop();
        lines.forEach(readEvent);
      }
      readEvent(buffer + decoder.decode());
      request.signal.throwIfAborted();
      if (!done || !output.value.trim()) throw new Error('生成未完成，请重试。');
      const {titles, duplicates} = uniqueTitles(output.value);
      output.value = titles.join('\n');
      insert.disabled = !titles.length;
      status.textContent = !titles.length ? '没有可插入的新标题，可以调整要求后重新生成。'
        : duplicates ? `已去除 ${duplicates} 条重复标题，请核对后插入。` : '请核对标题和插入位置。';
    } catch (error) {
      if (controller === request) status.textContent = error.name === 'AbortError' ? '已停止，可以调整要求后重试。' : error.message || '生成失败';
    } finally {
      if (controller === request) {
        controller = null;
        setGenerating(false);
      }
    }
  };
  stop.onclick = () => controller?.abort();
  dialog.addEventListener('close', () => { if (!dialog.open) controller?.abort(); });

  insert.onclick = () => {
    if (!currentDocument()) {
      status.textContent = '文档结构已更新，请复制目录后重新打开，确认插入位置。';
      return;
    }
    const {titles, entries, duplicates} = uniqueTitles(output.value);
    if (duplicates) {
      output.value = titles.join('\n');
      status.textContent = `已去除 ${duplicates} 条重复标题，请核对后插入。`;
      return;
    }
    if (!entries.length || entries.length > 40 || entries.some(entry => entry.title.length > 100)) {
      status.textContent = '请保留 1 至 40 行标题，每行不超过 100 字。';
      return;
    }
    const {next, level} = session.destinations[Number(target.value)];
    const content = document.createElement('div');
    for (const entry of entries) {
      const hLevel = Math.min(6, level + entry.offset);
      const heading = document.createElement(`h${hLevel}`);
      heading.textContent = entry.title;
      const paragraph = document.createElement('p');
      paragraph.append(document.createElement('br'));
      content.append(heading, paragraph);
    }
    dialog.close();
    editor.focus();
    const range = document.createRange();
    const isEmptyEditor = !editor.textContent.replace(/[\u200B-\u200D\uFEFF]/g, '').trim() && !editor.querySelector('img,table');
    if (isEmptyEditor && !next) {
      range.selectNodeContents(editor);
    } else {
      if (next) range.setStartBefore(next.node);
      else range.setStart(editor, editor.childNodes.length);
      range.collapse(true);
    }
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    if (isEmptyEditor && !next && editor.querySelector('h1,h2,h3,h4,h5,h6')) {
      document.execCommand('formatBlock', false, 'p');
    }
    if (!document.execCommand('insertHTML', false, content.innerHTML)) {
      dialog.showModal();
      status.textContent = '无法插入目录，可以复制标题后手动粘贴。';
    }
  };
})();
