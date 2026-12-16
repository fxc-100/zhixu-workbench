(() => {
  'use strict';

  const sectionPattern = /^(?:[\d.]+[.)]?\s*)?(abstract|introduction|(?:materials and )?methods?|results?(?: continued)?|discussion|conclusions?|references|摘要|引言|前言|研究方法|材料与方法|方法|研究结果|结果|讨论|结论|参考文献)\s*[:：]?$/i;
  const captionPattern = /^(figure|fig\.?|table|图|表)\s*([A-Z]?\d+(?:[.\-]\d+)*[a-z]?|[一二三四五六七八九十]+)(?=\s|[.:：、(（]|[\p{Script=Han}]|$)[\s.:：、]*(.+)$/iu;
  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const words = text => text.normalize('NFKC').toLowerCase().match(/[a-z][a-z0-9%-]*|\d+%?|[\p{Script=Han}]+/gu) || [];
  const stem = word => word.replace(/(?:ed|s)$/g, '');
  const critical = /\b(?:improv|increas|decreas|reduc|found|show|indicat|suggest|differ|associat)|提高|减少|降低|发现|表明|结果显示|差异|相关/i;
  const stop = new Set('what which how why does did are the was were this that from with about when and paper study'.split(' '));

  function boxFor(items, pad = 0) {
    const x = Math.min(...items.map(item => item.x)) - pad;
    const y = Math.min(...items.map(item => item.y)) - pad;
    const right = Math.max(...items.map(item => item.x + item.w)) + pad;
    const bottom = Math.max(...items.map(item => item.y + item.h)) + pad;
    return { x, y, w: right - x, h: bottom - y };
  }

  function join(items) {
    return items.reduce((text, item, index) => {
      const last = items[index - 1];
      if (!last) return item.text;
      const close = item.x - last.x - last.w < Math.min(item.h, last.h) * .3;
      return text + (close || /[\p{Script=Han}]$/u.test(text) && /^[\p{Script=Han}]/u.test(item.text) ? '' : ' ') + item.text;
    }, '');
  }

  function linesFor(items) {
    const groups = [];
    for (const item of items) {
      const group = groups.at(-1);
      const last = group?.at(-1);
      if (last && Math.abs(item.baseline - last.baseline) < Math.max(item.h, last.h) * .35 && item.x >= last.x && item.x - last.x - last.w < 30) {
        group.push(item);
      } else {
        groups.push([item]);
      }
    }
    return groups.map(group => ({ ...boxFor(group), text: join(group) }));
  }

  async function inspectPage(page, pdfjs) {
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = [];
    let nativeTextChars = 0;
    for (const item of content.items) {
      if (!item.str?.trim()) continue;
      nativeTextChars += item.str.replace(/[^\p{L}\p{N}]/gu, '').length;
      const [a, b, c, d, x, baseline] = pdfjs.Util.transform(view.transform, item.transform);
      const h = Math.hypot(c, d);
      if (!h || Math.abs(b) > Math.abs(a) * .2) continue;
      items.push({ text: item.str.trim(), x, y: baseline - h, baseline, w: Math.max(item.width, 1), h: h * 1.19 });
    }
    return { number: page.pageNumber, width: view.width, height: view.height, items, lines: linesFor(items), nativeTextChars };
  }

  function sentences(pages) {
    const results = [];
    let section = '';
    for (const page of pages) {
      const paragraphs = [];
      let block;
      for (const line of page.lines) {
        const heading = line.text.match(sectionPattern);
        if (heading) {
          section = heading[1];
          block = null;
          continue;
        }
        if (line.y < page.height * .035 || line.y > page.height * .95 || /^\d+$/.test(line.text)) continue;
        const last = block?.lines.at(-1);
        if (!last || line.y - last.y < 3 || line.y - last.y > Math.max(last.h, line.h) * 1.6 || Math.abs(line.x - last.x) > 25 || captionPattern.test(line.text)) {
          block = { section, lines: [] };
          paragraphs.push(block);
        }
        block.lines.push(line);
      }
      for (const paragraph of paragraphs) {
        let text = '';
        const offsets = paragraph.lines.map(line => {
          if (text && !(/[\p{Script=Han}]$/u.test(text) && /^[\p{Script=Han}]/u.test(line.text))) text += ' ';
          const start = text.length;
          text += line.text;
          return { start, end: text.length, line };
        });
        for (const match of text.matchAll(/[^。！？!?]+?(?:[。！？!?]|\.(?=\s+[A-Z\p{Script=Han}]|$)|$)/gu)) {
          const quote = match[0].trim();
          if (normalize(quote).length < 3) continue;
          const start = match.index + match[0].indexOf(quote);
          const end = start + quote.length;
          const boxes = offsets.filter(item => item.end > start && item.start < end).map(({ start: lineStart, end: lineEnd, line }) => {
            const length = lineEnd - lineStart;
            const left = Math.max(0, start - lineStart) / length;
            const right = Math.min(length, end - lineStart) / length;
            return { x: line.x + line.w * left, y: line.y, w: line.w * (right - left), h: line.h };
          });
          results.push({ type: 'quote', quote, section: paragraph.section, page: page.number, boxes });
        }
      }
    }
    return results;
  }

  const groups = [
    [/核心|结论|主要发现|观点|概括|摘要|conclusion|summary|main finding/i, /abstract|conclusion|摘要|结论/i],
    [/方法|如何设计|如何分组|样本|实验条件|methods?|sample size/i, /methods?|方法/i],
    [/比较|差多少|结果|有效|提升|影响|统计|results?|evidence/i, /results?|结果/i],
    [/局限|适用|外推|讨论|limitations?|discussion/i, /discussion|conclusion|讨论|结论/i],
  ];

  function search(index, query) {
    const compact = normalize(query);
    if (!compact) return [];
    const verbatim = index.filter(item => normalize(item.quote).includes(compact));
    if (verbatim.length) return verbatim.slice(0, 8);
    const queryWords = words(query).filter(word => !stop.has(word));
    const han = queryWords.flatMap(word => /[\p{Script=Han}]/u.test(word) ? Array.from(word).slice(1).map((char, i) => Array.from(word)[i] + char) : []);
    const english = queryWords.filter(word => /^[a-z0-9]/.test(word));
    const sectionGroup = groups.find(([intent]) => intent.test(query));
    return index.map(item => {
      const content = new Set(words(item.quote).map(stem));
      const overlap = english.filter(word => content.has(stem(word))).length * 3 + han.filter(word => item.quote.includes(word)).length * 2;
      const scoped = sectionGroup?.[1].test(item.section);
      const rank = overlap + (scoped ? 2 : 0) + (overlap || scoped ? Number(critical.test(item.quote)) : 0);
      return { item, rank };
    }).filter(hit => hit.rank > 0).sort((a, b) => b.rank - a.rank).slice(0, 6).map(hit => hit.item);
  }

  function candidateRegion(page, line, table) {
    const body = page.lines.filter(other => other.y > page.height * .07 && other.y < page.height * .93);
    const before = body.filter(other => other.y < line.y - 5 && other.x <= line.x + 28 && (other.text.length > 60 || sectionPattern.test(other.text) || captionPattern.test(other.text))).at(-1);
    const after = body.find(other => other.y > line.y + line.h * 1.7 && other.x <= line.x + 28 && (other.text.length > 66 || sectionPattern.test(other.text) || captionPattern.test(other.text)));
    const first = table ? line.y - 5 : Math.max(line.y - page.height * .48, before ? before.y + before.h + 5 : page.height * .08);
    const last = table ? Math.min(page.height * .94, line.y + page.height * .40, after ? after.y - 5 : page.height) : line.y + line.h + Math.max(22, line.h * 2);
    const rightColumn = line.x >= page.width * .45;
    const twoColumns = !rightColumn && body.some(other => Math.abs(other.y - line.y) < 45 && other.x > page.width * .58 && other.w > page.width * .29);
    const left = Math.max(0, Math.min(line.x - 13, rightColumn ? page.width * .5 : page.width * .09));
    const right = twoColumns ? page.width * .52 : page.width - Math.min(left, page.width * .07);
    return { x: left, y: first, w: Math.max(30, right - left), h: Math.max(24, last - first) };
  }

  function figures(pages) {
    return pages.flatMap(page => page.lines.toSorted((a, b) => a.y - b.y || a.x - b.x).flatMap(line => {
      const match = line.text.match(captionPattern);
      if (!match) return [];
      const type = /^(table|表)$/i.test(match[1]) ? 'table' : 'figure';
      const label = `${type === 'table' ? '表' : '图'} ${match[2]}`;
      return [{ id: `${page.number}-${type}-${Math.round(line.y)}-${Math.round(line.x)}`, type, label, page: page.number, caption: line.text, region: candidateRegion(page, line, type === 'table') }];
    }));
  }

  function tableText(page, region, caption) {
    const groups = [];
    const items = page.items.filter(item => item.x + item.w * .5 >= region.x && item.x + item.w * .5 <= region.x + region.w && item.baseline >= region.y && item.baseline <= region.y + region.h);
    for (const item of items.toSorted((a, b) => a.baseline - b.baseline)) {
      const row = groups.at(-1);
      if (row && Math.abs(item.baseline - row[0].baseline) < 4) row.push(item);
      else groups.push([item]);
    }
    const rows = groups.map(row => {
      const columns = [];
      for (const item of row.toSorted((a, b) => a.x - b.x)) {
        const column = columns.at(-1);
        const last = column?.at(-1);
        if (last && item.x - last.x - last.w < Math.max(9, last.h * 1.25)) column.push(item);
        else columns.push([item]);
      }
      return columns.map(join).join('\t');
    }).filter(row => normalize(row) !== normalize(caption));
    return rows.join('\n');
  }

  window.ReadingCore = { inspectPage, sentences, search, figures, tableText, boxFor };
})();
