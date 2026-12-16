(() => {
  'use strict';

  const baseUrl = new URL('.', document.currentScript?.src || location.href);
  const scripts = new Map();
  function loadScript(file) {
    if (!scripts.has(file)) {
      const loading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = new URL(`vendor/${file}`, baseUrl).href;
        script.onload = resolve;
        script.onerror = () => {
          script.remove();
          reject(new Error('导出组件加载失败，请刷新工作台后重试。'));
        };
        document.head.append(script);
      }).catch(error => { scripts.delete(file); throw error; });
      scripts.set(file, loading);
    }
    return scripts.get(file);
  }

  window.workbenchZip = async (files, type = 'application/zip') => {
    await loadScript('fflate/index.js');
    return new Blob([window.fflate.zipSync(files)], { type });
  };

  const PROFILES = JSON.parse(document.getElementById('workbench-word-profiles').textContent);
  const integer = (minimum, maximum) => value => Number.isInteger(value) && value >= minimum && value <= maximum;
  const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120 && !/[\x00-\x1f]/.test(value);
  const boolean = value => typeof value === 'boolean';
  const size = integer(2, 400);
  const gap = integer(0, 7200);
  const line = integer(120, 1200);
  const headingFields = { size, before: gap, after: gap, bold: boolean, face: text, eastAsia: text, ascii: text, line };
  const profileFields = {
    body: { eastAsia: text, ascii: text, face: text, size, line, before: gap, after: gap, bold: boolean },
    title: headingFields, h1: headingFields, h2: headingFields, h3: headingFields,
    reference: { size: value => value === null || size(value), face: value => value === null || text(value), ascii: text, line, after: gap },
    margins: { top: gap, right: gap, bottom: gap, left: gap },
    thesis: {
      header: value => value === '' || text(value), headerDistance: gap, footerDistance: gap,
      captionSize: size, englishFont: text, chineseFont: text,
    },
    citeSuperscript: boolean, refEndPunct: boolean,
  };

  function mergeProfile(base, overrides, fields, path = '') {
    if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
      throw new Error(`Word 排版配置 ${path || '根节点'} 必须是 JSON 对象。`);
    }
    const merged = { ...base };
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) continue;
      const field = path ? `${path}.${key}` : key;
      if (!Object.hasOwn(fields, key)) throw new Error(`Word 排版配置包含未知字段 ${field}。`);
      const validate = fields[key];
      if (typeof validate === 'function') {
        if (!validate(value)) throw new Error(`Word 排版配置 ${field} 的类型或取值无效。`);
        merged[key] = value;
      } else {
        merged[key] = mergeProfile(base[key], value, validate, field);
        if (value.eastAsia && !value.face && Object.hasOwn(validate, 'face')) merged[key].face = value.eastAsia;
      }
    }
    return merged;
  }

  function wordProfile(profile, customProfile) {
    const base = Object.hasOwn(PROFILES, profile) ? PROFILES[profile] : PROFILES.generic;
    if (customProfile == null) return base;
    const merged = mergeProfile(base, customProfile, profileFields);
    const { left, right, top, bottom } = merged.margins;
    if (left + right >= a4.width - 720 || top + bottom >= a4.height - 720) {
      throw new Error('Word 排版配置 margins 留给正文的页面空间不足。');
    }
    return merged;
  }
  window.workbenchWordProfile = (profile, customProfile) => structuredClone(wordProfile(profile, customProfile));

  const a4 = { width: 11906, height: 16838 };
  const headingStyles = { H1: 'Heading1', H2: 'Heading1', H3: 'Heading2', H4: 'Heading3', H5: 'Heading4', H6: 'Heading5' };
  const headingMap = Object.fromEntries(Object.entries(headingStyles).map(([tag, style]) => [tag.toLowerCase(), style]));
  const font = (eastAsia, ascii = 'Calibri') => ({ ascii, hAnsi: ascii, eastAsia, cs: ascii });
  const spacing = (body, after = body.after) => ({ line: body.line, after, lineRule: 'auto' });

  function documentStyles(profile, thesis) {
    const { body, title, h1, h2, h3, reference } = profile;
    const heading = (config, outlineLevel) => ({
      paragraph: {
        keepNext: true, keepLines: true, spacing: { before: config.before, after: config.after, ...(config.line ? { line: config.line, lineRule: 'auto' } : {}) }, outlineLevel,
        numbering: thesis && outlineLevel !== undefined ? { reference: headingNumbering, level: outlineLevel } : undefined,
      },
      run: { font: font(config.face, config.ascii || body.ascii), size: config.size, bold: config.bold, color: '000000' },
    });
    const defaultStyles = {
      document: {
        run: { font: font(body.eastAsia, body.ascii), size: body.size, bold: body.bold, language: { eastAsia: 'zh-CN' } },
        paragraph: { spacing: { ...spacing(body), before: body.before } },
      },
      title: heading(title),
      heading1: heading(h1, 0),
      heading2: heading(h2, 1),
      heading3: heading(h3, 2),
      heading4: heading(h3, 3),
      heading5: heading(h3, 4),
    };
    const paragraphStyles = reference.size ? [{
      id: 'Reference', name: 'Reference', basedOn: 'Normal', next: 'Normal',
      paragraph: { spacing: { ...spacing(body, reference.after ?? 0), line: reference.line ?? body.line } },
      run: { font: font(reference.face || body.eastAsia, reference.ascii || body.ascii), size: reference.size },
    }] : [];
    if (thesis) paragraphStyles.push(...thesisStyles(profile));
    return { default: defaultStyles, paragraphStyles };
  }

  function legacyParagraph(api, block) {
    const runs = block.runs || [{ text: block.text || '' }];
    return new api.Paragraph({
      style: headingStyles[block.type],
      children: runs.map(run => new api.TextRun({
        children: run.br ? [] : String(run.text ?? '').split(/(\t)/).map(char => char === '\t' ? new api.Tab() : char),
        break: run.br ? 1 : undefined, bold: run.bold, italics: run.italic,
        underline: run.underline ? { type: 'single' } : undefined,
        strike: run.strike, superScript: run.superscript, subScript: run.subscript,
      })),
    });
  }

  function prepareHtml(html, citeSuperscript) {
    const input = document.createElement('template');
    input.innerHTML = html;
    const root = input.content;
    for (const cite of root.querySelectorAll('[data-cite]')) {
      if (!citeSuperscript) continue;
      const numeric = cite.textContent.match(/^(.*?)(\[\d+\])$/s);
      if (!numeric) continue;
      const superscript = document.createElement('sup');
      superscript.textContent = numeric[2];
      cite.replaceChildren(numeric[1], superscript);
    }
    const notes = new Map();
    for (const note of root.querySelectorAll('[data-word-footnote]')) {
      const key = note.dataset.wordFootnote;
      if (!notes.has(key)) notes.set(key, note);
      else note.remove();
    }
    const citedNotes = new Set();
    for (const marker of root.querySelectorAll('[data-word-noteref]')) {
      const key = marker.dataset.wordNoteref;
      if (!notes.has(key)) continue;
      citedNotes.add(key);
      const link = document.createElement('a');
      link.setAttribute('href', `#word-note-${encodeURIComponent(key)}`);
      link.setAttribute('role', 'doc-noteref');
      link.textContent = marker.textContent;
      marker.replaceWith(link);
    }
    for (const [key, note] of notes) {
      if (!citedNotes.has(key)) { note.remove(); continue; }
      note.id = `word-note-${key}`;
      note.setAttribute('role', 'doc-footnote');
      root.append(note);
    }
    for (const formula of root.querySelectorAll('[data-word-math]')) {
      if (formula.hasAttribute('data-word-display')) {
        const span = document.createElement('span');
        span.dataset.latex = formula.dataset.wordMath;
        span.textContent = formula.textContent;
        formula.replaceChildren(span);
        formula.style.textAlign = 'center';
      } else {
        formula.dataset.latex = formula.dataset.wordMath;
      }
    }
    const inlineFormula = /(?<![\\$])\$(?![\s$])([^$\n]+?)(?<!\s)\$(?![$\d])/g;
    for (const paragraph of root.querySelectorAll('p,li,td,th,blockquote')) {
      if (!paragraph.textContent.includes('$')) continue;
      if (!paragraph.querySelector(':not(br)')) {
        const block = paragraph.textContent.match(/^\s*\$\$([\s\S]+?)\$\$\s*$/);
        if (block) {
          const formula = document.createElement('span');
          formula.dataset.latex = block[1].trim();
          formula.textContent = paragraph.textContent;
          paragraph.replaceChildren(formula);
          paragraph.style.textAlign = 'center';
          continue;
        }
      }
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.nodeValue.includes('$')) continue;
        if (node.parentElement?.closest('code,pre,[data-word-math],[data-latex],[data-cite]')) continue;
        textNodes.push(node);
      }
      for (const node of textNodes) {
        const value = node.nodeValue;
        const matches = [...value.matchAll(inlineFormula)];
        if (!matches.length) continue;
        const fragment = document.createDocumentFragment();
        let offset = 0;
        for (const found of matches) {
          if (found.index > offset) fragment.append(value.slice(offset, found.index));
          const formula = document.createElement('span');
          formula.dataset.latex = found[1];
          formula.textContent = found[0];
          fragment.append(formula);
          offset = found.index + found[0].length;
        }
        if (offset < value.length) fragment.append(value.slice(offset));
        node.replaceWith(fragment);
      }
    }
    return input;
  }

  async function resolveImage(source) {
    const url = new URL(source, document.baseURI);
    if (!['http:', 'https:', 'blob:', 'file:'].includes(url.protocol) || url.username || url.password) return;
    const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(8000) });
    if (!response.ok) return;
    return new Uint8Array(await response.arrayBuffer());
  }

  async function htmlContent(input, profile, options, styleMap = headingMap) {
    const sources = [...new Set([...input.content.querySelectorAll('img[src]')]
      .map(img => img.getAttribute('src')).filter(src => src && !src.startsWith('data:')))];
    const entries = await Promise.all(sources.map(async source => {
      const bytes = await resolveImage(source).catch(() => undefined);
      return [source, bytes];
    }));
    return window.docxHtml.htmlToContent(input.innerHTML, {
      styleMap, images: Object.fromEntries(entries), baseUrl: document.baseURI,
      maxImageWidth: (a4.width - profile.margins.left - profile.margins.right) / 15,
      onWarning: options.onWarning,
    });
  }

  // The editor stores chapter headings as h2. h1 is also accepted for imported manuscripts.
  const chapterSelector = 'h1,h2';
  const headingNumbering = 'workbench-thesis-heading';
  function thesisNumbering(api) {
    return { config: [{ reference: headingNumbering, levels: Array.from({ length: 5 }, (_, level) => ({
      level, format: api.LevelFormat.DECIMAL, start: 1, suffix: api.LevelSuffix.SPACE,
      text: Array.from({ length: level + 1 }, (_, parent) => `%${parent + 1}`).join('.'),
      style: { style: `Heading${level + 1}`, paragraph: { indent: { left: 0, hanging: 0 } } },
    })) }] };
  }

  function thesisStyles(profile) {
    const { body, h1, thesis } = profile;
    const bodyStyle = (id, run, paragraph = {}) => ({
      id, name: id, basedOn: 'Normal', next: 'Normal',
      paragraph: { spacing: spacing(body), ...paragraph }, run,
    });
    const heading = (id, ascii, outlineLevel = 0) => bodyStyle(id, {
      font: font(h1.face, ascii), size: h1.size, bold: h1.bold, color: '000000',
    }, { keepNext: true, keepLines: true, outlineLevel, spacing: { before: h1.before, after: h1.after } });
    return [
      bodyStyle('ChineseAbstract', { font: font(thesis.chineseFont, body.ascii), size: body.size }),
      bodyStyle('EnglishAbstract', { font: font(thesis.chineseFont, thesis.englishFont), size: body.size }),
      heading('ChineseAbstractTitle', body.ascii), heading('EnglishAbstractTitle', thesis.englishFont),
      heading('ThesisBibliography', h1.ascii || body.ascii), heading('ThesisTOCTitle', h1.ascii || body.ascii, 9),
      bodyStyle('ThesisCaption', { font: font(body.eastAsia, body.ascii), size: thesis.captionSize }, { alignment: 'center' }),
      bodyStyle('ThesisRunningText', { font: font(body.eastAsia, body.ascii), size: 20 }, { alignment: 'center', spacing: { after: 0, line: 240 } }),
    ];
  }

  function sectionPage(profile, pageNumbers) {
    return { page: { size: a4, margin: { ...profile.margins, header: profile.thesis.headerDistance, footer: profile.thesis.footerDistance, gutter: 0 }, pageNumbers } };
  }

  function splitThesis(input) {
    const cover = [];
    const abstracts = [];
    const body = [];
    const notes = [];
    let active = cover;
    for (const node of input.content.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && node.getAttribute('role') === 'doc-footnote') {
        notes.push(node);
        continue;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node.matches(chapterSelector) && active !== body) {
        const heading = node.textContent.trim();
        const chinese = /^摘\s*要\s*[:：]?$/u.test(heading);
        if (chinese || /^abstract\s*:?$/i.test(heading)) {
          active = [];
          abstracts.push({ type: chinese ? 'ChineseAbstract' : 'EnglishAbstract', nodes: active });
        } else {
          active = body;
        }
      }
      active.push(node);
    }
    return { cover, abstracts, body, notes };
  }

  function sectionHtml(nodes, notes) {
    const section = document.createElement('template');
    section.content.append(...nodes.map(node => node.cloneNode(true)));
    const links = new Set([...section.content.querySelectorAll('[role="doc-noteref"]')]
      .map(link => decodeURIComponent(link.getAttribute('href').slice(1))));
    section.content.append(...notes.filter(note => links.has(note.id)).map(note => note.cloneNode(true)));
    return section;
  }

  function bodyParts(nodes) {
    const groups = [];
    let pending = [];
    const imageBlock = node => node?.nodeType === Node.ELEMENT_NODE && (node.matches('img,figure') || Boolean(node.querySelector('img')));
    const tableBlock = node => node?.nodeType === Node.ELEMENT_NODE && node.matches('table');
    let chapterIndex = 0;
    const stripCaption = (value, label) => {
      const pattern = label === '表'
        ? /^表(?:\s*\d+(?:[.-]\d+)*\s*(?:[:：]\s*)?|\s*[:：]\s*)(.*)$/u
        : /^图(?:\s*\d+(?:[.-]\d+)*\s*(?:[:：]\s*)?|\s*[:：]\s*)(.*)$/u;
      const match = value.trim().match(pattern);
      return match ? match[1].trim() : null;
    };
    const numericUnits = /^(?:年|月|日|号|天|周|岁|届|次|例|组|项|个|种|类|名|人|版|代|世纪|季度)/u;
    for (const [index, original] of nodes.entries()) {
      if (original.nodeType === Node.TEXT_NODE && !original.textContent.trim()) continue;
      const node = original.cloneNode(true);
      if (node.nodeType !== Node.ELEMENT_NODE) { pending.push(node); continue; }
      if (node.matches('h1,h2,h3,h4,h5,h6')) {
        const level = Number(node.tagName.slice(1));
        if (level <= 2) chapterIndex += 1;
        const first = node.firstChild;
        if (first?.nodeType === Node.TEXT_NODE) {
          if (level <= 2) {
            const explicit = first.nodeValue.replace(/^(?:第[一二三四五六七八九十百\d]+章\s*|\d{1,2}[.、]\s*)/u, '');
            if (explicit !== first.nodeValue) {
              first.nodeValue = explicit;
            } else {
              const bare = first.nodeValue.match(/^(\d{1,2})\s+(.*)$/u);
              if (bare && Number(bare[1]) === chapterIndex && !numericUnits.test(bare[2])) first.nodeValue = bare[2];
            }
          } else {
            first.nodeValue = first.nodeValue.replace(/^\d{1,2}(?:\.\d{1,2})+[.、]?\s+/u, '');
          }
        }
      }
      const tableCaption = node.matches('p,figcaption') ? stripCaption(node.textContent, '表') : null;
      const figureCaption = node.matches('p,figcaption') ? stripCaption(node.textContent, '图') : null;
      const neighbor = before => {
        let indexToCheck = index + before;
        while (nodes[indexToCheck]?.nodeType === Node.TEXT_NODE && !nodes[indexToCheck].textContent.trim()) indexToCheck += before;
        return nodes[indexToCheck];
      };
      const embedded = tableBlock(node) ? node.querySelector('caption') : node.matches('figure') ? node.querySelector('figcaption') : null;
      if (embedded) {
        groups.push({ nodes: pending });
        pending = [];
        const label = tableBlock(node) ? '表' : '图';
        const raw = embedded.textContent.trim();
        const caption = { caption: stripCaption(raw, label) ?? raw, label };
        embedded.remove();
        if (tableBlock(node)) groups.push(caption, { nodes: [node] });
        else groups.push({ nodes: [node] }, caption);
      } else if (tableCaption !== null && tableBlock(neighbor(1)) || figureCaption !== null && imageBlock(neighbor(-1))) {
        groups.push({ nodes: pending }, { caption: tableCaption !== null ? tableCaption : figureCaption, label: tableCaption !== null ? '表' : '图' });
        pending = [];
      } else {
        pending.push(node);
      }
    }
    groups.push({ nodes: pending });
    return groups;
  }

  async function manuscriptSections(api, input, profile, options, coverTitle, sampleNotice, endMatter) {
    if (!input.content.querySelector(chapterSelector)) {
      return [{ properties: sectionPage(profile), children: [coverTitle, ...sampleNotice, ...await htmlContent(input, profile, options), ...endMatter] }];
    }
    const { cover, abstracts, body, notes } = splitThesis(input);
    const footer = () => new api.Footer({ children: [new api.Paragraph({ style: 'ThesisRunningText', children: [new api.TextRun({ children: [api.PageNumber.CURRENT] })] })] });
    const coverContent = await htmlContent(sectionHtml(cover, notes), profile, options);
    const frontContent = await Promise.all(abstracts.map(({ type, nodes }) => htmlContent(sectionHtml(nodes, notes), profile, options, {
      ...headingMap, 'h1,h2': `${type}Title`, 'p,li,blockquote,div': type,
    })));
    const toc = new api.TableOfContents('目录', {
      hyperlink: true, useAppliedParagraphOutlineLevel: true, beginDirty: true,
    });
    const sections = [{ properties: sectionPage(profile), children: [coverTitle, ...sampleNotice, ...coverContent] }, {
      properties: sectionPage(profile, { start: 1, formatType: api.NumberFormat.UPPER_ROMAN }),
      footers: { default: footer() },
      children: [...frontContent.flat(), new api.Paragraph({ text: '目录', style: 'ThesisTOCTitle', pageBreakBefore: Boolean(abstracts.length) }), toc],
    }];
    if (!body.length && !endMatter.length) return sections;
    const counters = { 表: 0, 图: 0 };
    const bodyContent = await Promise.all(bodyParts(body).map(part => {
      if (!part.label) return htmlContent(sectionHtml(part.nodes, notes), profile, options);
      const id = part.label === '表' ? 'Table' : 'Figure';
      return [new api.Paragraph({ style: 'ThesisCaption', keepNext: part.label === '表', children: [
        new api.TextRun(`${part.label} `), new api.SimpleField(`SEQ ${id} \\* ARABIC`, String(++counters[part.label])), new api.TextRun(`　${part.caption}`),
      ] })];
    }));
    sections.push({
      properties: sectionPage(profile, { start: 1, formatType: api.NumberFormat.DECIMAL }),
      headers: profile.thesis.header ? { default: new api.Header({ children: [new api.Paragraph({ text: profile.thesis.header, style: 'ThesisRunningText' })] }) } : undefined,
      footers: { default: footer() }, children: [...bodyContent.flat(), ...endMatter],
    });
    return sections;
  }

  window.makeWordDocument = async (title, blocks, references, hasSampleCitations, options = {}) => {
    const profile = wordProfile(options.profile, options.customProfile);
    await loadScript('docx/index.iife.js');
    const api = window.docx;
    const makeParagraph = (text, style) => new api.Paragraph({ text: String(text), style });
    const referenceNotes = options.referenceNotes || [];
    const pendingReferences = options.pendingReferences || [];
    const allHtml = blocks.length && blocks.every(block => typeof block.html === 'string');
    let input;
    if (allHtml) {
      await loadScript('docx/math.iife.js');
      await loadScript('docx/html.iife.js');
      input = prepareHtml(blocks.map(block => block.html).join(''), profile.citeSuperscript);
    }
    const thesis = Boolean(input?.content.querySelector(chapterSelector));
    const coverTitle = makeParagraph(title, 'Title');
    const sampleNotice = hasSampleCitations ? [makeParagraph('演示文稿 · 部分引用为虚构示例，请替换后再用于论文。')] : [];
    const endMatter = [
      ...(references.length || referenceNotes.length || pendingReferences.length
        ? [makeParagraph('参考文献', thesis ? 'ThesisBibliography' : 'Heading1')] : []),
      ...references.map(ref => makeParagraph(profile.refEndPunct ? ref : String(ref).replace(/[.。]\s*$/, ''), profile.reference.size ? 'Reference' : undefined)),
      ...(referenceNotes.length ? [makeParagraph('文末核查说明', thesis ? 'ThesisTOCTitle' : 'Heading2'), ...referenceNotes.map(note => makeParagraph(note))] : []),
      ...(pendingReferences.length ? [makeParagraph('待核验文献', thesis ? 'ThesisTOCTitle' : 'Heading1'), ...pendingReferences.map(note => makeParagraph(note))] : []),
    ];
    const sections = input ? await manuscriptSections(api, input, profile, options, coverTitle, sampleNotice, endMatter) : [{
      properties: sectionPage(profile), children: [coverTitle, ...sampleNotice, ...blocks.map(block => legacyParagraph(api, block)), ...endMatter],
    }];
    return api.Packer.toBlob(new api.Document({
      title, styles: documentStyles(profile, thesis), sections,
      numbering: thesis ? thesisNumbering(api) : undefined,
      features: { updateFields: thesis },
    }));
  };
})();
