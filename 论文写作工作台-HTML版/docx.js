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

  // 排版规格：generic 为原型默认；hnu 依据湖南科技大学研究生学位论文撰写规范
  const PROFILES = {
    generic: {
      body: { eastAsia: "SimSun", ascii: "Calibri", size: 24, line: 360, after: 150 },
      title: { size: 36, bold: true, face: "Microsoft YaHei" },
      h1: { size: 28, bold: true, face: "Microsoft YaHei", before: 260, after: 120 },
      h2: { size: 24, bold: true, face: "Microsoft YaHei", before: 260, after: 120 },
      h3: { size: 22, bold: true, face: "Microsoft YaHei", before: 180, after: 80 },
      reference: { size: null, face: null },
      margins: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
      citeSuperscript: false,
      refEndPunct: true,
    },
    hnu: {
      body: { eastAsia: "SimSun", ascii: "Times New Roman", size: 24, line: 300, after: 0 },
      title: { size: 36, bold: true, face: "SimSun" },
      h1: { size: 36, bold: true, face: "SimSun", before: 240, after: 240 },
      h2: { size: 30, bold: true, face: "SimSun", before: 120, after: 120 },
      h3: { size: 28, bold: true, face: "SimSun", before: 60, after: 60 },
      reference: { size: 18, face: "SimSun" },
      margins: { top: 1701, right: 1417, bottom: 1701, left: 1417 },
      citeSuperscript: true,
      refEndPunct: false,
    },
  };

  function mergeProfile(base, custom) {
    if (!custom || typeof custom !== 'object') return base;
    const out = structuredClone(base);
    for (const section of ['body', 'title', 'h1', 'h2', 'h3', 'reference', 'margins']) {
      if (custom[section] && typeof custom[section] === 'object') {
        out[section] = { ...(out[section] || {}), ...custom[section] };
      }
    }
    if (typeof custom.citeSuperscript === 'boolean') out.citeSuperscript = custom.citeSuperscript;
    if (typeof custom.refEndPunct === 'boolean') out.refEndPunct = custom.refEndPunct;
    return out;
  }

  function wordProfile(profile, customProfile) {
    return mergeProfile(Object.hasOwn(PROFILES, profile) ? PROFILES[profile] : PROFILES.generic, customProfile);
  }
  window.workbenchWordProfile = (profile, customProfile) => structuredClone(wordProfile(profile, customProfile));


  const a4 = { width: 11906, height: 16838 };
  const headingStyles = { H1: 'Heading1', H2: 'Heading1', H3: 'Heading2', H4: 'Heading3', H5: 'Heading3', H6: 'Heading3' };
  const headingMap = Object.fromEntries(Object.entries(headingStyles).map(([tag, style]) => [tag.toLowerCase(), style]));
  const font = (eastAsia, ascii = 'Calibri') => ({ ascii, hAnsi: ascii, eastAsia, cs: ascii });
  const spacing = (body, after = body.after) => ({ line: body.line, after, lineRule: 'auto' });

  function documentStyles(profile) {
    const { body, title, h1, h2, h3, reference } = profile;
    const heading = (config, outlineLevel) => ({
      paragraph: { keepNext: true, keepLines: true, spacing: { before: config.before, after: config.after }, outlineLevel },
      run: { font: font(config.face), size: config.size, bold: config.bold, color: '000000' },
    });
    const defaultStyles = {
      document: {
        run: { font: font(body.eastAsia, body.ascii), size: body.size, language: { eastAsia: 'zh-CN' } },
        paragraph: { spacing: spacing(body) },
      },
      title: heading(title),
      heading1: heading(h1, 0),
      heading2: heading(h2, 1),
      heading3: heading(h3, 2),
    };
    const paragraphStyles = reference.size ? [{
      id: 'Reference', name: 'Reference', basedOn: 'Normal', next: 'Normal',
      paragraph: { spacing: spacing(body, 0) },
      run: { font: font(reference.face || body.eastAsia, body.ascii), size: reference.size },
    }] : [];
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
      if (!citedNotes.has(key)) continue;
      note.id = `word-note-${key}`;
      note.setAttribute('role', 'doc-footnote');
      root.append(note);
    }
    for (const formula of root.querySelectorAll('[data-word-math]')) {
      formula.setAttribute('data-latex', formula.dataset.wordMath);
    }
    const inlineFormula = /(?<![\\$])\$(?![\s$])([^$\n]+?)(?<!\s)\$(?![$\d])/g;
    for (const paragraph of root.querySelectorAll('p,li,td,th,blockquote')) {
      if (paragraph.childElementCount || !paragraph.textContent.includes('$')) continue;
      const block = paragraph.textContent.match(/^\s*\$\$([\s\S]+?)\$\$\s*$/);
      if (block) {
        paragraph.dataset.latex = block[1].trim();
        paragraph.style.textAlign = 'center';
        continue;
      }
      const value = paragraph.textContent;
      let offset = 0;
      for (const found of value.matchAll(inlineFormula)) {
        if (!offset) paragraph.replaceChildren();
        const formula = document.createElement('span');
        formula.dataset.latex = found[1];
        formula.textContent = found[0];
        paragraph.append(value.slice(offset, found.index), formula);
        offset = found.index + found[0].length;
      }
      if (offset) paragraph.append(value.slice(offset));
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

  window.makeWordDocument = async (title, blocks, references, hasSampleCitations, options = {}) => {
    const profile = wordProfile(options.profile, options.customProfile);
    await loadScript('docx/index.iife.js');
    const api = window.docx;
    const makeParagraph = (text, style) => new api.Paragraph({ text: String(text), style });
    const referenceNotes = options.referenceNotes || [];
    const pendingReferences = options.pendingReferences || [];
    const allHtml = blocks.length && blocks.every(block => typeof block.html === 'string');
    let body;
    if (allHtml) {
      await loadScript('docx/math.iife.js');
      await loadScript('docx/html.iife.js');
      const input = prepareHtml(blocks.map(block => block.html).join(''), profile.citeSuperscript);
      body = await htmlContent(input, profile, options);
    } else {
      body = blocks.map(block => legacyParagraph(api, block));
    }
    return api.Packer.toBlob(new api.Document({
      title, styles: documentStyles(profile),
      sections: [{
        properties: { page: { size: a4, margin: { ...profile.margins, header: 720, footer: 720, gutter: 0 } } },
        children: [
          makeParagraph(title, 'Title'),
          ...(hasSampleCitations ? [makeParagraph('演示文稿 · 部分引用为虚构示例，请替换后再用于论文。')] : []),
          ...body,
          ...(references.length || referenceNotes.length || pendingReferences.length ? [makeParagraph('参考文献', 'Heading1')] : []),
          ...references.map(ref => makeParagraph(profile.refEndPunct ? ref : String(ref).replace(/[.。]\s*$/, ''), profile.reference.size ? 'Reference' : undefined)),
          ...(referenceNotes.length ? [makeParagraph('文末核查说明', 'Heading2'), ...referenceNotes.map(note => makeParagraph(note))] : []),
          ...(pendingReferences.length ? [makeParagraph('待核验文献', 'Heading1'), ...pendingReferences.map(note => makeParagraph(note))] : []),
        ],
      }],
    }));
  };
})();
