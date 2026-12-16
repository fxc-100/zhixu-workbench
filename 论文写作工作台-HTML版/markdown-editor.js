(() => {
  const allowedTags = [
    'a', 'b', 'blockquote', 'br', 'caption', 'code', 'del', 'div', 'em',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'li',
    'ol', 'p', 'pre', 's', 'span', 'strike', 'strong', 'sub', 'sup', 'table',
    'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul',
  ];
  const allowedAttributes = [
    'align', 'alt', 'checked', 'class', 'colspan', 'disabled', 'href',
    'rowspan', 'src', 'start', 'title', 'type', 'data-md-cite',
    'data-word-math', 'data-word-display', 'data-word-footnote', 'data-word-noteref',
  ];

  function sanitize(html, asFragment = false) {
    return DOMPurify.sanitize(html, {
      ALLOWED_TAGS: allowedTags,
      ALLOWED_ATTR: allowedAttributes,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      RETURN_DOM_FRAGMENT: asFragment,
    });
  }

  // Preserve math and notes before Marked interprets their delimiters as links or emphasis.
  function markdownWithWordContent(markdown, render) {
    const escape = value => value.replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
    const definitions = new Map();
    const source = markdown.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[ \t]*(?=\n|$)|(?![\s\S]))|^ {0,3}\[\^([\w-]+)\]:[ \t]*(.*)(\n(?: {4}|\t).*)*/gm,
      (token, fence, key) => {
        if (fence) return token;
        if (definitions.has(key)) return token;
        definitions.set(key, token.replace(/^ {0,3}\[\^[\w-]+\]:[ \t]*/, '').replace(/\n(?: {4}|\t)/g, '\n'));
        return '';
      });
    const order = new Map();
    function enrich(text) {
      return text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[ \t]*(?=\n|$)|(?![\s\S]))|(`+)[\s\S]*?\2|<!--[^]*?-->|<[^>\n]+>|\\\$|(?<!\$)\$\$([\s\S]+?)\$\$|(?<!\$)\$(?![\s$])((?:\\.|[^$\n])+?)(?<!\s)\$(?![$\d])|\[\^([\w-]+)\]/gm,
        (token, fence, code, display, inline, key) => {
          if (fence || code) return token;
          if (display !== undefined) return `\n\n<p data-word-math="${escape(display.trim())}" data-word-display="true">${escape(token)}</p>\n\n`;
          if (inline !== undefined) return `<span data-word-math="${escape(inline)}">${escape(token)}</span>`;
          if (key === undefined || !definitions.has(key)) return token;
          if (!order.has(key)) order.set(key, order.size + 1);
          return `<sup data-word-noteref="${key}">${order.get(key)}</sup>`;
        });
    }
    const content = render(enrich(source));
    return content + [...definitions].map(([key, value]) => {
      const rendered = render(enrich(value));
      return `<div data-word-footnote="${key}">${rendered}</div>`;
    }).join('');
  }

  function sourceFromDocument(editor) {
    const copy = editor.cloneNode(true);
    const citations = Array.from(copy.querySelectorAll('[data-cite]'));
    citations.forEach((citation, index) => {
      const marker = document.createElement('span');
      marker.dataset.mdCite = String(index + 1);
      marker.textContent = citation.textContent;
      citation.replaceWith(marker);
    });

    const turndown = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
    });
    turndown.use(turndownPluginGfm.gfm);
    turndown.keep(['u', 'sup', 'sub']);
    turndown.addRule('blankParagraph', {
      filter: node => node.nodeName === 'P' && node.childElementCount === 1 &&
        node.firstElementChild.nodeName === 'BR' && !node.textContent.trim(),
      replacement: () => '\n\n<p><br></p>\n\n',
    });
    turndown.addRule('citation', {
      filter: node => node.hasAttribute('data-md-cite'),
      replacement: (content, node) => node.outerHTML,
    });
    turndown.addRule('wordMath', {
      filter: node => node.hasAttribute('data-word-math'),
      replacement: (_content, node) => node.hasAttribute('data-word-display')
        ? `\n\n$$\n${node.dataset.wordMath}\n$$\n\n` : `$${node.dataset.wordMath}$`,
    });
    turndown.addRule('wordNoteReference', {
      filter: node => node.hasAttribute('data-word-noteref'),
      replacement: (_content, node) => `[^${node.dataset.wordNoteref}]`,
    });
    turndown.addRule('wordNoteDefinition', {
      filter: node => node.hasAttribute('data-word-footnote'),
      replacement: (content, node) => `\n\n[^${node.dataset.wordFootnote}]: ${content.trim().replace(/\n/g, '\n    ')}\n\n`,
    });
    return { text: turndown.turndown(copy), citations };
  }

  function documentFromSource(html, citations) {
    const fragment = sanitize(html, true);
    for (const node of fragment.querySelectorAll('[class], [data-md-cite], input')) {
      const language = node.nodeName === 'CODE' && node.className.match(/^language-[\w+-]+$/);
      if (!language) node.removeAttribute('class');
      if (node.nodeName === 'INPUT') {
        if (node.type === 'checkbox') node.disabled = true;
        else node.remove();
      }
      if (node.hasAttribute('data-md-cite')) {
        const key = node.dataset.mdCite;
        const citation = /^[1-9]\d*$/.test(key) && citations[Number(key) - 1];
        node.replaceWith(citation ? citation.cloneNode(true) : document.createTextNode(node.textContent));
      }
    }
    for (const child of Array.from(fragment.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && !child.textContent.trim()) child.remove();
    }
    return fragment;
  }

  window.initMarkdownEditor = ({ editor, getProject, apply }) => {
    const byId = id => document.getElementById(id);
    const dialog = byId('markdown-dialog');
    const source = byId('markdown-source');
    const trigger = byId('open-markdown');
    const status = byId('markdown-status');
    let easyMDE;
    let draft;

    function setStatus(message) {
      status.textContent = message;
      status.hidden = !message;
    }

    trigger.addEventListener('click', () => {
      const project = getProject();
      if (!project) return;
      setStatus('');
      dialog.showModal();
      if (!window.EasyMDE || !window.TurndownService || !window.turndownPluginGfm || !window.DOMPurify?.isSupported) {
        byId('markdown-apply').disabled = true;
        source.disabled = true;
        setStatus('Markdown 编辑器加载失败，请刷新工作台后重试。');
        return;
      }

      const { text, citations } = sourceFromDocument(editor);
      draft = { project, html: editor.innerHTML, text, citations };
      easyMDE ||= new EasyMDE({
        element: source,
        toolbar: false,
        status: false,
        spellChecker: false,
        autoDownloadFontAwesome: false,
        minHeight: 'min(50dvh, 420px)',
        maxHeight: 'min(56dvh, 500px)',
        inputStyle: 'contenteditable',
        shortcuts: { togglePreview: null, toggleSideBySide: null, toggleFullScreen: null },
        renderingConfig: { singleLineBreaks: false, sanitizerFunction: sanitize },
      });
      const input = easyMDE.codemirror.getInputField();
      input.setAttribute('aria-label', 'Markdown 正文');
      input.setAttribute('aria-describedby', 'markdown-help');
      easyMDE.value(text);
      easyMDE.codemirror.clearHistory();
      easyMDE.codemirror.refresh();
      easyMDE.codemirror.focus();
    });

    byId('markdown-cancel').addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => {
      if (!draft || easyMDE.value() === draft.text) return;
      event.preventDefault();
      setStatus('点击“取消”放弃修改，或点击“应用到正文”保存。');
    });
    byId('markdown-apply').addEventListener('click', async () => {
      if (!draft) return;
      const value = easyMDE.value();
      if (value === draft.text) {
        dialog.close();
        return;
      }
      if (draft.project !== getProject() || draft.html !== editor.innerHTML) {
        setStatus('正文已更新。可复制当前 Markdown，再重新打开编辑器合并修改。');
        return;
      }

      const fragment = documentFromSource(markdownWithWordContent(value, text => easyMDE.markdown(text)), draft.citations);
      const button=byId('markdown-apply');
      button.disabled=true;
      try {
        if (await apply(fragment)) dialog.close();
        else setStatus('保存失败。Markdown 修改仍在这里，可复制后重试。');
      } finally { button.disabled=false; }
    });
    dialog.addEventListener('close', () => {
      draft = null;
      trigger.focus({ preventScroll: true });
    });
  };
})();
