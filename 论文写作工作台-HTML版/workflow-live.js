(() => {
  const cap = (text, length) => {
    const value = String(text || '').trim();
    return value.length > length ? value.slice(0, length).toWellFormed() + '…（节选）' : value;
  };

  const jsonOptions = (body, signal) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });

  async function streamAnswer(body, signal, onText) {
    const response = await fetch('/api/ai/chat', jsonOptions(body, signal));
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw Object.assign(Error(error.error || '节点请求失败。'), { status: response.status });
    }
    if (!response.body) throw Error('节点没有返回内容。');
    if (response.headers.get('X-Zhixu-Workflow-Fallback') === '1') onText?.('角色模型尚未配置，已切换至可用模型…');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', answer = '', finish;
    function read(line) {
      if (!line.trim()) return;
      const event = JSON.parse(line);
      if (event.error) throw Error(event.error);
      if (event.text) {
        answer += event.text;
        onText?.(answer);
      }
      if (event.done) finish = event.finish || 'stop';
    }
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          read(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
        }
      }
      read(buffer + decoder.decode());
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (!finish || !answer.trim()) throw Error('节点响应中断或没有返回内容。');
    return { answer, finish };
  }

  async function generate(role, prompt, signal, onText, { fallback = false, length } = {}) {
    const messages = [{ role: 'user', content: prompt }];
    const body = { workflowRole: role, messages, ...(length ? { workflowLength: length } : {}) };
    if (fallback) body.workflowFallback = true;
    let answer = '';
    for (let segment = 0; segment < 3; segment += 1) {
      const delivery = await streamAnswer(body, signal, text => onText?.(answer + text));
      answer += delivery.answer;
      if (delivery.finish !== 'length') return answer.trim();
      messages.push({ role: 'assistant', content: delivery.answer }, {
        role: 'user',
        content: '请继续上段未完成的正文，从中断位置直接接写，保持原来的结构和引用编号。省略重复内容和续写说明。',
      });
    }
    throw Error('输出超过单次工作流可处理的篇幅，请缩小任务范围后重试。');
  }

  function describe(records) {
    return records.map((record, index) => `资料 [资料${index + 1}] ${cap(record.title, 120)}，${cap(record.author, 60)} ${cap(record.year, 12)}，${cap(record.source, 60)}${record.doi ? '，DOI ' + cap(record.doi, 100) : ''}${record.abstract ? '，摘要 ' + cap(record.abstract, 170) : ''}`).join('\n');
  }

  async function lookup(url, options, label) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error?.message || (typeof data.error === 'string' ? data.error : label + '暂不可用。'));
    return data;
  }

  async function findPapers(query, signal, { source = 'wanfang', rows = 4 } = {}) {
    const limit = [4, 8, 12].includes(Number(rows)) ? Number(rows) : 4;
    const requests = [];
    if (source !== 'multi') {
      requests.push(lookup('/api/wf/search', jsonOptions({ q: query, rows: limit }, signal), '万方检索').then(data => {
        if (!data.ok || data.mode !== 'live') throw Error(data.error?.message || '万方检索当前不可用。');
        return (data.records || []).filter(record => record.sourceId);
      }));
    }
    if (source === 'multi' || source === 'mixed') {
      for (const provider of ['papers', 'medical', 'doaj']) {
        const params = new URLSearchParams({ q: query, source: provider, page: '1' });
        requests.push(lookup('/api/literature/search?' + params, { signal }, '综合学术检索').then(data => data.records || []));
      }
    }
    const settled = await Promise.allSettled(requests);
    signal?.throwIfAborted();
    const groups = settled.filter(result => result.status === 'fulfilled').map(result => result.value);
    if (!groups.length) throw settled[0].reason;
    const titleOf = record => String(record.title || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, '');
    const doiOf = record => String(record.doi || '').trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');
    const records = [];
    for (let index = 0; index < Math.max(...groups.map(group => group.length)); index += 1) {
      for (const group of groups) {
        const record = group[index];
        if (!record?.title) continue;
        const doi = doiOf(record), title = titleOf(record);
        const match = records.find(item => (doi && doi === doiOf(item)) || (title && title === titleOf(item)));
        if (match) {
          for (const key of ['doi', 'abstract', 'author', 'year', 'source']) if (!match[key] && record[key]) match[key] = record[key];
        } else if (records.length < limit) {
          records.push({ ...record });
        }
      }
    }
    return records;
  }

  let pdfQueue = Promise.resolve();
  function readLocalPdf(assetId, signal) {
    const job = pdfQueue.then(async () => {
      signal?.throwIfAborted();
      const file = await window.ZhixuStore?.FileStore?.get(assetId);
      const blob = file?.blob;
      if (!blob || !/^%PDF-/.test(await blob.slice(0, 5).text())) return '';
      if (!window.ReadingWorkbench) await import('./reading-workbench.js');
      const pages = await window.ReadingWorkbench.readArticleText(blob, { maxPages: 8, signal });
      return pages.filter(page => page.lines.some(line => line.trim())).slice(0, 2)
        .map(page => '第 ' + page.number + ' 页 ' + cap(page.lines.join(' '), 430)).join('\n');
    });
    pdfQueue = job.catch(() => {});
    return job;
  }

  async function readOriginal(record, signal) {
    const attachments = Array.isArray(record.attachments) ? record.attachments : [];
    const assets = [...new Set([record.assetId, record.fulltextAssetId, ...attachments
      .filter(item => item.type === 'application/pdf' || /\.pdf$/i.test(item.name || '') || item.assetId)
      .map(item => item.assetId || item.backendAssetId || item.id)].filter(Boolean))];
    for (const assetId of assets.slice(0, 3)) {
      const params = new URLSearchParams({ assetId, workId: record.workId || record.id || '' });
      try {
        const data = await lookup('/api/library/chunks?' + params, { signal }, '原文切片');
        const excerpt = (data.chunks || []).filter(chunk => chunk.text_content?.trim()).slice(0, 2)
          .map(chunk => [chunk.page_start ? '第 ' + chunk.page_start + ' 页' : chunk.section_name, cap(chunk.text_content, 430)].filter(Boolean).join(' ')).join('\n');
        if (excerpt) return excerpt;
      } catch {
        signal?.throwIfAborted();
      }
    }
    for (const assetId of assets.slice(0, 3)) {
      try {
        const excerpt = await readLocalPdf(assetId, signal);
        if (excerpt) return excerpt;
      } catch {
        signal?.throwIfAborted();
      }
    }
    return '';
  }

  window.workbenchWorkflowLive = { cap, generate, describe, findPapers, readOriginal };
})();
