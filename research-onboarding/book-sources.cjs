'use strict';

const sourceRegistry = require('./source-registry.cjs');

const bad = (status, code, message) => Object.assign(new Error(message), { status, code });
const text = value => String(Array.isArray(value) ? value[0] ?? '' : value ?? '').trim();
const names = value => (Array.isArray(value) ? value : [value]).map(text).filter(Boolean);
const yearOf = value => text(value).match(/^\d{4}/)?.[0] || '';
const urlFor = (base, params) => { const url = new URL(base); url.search = new URLSearchParams(params); return url; };
const withName = (fields, authors) => ({ type: 'M', kind: 'book', availability: 'citation', ...fields, authors, author: authors.join('、') });

async function readJson(url) {
  const mailto = sourceRegistry.getRuntimeCredential('CROSSREF_MAILTO');
  const target = new URL(String(url));
  if (target.hostname === 'api.crossref.org' && mailto && !target.searchParams.has('mailto')) {
    target.searchParams.set('mailto', mailto);
  }
  const response = await fetch(target, {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      'User-Agent': mailto ? `zhixu-workbench/1.0 (mailto:${mailto})` : 'zhixu-workbench/1.0',
    },
  });
  if (!response.ok) { await response.body?.cancel(); throw new Error('upstream status'); }
  return response.json();
}

function query(params) {
  const q = text(params.get('q'));
  if (!q || q.length > 160) throw bad(400, 'BOOK_QUERY_INVALID', '请输入 1–160 字的检索词。');
  return { q, titleOnly: params.get('titleOnly') === '1' };
}

async function modern(params) {
  if (!sourceRegistry.isSourceEnabled('modern_books')) {
    throw bad(503, 'SOURCE_DISABLED', '现代书籍检索已在设置中停用。');
  }
  const { q, titleOnly } = query(params);
  const key = sourceRegistry.getRuntimeCredential('GOOGLE_BOOKS_API_KEY');
  if (key) {
    try {
      const terms = titleOnly ? 'intitle:"' + q.replace(/["\\]/g, ' ') + '"' : q;
      const data = await readJson(urlFor('https://www.googleapis.com/books/v1/volumes', { q: terms, key, maxResults: 20, printType: 'books' }));
      const records = (data.items || []).flatMap(({ id, volumeInfo: v }) => id && v?.title ? [withName({
        provider: 'google-books', sourceId: id, title: text(v.title), year: yearOf(v.publishedDate),
        source: text(v.publisher), publisher: text(v.publisher), isbn: (v.industryIdentifiers || []).filter(x => /^ISBN_1[03]$/.test(x.type)).map(x => x.identifier).join(' / '),
        url: 'https://books.google.com/books?id=' + encodeURIComponent(id),
      }, names(v.authors))] : []);
      if (records.length) return { provider: 'google-books', records };
    } catch (_) { /* Never forward errors containing request URLs or credentials. */ }
  }
  try {
    const data = await readJson(urlFor('https://api.crossref.org/works', {
      [titleOnly ? 'query.title' : 'query.bibliographic']: q, filter: 'type:book', rows: 20,
    }));
    const records = (data?.message?.items || []).flatMap(v => v.DOI && text(v.title) ? [withName({
      provider: 'crossref', sourceId: v.DOI, doi: v.DOI, title: text(v.title), year: String(v.published?.['date-parts']?.[0]?.[0] || ''),
      source: text(v.publisher), publisher: text(v.publisher), isbn: names(v.ISBN).join(' / '), url: 'https://doi.org/' + v.DOI,
    }, (v.author || []).map(a => a.name || [a.given, a.family].filter(Boolean).join(' ')).filter(Boolean))] : []);
    return { provider: 'crossref', records };
  } catch (_) {
    throw bad(502, 'BOOK_SEARCH_UNAVAILABLE', '书籍来源暂不可用，请稍后重试。');
  }
}

module.exports = { modern };
