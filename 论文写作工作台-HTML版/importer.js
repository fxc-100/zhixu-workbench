/* 知序工作台 · 本地导入解析（无外部依赖）
 * 支持 BibTeX / RIS / CSV / 粘贴文本 解析为题录；
 * 支持 .docx（OOXML zip）解析为编辑器 HTML。
 */
(() => {
  'use strict';

  const decoder = new TextDecoder('utf-8');
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = v => String(v ?? '').replace(/\\?[{}]/g, '').replace(/\s+/g, ' ').trim();

  // ---------- 题录文本解析 ----------
  function parseBib(text) {
    const out = [];
    const re = /@(\w+)\s*\{\s*([^,\n]*)\s*,/g;
    let m;
    while ((m = re.exec(text))) {
      const start = re.lastIndex;
      let end = start, depth = 1, quoted = false;
      for (; end < text.length && depth; end++) {
        const ch = text[end];
        if (ch === '\\') { end++; continue; }
        if (ch === '"' && depth === 1) quoted = !quoted;
        if (!quoted && ch === '{') depth++;
        if (!quoted && ch === '}') depth--;
      }
      if (depth || quoted) continue;
      const body = text.slice(start, end - 1);
      re.lastIndex = end;
      const fields = {};
      const fre = /(\w+)\s*=\s*(\{[\s\S]*?\}|"[\s\S]*?"|[^,\n]+)/g;
      let f;
      while ((f = fre.exec(body))) {
        let v = f[2].trim();
        if (v.startsWith('{') && v.endsWith('}')) v = v.slice(1, -1);
        else if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
        fields[f[1].toLowerCase()] = clean(v);
      }
      const typeMap = { article: 'J', inproceedings: 'C', conference: 'C', phdthesis: 'D', mastersthesis: 'D', book: 'M', incollection: 'M', techreport: 'R', standard: 'S', patent: 'P', misc: 'Z' };
      const YEAR = fields.year || '';
      const entryType = m[1].toLowerCase();
      const outRec = {
        id: uid(), title: fields.title || '', author: (fields.author || '').replace(/\s+and\s+/gi, ', '),
        year: /^\d{4}$/.test(YEAR) ? YEAR : (YEAR.match(/\d{4}/) || [''])[0],
        source: entryType === 'incollection' ? fields.publisher || '' : fields.journal || fields.booktitle || fields.publisher || fields.institution || '',
        volume: fields.volume || '', issue: fields.number || '', pages: fields.pages || '',
        type: typeMap[entryType] || 'J', doi: fields.doi || '', url: fields.url || '',
        ...(typeMap[entryType] === 'M' ? { kind: entryType === 'incollection' ? 'chapter' : 'book', isbn: fields.isbn || '',
          edition: fields.edition || '', editor: fields.editor || '', containerTitle: fields.booktitle || '' } : {}),
        keywords: (fields.keywords || '').split(/[,;]/).map(s => s.trim()).filter(Boolean),
        abstract: fields.abstract || '', availability: fields.abstract ? 'abstract' : 'citation', origin: '文件导入',
      };
      if (outRec.title) out.push(outRec);
    }
    return out;
  }

  function parseRis(text) {
    const out = [];
    let cur = null;
    const typeMap = { JOUR: 'J', CONF: 'C', CPAPER: 'C', THES: 'D', BOOK: 'M', CHAP: 'M', RPRT: 'R', STAND: 'S', PAT: 'P', ELEC: 'J', GEN: 'Z' };
    const flush = () => { if (cur && cur.title) out.push(cur); cur = null; };
    text.split(/\r?\n/).forEach(line => {
      const m = line.match(/^([A-Z0-9]{2})\s{2}-\s?(.*)$/);
      if (!m) return;
      const tag = m[1], val = clean(m[2]);
      if (tag === 'TY') { flush(); cur = { id: uid(), title: '', author: '', year: '', source: '', volume: '', issue: '', pages: '', type: typeMap[val] || 'J', ...(typeMap[val] === 'M' ? {kind:val==='CHAP'?'chapter':'book'} : {}), doi: '', keywords: [], abstract: '', availability: 'citation', origin: '文件导入' }; return; }
      if (!cur) return;
      if (tag === 'ER') { flush(); return; }
      if (cur.kind === 'chapter' && (tag === 'T2' || tag === 'BT')) cur.containerTitle = val;
      else if (tag === 'TI' || tag === 'T1' || tag === 'BT') cur.title = cur.title || val;
      else if (tag === 'AU' || tag === 'A1' || tag === 'A2') cur.author = cur.author ? cur.author + ', ' + val : val;
      else if (tag === 'PY' || tag === 'Y1' || tag === 'DA') cur.year = (val.match(/\d{4}/) || [''])[0];
      else if (tag === 'JO' || tag === 'JF' || tag === 'JA' || tag === 'T2' || tag === 'PB') cur.source = cur.source || val;
      else if (tag === 'VL') cur.volume = val;
      else if (tag === 'IS') cur.issue = val;
      else if (tag === 'SP' || tag === 'EP') cur.pages = tag === 'SP' ? val : (cur.pages ? cur.pages + '-' + val : val);
      else if (tag === 'DO') cur.doi = val;
      else if (tag === 'SN' && cur.type === 'M') cur.isbn = val;
      else if (tag === 'ET' && cur.type === 'M') cur.edition = val;
      else if (tag === 'UR') cur.url = val;
      else if (tag === 'KW') cur.keywords.push(val);
      else if (tag === 'AB' || tag === 'N2') { cur.abstract = (cur.abstract ? cur.abstract + ' ' : '') + val; cur.availability = 'abstract'; }
    });
    flush();
    return out;
  }

  function parseCsv(text, defaultType = '') {
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    if (!rows.length) return [];
    const header = rows[0].map(h => h.trim().toLowerCase());
    const idx = names => { for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i; } return -1; };
    const iTitle = idx(['title', '题名', '标题', '书名']), iAuthor = idx(['author', '作者']), iYear = idx(['year', '年份']);
    const iSource = idx(['source', 'journal', 'publisher', '来源', '期刊', '出版社']), iType = idx(['type', '类型']), iDoi = idx(['doi']);
    const iVolume = idx(['volume', '卷']), iIssue = idx(['issue', 'number', '期']), iPages = idx(['pages', 'page', '页码']);
    const iAbs = idx(['abstract', '摘要']), iKw = idx(['keywords', '关键词']);
    const iIsbn = idx(['isbn', 'isbn-13', 'isbn13', 'isbn-10', 'isbn10', '书号']), iEdition = idx(['edition', '版次']);
    const iContainer = idx(['booktitle', 'container_title', '收录书名']), iUrl = idx(['url', '原文链接']);
    if (iTitle < 0) return [];
    return rows.slice(1).filter(r => r[iTitle] && r[iTitle].trim()).map(r => {
      const abs = iAbs >= 0 ? clean(r[iAbs]) : '';
      const typeRaw = (iType >= 0 ? clean(r[iType]) : '') || defaultType;
      const bookType = /chapter|incollection|章节/i.test(typeRaw) ? 'chapter'
        : /^(M|book|专著|图书)$/i.test(typeRaw) || (!typeRaw && iIsbn >= 0 && r[iIsbn]) ? 'book' : '';
      return {
        id: uid(), title: clean(r[iTitle]), author: iAuthor >= 0 ? clean(r[iAuthor]) : '',
        year: iYear >= 0 ? (clean(r[iYear]).match(/\d{4}/) || [''])[0] : '',
        source: iSource >= 0 ? clean(r[iSource]) : '',
        volume: iVolume >= 0 ? clean(r[iVolume]) : '', issue: iIssue >= 0 ? clean(r[iIssue]) : '', pages: iPages >= 0 ? clean(r[iPages]) : '',
        type: bookType ? 'M' : /^(J|D|M|C|R|S|P|N|Z)$/.test(typeRaw) ? typeRaw : 'J',
        ...(bookType ? {kind:bookType,isbn:clean(r[iIsbn]),edition:clean(r[iEdition]),containerTitle:clean(r[iContainer])} : {}),
        url: clean(r[iUrl]),
        doi: iDoi >= 0 ? clean(r[iDoi]) : '',
        keywords: iKw >= 0 ? clean(r[iKw]).split(/[,;，；]/).map(s => s.trim()).filter(Boolean) : [],
        abstract: abs, availability: abs ? 'abstract' : 'citation', origin: '文件导入',
      };
    });
  }

  function detectFormat(text) {
    const t = text.trim();
    if (/^@\w+\s*\{/m.test(t)) return 'bib';
    if (/^TY\s{2}-\s/m.test(t)) return 'ris';
    if (/^\s*[^\n,]+,[^\n,]+/m.test(t) && /title|题名|标题/i.test(t.split('\n')[0])) return 'csv';
    return 'csv';
  }

  function parseRecords(text, format) {
    const fmt = format || detectFormat(text);
    if (fmt === 'bib') return parseBib(text);
    if (fmt === 'ris') return parseRis(text);
    if (fmt === 'csv') return parseCsv(text);
    return [];
  }

  function parseBookCatalog(text) {
    const format = detectFormat(text);
    const records = format === 'csv' ? parseCsv(text, 'M') : parseRecords(text, format);
    return records.filter(record => record.type === 'M' && record.title)
      .map(record => ({ ...record, catalogHint: 'zlibrary' }));
  }

  function parseProviderExport(text, provider) {
    let records;
    if (/^%0\s/m.test(text)) {
      records = text.trim().split(/(?=^%0\s)/m).map(entry => {
        const fields = new Map();
        const lines = entry.matchAll(/^%([0-9A-Z@])\s+([^\r\n]+)/gm);
        for (const [, tag, value] of lines) {
          fields.set(tag, [...(fields.get(tag) || []), clean(value)]);
        }
        const field = tag => fields.get(tag)?.[0] || '';
        const summary = field('X');
        return {
          id: uid(), title: field('T'), author: (fields.get('A') || []).join('，'),
          year: field('D').match(/\b\d{4}\b/)?.[0] || '',
          source: field('J') || field('B'), volume: field('V'), issue: field('N'),
          pages: field('P'), doi: field('R'), url: field('U'),
          type: /thesis|学位/i.test(field('0')) ? 'D' : 'J',
          abstract: summary, availability: summary ? 'abstract' : 'citation',
        };
      });
    } else records = parseRecords(text);
    return records.filter(record => record.title).map(record => ({
      ...record, provider, ...(provider==='sinomed'?{discipline:'medicine'}:{}), origin:'文件导入',
    }));
  }

  // ---------- .docx 正文解析 ----------
  function findSignature(view, len, signature) {
    const from = Math.max(0, len - 66000);
    for (let i = len - 4; i >= from; i--) if (view.getUint32(i, true) === signature) return i;
    return -1;
  }

  async function unzipEntries(arrayBuffer, wantedNames) {
    const view = new DataView(arrayBuffer);
    const eocd = findSignature(view, arrayBuffer.byteLength, 0x06054b50);
    if (eocd < 0) throw new Error('不是有效的 docx：找不到 ZIP 目录');
    const count = view.getUint16(eocd + 10, true);
    let off = view.getUint32(eocd + 16, true);
    const decoder8 = new TextDecoder('utf-8');
    const wanted = new Set(wantedNames);
    const found = {};
    for (let i = 0; i < count; i++) {
      if (view.getUint32(off, true) !== 0x02014b50) break;
      const method = view.getUint16(off + 10, true);
      const csize = view.getUint32(off + 20, true);
      const nlen = view.getUint16(off + 28, true);
      const elen = view.getUint16(off + 30, true);
      const clen = view.getUint16(off + 32, true);
      const localOff = view.getUint32(off + 42, true);
      const name = decoder8.decode(new Uint8Array(arrayBuffer, off + 46, nlen));
      if (wanted.has(name)) {
        const lnlen = view.getUint16(localOff + 26, true);
        const lelen = view.getUint16(localOff + 28, true);
        const dataStart = localOff + 30 + lnlen + lelen;
        const comp = new Uint8Array(arrayBuffer, dataStart, csize);
        if (method === 0) found[name] = decoder8.decode(comp);
        else if (method === 8) {
          if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压 docx，请使用 Chrome/Edge 新版本');
          const stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          found[name] = await new Response(stream).text();
        } else throw new Error('docx 使用了不支持的压缩方式：' + method);
      }
      off += 46 + nlen + elen + clen;
    }
    return found;
  }

  async function unzipDocumentXml(arrayBuffer) {
    const found = await unzipEntries(arrayBuffer, ['word/document.xml']);
    if (!found['word/document.xml']) throw new Error('docx 中找不到 word/document.xml');
    return found['word/document.xml'];
  }

  const localName = el => (el.localName || el.nodeName || '').replace(/^w:/, '').toLowerCase();
  const tagOf = el => {
    if (el.nodeType !== 1) return '';
    return (el.localName || '').toLowerCase();
  };

  function runsToHtml(node, doc) {
    let html = '';
    const walk = n => {
      if (n.nodeType === 3) { html += esc(n.nodeValue || ''); return; }
      if (n.nodeType !== 1) return;
      const tag = tagOf(n);
      if (tag === 't') { html += esc(n.textContent || ''); return; }
      if (tag === 'tab') { html += '\t'; return; }
      if (tag === 'br' || tag === 'cr') { html += '<br>'; return; }
      if (tag === 'deltext') return; // 删除修订内容不导入
      let open = '', close = '';
      if (tag === 'b') { open += '<strong>'; close = '</strong>' + close; }
      else if (tag === 'i') { open += '<em>'; close = '</em>' + close; }
      else if (tag === 'u') { open += '<u>'; close = '</u>' + close; }
      else if (tag === 'strike' || tag === 'dstrike') { open += '<s>'; close = '</s>' + close; }
      else if (tag === 'vertalign') {
        const val = n.getAttribute('w:val') || '';
        if (val === 'superscript') { open += '<sup>'; close = '</sup>' + close; }
        else if (val === 'subscript') { open += '<sub>'; close = '</sub>' + close; }
      }
      if (open) html += open;
      [...n.childNodes].forEach(walk);
      if (close) html += close;
    };
    [...node.childNodes].forEach(walk);
    return html;
  }

  function paragraphTag(node) {
    const styleEl = [...node.getElementsByTagName('*')].find(c => localName(c) === 'pstyle');
    const val = styleEl ? (styleEl.getAttribute('w:val') || '').toLowerCase() : '';
    if (!val) return 'p';
    if (/^(title|标题)$/.test(val)) return 'title';
    if (/(heading1|heading 1|标题1|标题 1|^1$|^h1$)/.test(val)) return 'h2';
    if (/(heading2|heading 2|标题2|标题 2|^2$|^h2$)/.test(val)) return 'h3';
    if (/(heading3|heading 3|标题3|标题 3|^3$|^h3$)/.test(val)) return 'h4';
    return 'p';
  }

  async function readDocx(file) {
    const buffer = await file.arrayBuffer();
    const xml = await unzipDocumentXml(buffer);
    const parsed = new DOMParser().parseFromString(xml, 'application/xml');
    if (parsed.getElementsByTagName('parsererror').length) throw new Error('docx 的 XML 解析失败');
    const body = [...parsed.getElementsByTagName('*')].find(e => localName(e) === 'body');
    if (!body) throw new Error('docx 中找不到正文 body');
    const out = [];
    let warnings = [];
    [...body.children].forEach(el => {
      const name = localName(el);
      if (name === 'p') {
        const inner = runsToHtml(el, parsed);
        const tag = paragraphTag(el);
        if (tag === 'title') return; // 项目标题单独保存，避免正文重复
        if (!inner.trim() && !inner.includes('<br>')) return;
        out.push(`<${tag}>${inner || '<br>'}</${tag}>`);
      } else if (name === 'tbl') {
        warnings.push('文档含表格，已按纯文本行导入（编辑器不支持表格）。');
        [...el.children].filter(c => localName(c) === 'tr').forEach(tr => {
          const cells = [...tr.children].filter(c => localName(c) === 'tc')
            .map(tc => [...tc.getElementsByTagName('*')].filter(e => localName(e) === 't').map(e => e.textContent).join(''));
          if (cells.some(Boolean)) out.push(`<p>${esc(cells.join(' | '))}</p>`);
        });
      }
    });
    return { html: out.join(''), paragraphCount: out.length, warnings };
  }

  // ---------- 自由文本 → 题录（供粘贴的文献信息 / PDF 文本层使用） ----------
  function parseFreeText(text) {
    const t = String(text || '').replace(/\r/g, '');
    if (!t.trim()) return [];
    const doiM = t.match(/\b10\.\d{4,9}\/[^\s，,;；)"'）]+/);
    const doi = doiM ? doiM[0].replace(/[.。]+$/, '') : '';
    const years = [...t.matchAll(/\b(19|20)\d{2}\b/g)].map(m => m[0]);
    const year = years[0] || '';
    // 候选行：去掉 DOI/作者/年份噪声后，取最长且含中文或较长英文的一行作题名
    const lines = t.split('\n').map(s => s.trim()).filter(Boolean)
      .map(s => s.replace(/\b10\.\d{4,9}\/\S+/g, '').replace(/\b(19|20)\d{2}\b/g, '').trim());
    const titleLine = lines.slice().sort((a, b) => b.length - a.length).find(s => s.length >= 6) || '';
    const title = clean(titleLine.replace(/^(题名|标题|Title)[:：]\s*/i, '').replace(/[.。,，;；]$/, ''));
    if (!title) return [];
    // 作者：抓「作者: xxx」或 DOI 上方的 "姓, 名 and 姓, 名"
    let author = '';
    const am = t.match(/(?:作者|Authors?|By)\s*[:：]\s*([^\n]{2,80})/i);
    if (am) author = clean(am[1]);
    else {
      const au = t.match(/([A-Z][A-Za-z‑'-]+(?:\s+[A-Z][A-Za-z‑'-]+){0,4}(?:,\s*[A-Z][A-Za-z‑'-]+)?(?:\s+and\s+[A-Z][A-Za-z‑'-]+(?:\s+[A-Z][A-Za-z‑'-]+){0,3})*)/);
      if (au && au[1] !== title) author = clean(au[1]).replace(/\s+and\s+/gi, ', ');
    }
    const jm = t.match(/(?:来源|期刊|Journal|Source|In)\s*[:：]\s*([^\n]{2,60})/i) || t.match(/([^\n]{2,40}),\s*(19|20)\d{2}\b/);
    const source = jm ? clean(jm[1]) : '';
    return [{ id: uid(), title, author, year, source, type: 'J', doi, volume: '', issue: '', pages: '', keywords: [], abstract: '', availability: 'citation', origin: '文本/PDF导入' }];
  }

  // ---------- PDF → 文本（尽力而为，无外部依赖） ----------
  function pdfStrings(bytes) {
    const out = [];
    const latin = v => {
      let s = '';
      for (let i = 0; i + 1 < v.length; i += 2) s += String.fromCharCode((v[i] << 8) | v[i + 1]);
      return s;
    };
    // 匹配 (...) 文本串（PDF 字面串，处理常见转义与八进制）
    const deesc = s => s.replace(/\\([nrtbf()\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[c] || c)).replace(/\\([0-7]{1,3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
    const literalRe = /\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f\s]+)>/g;
    let m;
    while ((m = literalRe.exec(bytes))) {
      if (m[1] !== undefined) out.push(deesc(m[1]));
      else {
        const hex = m[2].replace(/\s/g, '');
        if (hex.length % 4 === 0 && hex.length >= 8) {
          const s = latin(hex.match(/../g).map(h => parseInt(h, 16)));
          if (/[\u4e00-\u9fa5\w]/.test(s)) out.push(s);
        }
      }
    }
    return out;
  }
  async function extractPdfText(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    // 读取所有 stream ... endstream，尝试 FlateDecode 解压，再抽文本串
    const chunks = [];
    const head = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(bytes.length, 5)));
    if (!head.startsWith('%PDF')) throw new Error('不是有效的 PDF 文件');
    let pos = 0;
    while (pos < bytes.length - 7) {
      const s = bytes.indexOf(0x73, pos); // 's' of stream
      if (s < 0) break;
      const isStream = s + 7 <= bytes.length && new TextDecoder('latin1').decode(bytes.slice(s, s + 6)) === 'stream';
      if (isStream) {
        let ds = s + 6;
        if (bytes[ds] === 13) ds++; if (bytes[ds] === 10) ds++;
        let de = ds;
        while (de < bytes.length - 9 && !(bytes[de] === 101 && new TextDecoder('latin1').decode(bytes.slice(de, de + 9)) === 'endstream')) de++;
        const raw = bytes.slice(ds, de);
        chunks.push(raw);
        pos = de + 9;
      } else pos = s + 1;
    }
    let all = '';
    for (const raw of chunks) {
      let data = raw;
      // zlib 头 0x78：FlateDecode
      if (raw.length > 2 && raw[0] === 0x78 && typeof DecompressionStream !== 'undefined') {
        try { data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); } catch (_) { data = raw; }
      }
      all += pdfStrings(data).join(' ') + ' ';
    }
    // 补充：直接从原始文件抓 DOI（元数据里常有）
    const rawText = new TextDecoder('latin1').decode(bytes);
    const doiM = rawText.match(/10\.\d{4,9}\/[^\s<>()[\]]+/);
    return { text: all.trim(), rawDoi: doiM ? doiM[0] : '' };
  }

  // ---------- 高校论文模板自动识别与结构/排版提取 ----------
  function detectTemplateMeta(fileName = '', sampleText = '') {
    const baseName = String(fileName || '').replace(/\.(docx|doc|md|markdown|txt)$/i, '');
    const combined = `${baseName}\n${String(sampleText || '').slice(0, 1500)}`;
    const stripLead = s => s.replace(/^(?:适用于|适用|关于|新版|最新版|中国|中华|用于|面向|所属|归属)+(?=[\u4e00-\u9fa5]{2})/, '').trim();
    const uniRe = /([\u4e00-\u9fa5]{2,14}?(?:大学|科技大学|理工大学|师范大学|财经大学|政法大学|医科大学|农业大学|工业大学|交通大学|航空航天大学))/;
    const instRe = /([\u4e00-\u9fa5]{2,14}?(?:研究院|学院))/;
    const uniMatch = combined.match(uniRe) || combined.match(instRe);
    let university = uniMatch ? stripLead(uniMatch[1]) : '通用（不限高校）';
    if (/^(?:研究生|本科|学位|毕业|课程|实验|二级|本校)院$/.test(university)) university = '通用（不限高校）';

    let college = '';
    const collegeSource = university !== '通用（不限高校）' ? combined.replaceAll(university, ' ') : combined;
    const collegeMatch = collegeSource.match(/([\u4e00-\u9fa5]{2,16}?(?:学院|学部|系))/);
    if (collegeMatch) {
      const c = stripLead(collegeMatch[1]);
      if (c && !/^(?:研究生院|学位|本科生院|教务|论文)/.test(c)) college = c;
    }

    let category = '其他模板';
    if (/博士/.test(combined)) category = '博士学位论文';
    else if (/硕士|研究生/.test(combined)) category = '硕士学位论文';
    else if (/本科|学士|毕业设计|毕业论文/.test(combined)) category = '本科毕业论文';
    else if (/开题/.test(combined)) category = '开题报告';
    else if (/综述/.test(combined)) category = '文献综述';
    else if (/课程论文|课程设计/.test(combined)) category = '课程论文';
    else if (/期刊|投稿|journal/i.test(combined)) category = '期刊投稿';

    return { university, college, category, suggestedName: baseName || (university !== '通用（不限高校）' ? `${university}${category}` : category) };
  }

  function extractStyleSpec(stylesDoc, ids) {
    if (!stylesDoc) return null;
    const styles = [...stylesDoc.getElementsByTagName('*')].filter(e => localName(e) === 'style');
    const hit = styles.find(s => {
      const id = (s.getAttribute('w:styleId') || '').toLowerCase();
      const nameEl = [...s.children].find(c => localName(c) === 'name');
      const name = (nameEl?.getAttribute('w:val') || '').toLowerCase();
      return ids.includes(id) || ids.includes(name);
    });
    if (!hit) return null;
    const rPr = [...hit.children].find(c => localName(c) === 'rpr');
    const pPr = [...hit.children].find(c => localName(c) === 'ppr');
    const fonts = rPr ? [...rPr.children].find(c => localName(c) === 'rfonts') : null;
    const sz = rPr ? [...rPr.children].find(c => localName(c) === 'sz') : null;
    const spacing = pPr ? [...pPr.children].find(c => localName(c) === 'spacing') : null;
    const bEl = rPr ? [...rPr.children].find(c => localName(c) === 'b') : null;
    const intAttr = (el, attr, min, max) => {
      const raw = el?.getAttribute(attr);
      if (raw == null || raw.trim() === '') return undefined;
      const num = Math.round(Number(raw));
      return Number.isInteger(num) && num >= min && num <= max ? num : undefined;
    };
    const spec = {};
    if (fonts?.getAttribute('w:eastAsia')) spec.eastAsia = fonts.getAttribute('w:eastAsia');
    if (fonts?.getAttribute('w:ascii')) spec.ascii = fonts.getAttribute('w:ascii');
    if (fonts?.getAttribute('w:eastAsia') && !spec.face) spec.face = fonts.getAttribute('w:eastAsia');
    const sizeVal = intAttr(sz, 'w:val', 2, 400);
    if (sizeVal !== undefined) spec.size = sizeVal;
    if (bEl) spec.bold = bEl.getAttribute('w:val') !== '0';
    const lineVal = intAttr(spacing, 'w:line', 120, 1200);
    if (lineVal !== undefined) spec.line = lineVal;
    const afterVal = intAttr(spacing, 'w:after', 0, 7200);
    if (afterVal !== undefined) spec.after = afterVal;
    const beforeVal = intAttr(spacing, 'w:before', 0, 7200);
    if (beforeVal !== undefined) spec.before = beforeVal;
    return Object.keys(spec).length ? spec : null;
  }

  function extractLayoutProfile(docParsed, stylesXml) {
    const stylesDoc = stylesXml ? new DOMParser().parseFromString(stylesXml, 'application/xml') : null;
    const profile = {};
    const pgMar = [...docParsed.getElementsByTagName('*')].find(e => localName(e) === 'pgmar');
    if (pgMar) {
      const marginVal = attr => {
        const raw = pgMar.getAttribute(attr);
        if (raw == null || raw.trim() === '') return 1440;
        const num = Math.round(Number(raw));
        return Number.isInteger(num) && num >= 0 && num <= 7200 ? num : 1440;
      };
      profile.margins = {
        top: marginVal('w:top'),
        right: marginVal('w:right'),
        bottom: marginVal('w:bottom'),
        left: marginVal('w:left'),
      };
    }
    const defRPr = stylesDoc ? [...stylesDoc.getElementsByTagName('*')].find(e => localName(e) === 'rprdefault') : null;
    const normal = extractStyleSpec(stylesDoc, ['normal', '正文']) || {};
    if (defRPr) {
      const f = [...defRPr.getElementsByTagName('*')].find(e => localName(e) === 'rfonts');
      const sz = [...defRPr.getElementsByTagName('*')].find(e => localName(e) === 'sz');
      if (f?.getAttribute('w:eastAsia') && !normal.eastAsia) normal.eastAsia = f.getAttribute('w:eastAsia');
      if (f?.getAttribute('w:ascii') && !normal.ascii) normal.ascii = f.getAttribute('w:ascii');
      if (sz?.getAttribute('w:val') && !normal.size) {
        const num = Math.round(Number(sz.getAttribute('w:val')));
        if (Number.isInteger(num) && num >= 2 && num <= 400) normal.size = num;
      }
    }
    if (Object.keys(normal).length) profile.body = normal;
    const h1 = extractStyleSpec(stylesDoc, ['heading1', 'heading 1', '标题1', '标题 1', '1']);
    const h2 = extractStyleSpec(stylesDoc, ['heading2', 'heading 2', '标题2', '标题 2', '2']);
    const h3 = extractStyleSpec(stylesDoc, ['heading3', 'heading 3', '标题3', '标题 3', '3']);
    if (h1) profile.h1 = h1;
    if (h2) profile.h2 = h2;
    if (h3) profile.h3 = h3;
    const parts = [];
    if (profile.body?.eastAsia) parts.push(profile.body.eastAsia);
    if (profile.body?.size) parts.push(`${profile.body.size / 2}pt`);
    if (profile.body?.line) parts.push(`${(profile.body.line / 240).toFixed(2).replace(/\.00$/, '')}倍行距`);
    if (profile.h3) parts.push('含3级标题样式');
    return { layoutProfile: Object.keys(profile).length ? profile : null, layoutSummary: parts.join(' · ') };
  }

  function pushHeadingEntry(headings, level, rawText) {
    const title = String(rawText || '').replace(/\.{2,}\s*\d+\s*$/, '').replace(/…+\s*\d+\s*$/, '').trim();
    if (!title || title.length > 100) return;
    if (level === 1) headings.push(title);
    else if (level === 2) {
      if (!headings.length) headings.push('正文');
      headings.push({ sub: title });
    } else if (level >= 3) {
      if (!headings.length) headings.push('正文');
      const last = headings.at(-1);
      if (typeof last === 'string') headings.push({ sub: '主要内容' });
      headings.push({ sub3: title });
    }
  }

  function inferLineLevel(line) {
    const trimmed = line.trim();
    if (!trimmed) return 0;
    if (/^(?:第\s*[一二三四五六七八九十百\d]+\s*[章节篇]|摘要|Abstract|绪论|引言|文献综述|结论|参考文献|致谢|附录)/i.test(trimmed)) return 1;
    if (/^\d+\.\d+\.\d+\s+/.test(trimmed)) return 3;
    if (/^\d+\.\d+\s+/.test(trimmed) || /^[（(][一二三四五六七八九十\d]+[）)]/.test(trimmed)) return 2;
    if (/^[一二三四五六七八九十]+[、.]\s*/.test(trimmed)) return 1;
    return 0;
  }

  async function parseDocxTemplate(file) {
    const buffer = await file.arrayBuffer();
    const files = await unzipEntries(buffer, ['word/document.xml', 'word/styles.xml']);
    const xml = files['word/document.xml'];
    if (!xml) throw new Error('docx 中找不到 word/document.xml');
    const parsed = new DOMParser().parseFromString(xml, 'application/xml');
    if (parsed.getElementsByTagName('parsererror').length) throw new Error('docx 模板 XML 解析失败');
    const body = [...parsed.getElementsByTagName('*')].find(e => localName(e) === 'body');
    const headings = [], plainLines = [];
    let hasExplicitHeadings = false;
    if (body) {
      [...body.children].forEach(el => {
        if (localName(el) !== 'p') return;
        const text = [...el.getElementsByTagName('*')].filter(n => localName(n) === 't').map(n => n.textContent || '').join('').trim();
        if (!text) return;
        plainLines.push(text);
        const tag = paragraphTag(el);
        if (tag === 'h2') { hasExplicitHeadings = true; pushHeadingEntry(headings, 1, text); }
        else if (tag === 'h3') { hasExplicitHeadings = true; pushHeadingEntry(headings, 2, text); }
        else if (tag === 'h4') { hasExplicitHeadings = true; pushHeadingEntry(headings, 3, text); }
      });
    }
    if (!hasExplicitHeadings) {
      for (const line of plainLines) {
        const lvl = inferLineLevel(line);
        if (lvl) pushHeadingEntry(headings, lvl, line);
      }
    }
    const sampleText = plainLines.slice(0, 60).join('\n');
    const meta = detectTemplateMeta(file.name, sampleText);
    const { layoutProfile, layoutSummary } = extractLayoutProfile(parsed, files['word/styles.xml']);
    const levels = headings.some(h => h?.sub3) ? 3 : headings.some(h => h?.sub) ? 2 : 1;
    return {
      name: meta.suggestedName,
      university: meta.university,
      college: meta.college,
      category: meta.category,
      levels,
      headings,
      layoutProfile,
      layoutSummary: layoutSummary || '沿用默认排版',
      desc: `从「${file.name}」收录，归属 ${meta.university}${meta.college ? ' · ' + meta.college : ''}`,
      sourceFileName: file.name,
    };
  }

  function parseTextTemplate(text, fileName = '') {
    const headings = [];
    const rawLines = String(text || '').split(/\r?\n/);
    for (const raw of rawLines) {
      if (!raw.trim()) continue;
      const md = raw.match(/^\s*(#{1,6})\s+(.+)$/);
      if (md) {
        pushHeadingEntry(headings, Math.min(3, md[1].length), md[2]);
        continue;
      }
      const indent = raw.match(/^([ \t]*)/)?.[1].replace(/\t/g, '  ').length || 0;
      if (indent >= 4) pushHeadingEntry(headings, 3, raw.trim());
      else if (indent >= 2) pushHeadingEntry(headings, 2, raw.trim());
      else {
        const inferred = inferLineLevel(raw);
        pushHeadingEntry(headings, inferred || 1, raw.trim());
      }
    }
    const meta = detectTemplateMeta(fileName, text);
    const levels = headings.some(h => h?.sub3) ? 3 : headings.some(h => h?.sub) ? 2 : 1;
    return {
      name: meta.suggestedName,
      university: meta.university,
      college: meta.college,
      category: meta.category,
      levels,
      headings,
      layoutProfile: null,
      layoutSummary: '结构大纲模板',
      desc: fileName ? `从「${fileName}」收录` : '手动收录模板',
      sourceFileName: fileName,
    };
  }

  window.ZHIXU_IMPORT = { detectFormat, parseRecords, parseBookCatalog, parseProviderExport, readDocx, parseBib, parseRis, parseCsv, parseFreeText, extractPdfText, parseDocxTemplate, parseTextTemplate, detectTemplateMeta };
})();
