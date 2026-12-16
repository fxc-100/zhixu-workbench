'use strict';

const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { gunzip } = require('node:zlib');
const { getPage } = require('./source-review-v2.cjs');
const sourceRegistry = require('./source-registry.cjs');

const catalogFile = path.join(__dirname, 'catalog-data', 'doab.json.gz');
const unzip = promisify(gunzip);
const pageSize = 12;
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const isbnDigits = value => String(value ?? '').toUpperCase().replace(/[^0-9X]/g, '');
const doiOf = value => {
  const doi = String(value ?? '').trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  return /^10\.\d{4,9}\/[^\s<>"']+$/i.test(doi) ? doi : '';
};
const paperTypes = { article: 'J', review: 'J', preprint: 'R', dissertation: 'D', book: 'M', 'book-chapter': 'M', 'journal-article': 'J', 'proceedings-article': 'C', 'posted-content': 'R', report: 'R' };

function repositoryPdfUrl(value) {
  let url;
  try { url=new URL(value); } catch { return ''; }
  if(url.protocol!=='https:'||url.username||url.password||url.port)return '';
  if(['arxiv.org','export.arxiv.org'].includes(url.hostname)){
    const id=url.pathname.match(/^\/(?:abs|pdf)\/((?:\d{4}\.\d{4,5}|[a-z][a-z.-]+\/\d{7})(?:v\d+)?)(?:\.pdf)?$/i)?.[1];
    if(id)return `https://arxiv.org/pdf/${id}`;
  }
  if(['philarchive.org','www.philarchive.org'].includes(url.hostname)){
    const id=url.pathname.match(/^\/(?:archive|rec)\/([a-z\d-]{3,40})$/i)?.[1];
    if(id)return `https://philarchive.org/archive/${id}`;
  }
  if(['aclanthology.org','www.aclanthology.org'].includes(url.hostname)){
    const id=url.pathname.match(/^\/((?:\d{4}\.[a-z\d-]+\.\d+|[a-z]\d{2}-\d{4}))(?:\.pdf|\/)?$/i)?.[1];
    if(id)return `https://aclanthology.org/${id}.pdf`;
  }
  return '';
}

function openPdfLinks(work){
  const locations=[work.best_oa_location,...(work.locations||[]).filter(location=>location.is_oa)];
  return [...new Set(locations.map(location=>repositoryPdfUrl(location?.pdf_url)||repositoryPdfUrl(location?.landing_page_url)||location?.pdf_url)
    .filter(url=>/^https:\/\//i.test(url||'')))];
}

async function fetchRepositoryPdf(url,signal,redirects=0){
  const response=await fetch(url,{redirect:'manual',signal,headers:{Accept:'application/pdf'}});
  if(response.status>=300&&response.status<400){
    await response.body?.cancel();
    const destination=response.headers.get('location');
    const next=destination&&repositoryPdfUrl(new URL(destination,url));
    if(!next||next===url||redirects>=2)throw Error('无法确认公开 PDF 的跳转地址。');
    return fetchRepositoryPdf(next,signal,redirects+1);
  }
  if(!response.ok||!response.body||!/^application\/(?:pdf|octet-stream)\b/i.test(response.headers.get('content-type')||'')){
    await response.body?.cancel();
    throw Error('公开资料库未返回 PDF。');
  }
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>5*1024*1024)throw Error('开放 PDF 超过 5 MB。');
    chunks.push(chunk);
  }
  const buffer=Buffer.concat(chunks,size);
  if(!buffer.subarray(0,1024).includes(Buffer.from('%PDF-')))throw Error('资料不是有效的 PDF。');
  return {url,buffer};
}

function error(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function record(provider, sourceId, fields) {
  const id = createHash('sha256').update(provider + ':' + sourceId).digest('hex').slice(0, 24);
  return { id, provider, sourceId, origin: '补充检索', ...fields, availability: fields.abstract ? 'abstract' : 'citation' };
}

let catalog;
function loadCatalog() {
  catalog ??= (async () => {
    try {
      const data = JSON.parse(await unzip(await readFile(catalogFile)));
      if (!Array.isArray(data.rows) || !data.rows.length) throw new Error('Missing records');
      const books = data.rows.map(book => ({
        book,
        title: normalize(book.title),
        isbn: String(book.isbn || '').split(',').map(isbnDigits).filter(Boolean),
        text: normalize([book.title, book.author, book.editor, book.source, book.containerTitle, book.year, book.doi].join(' ')),
      }));
      return { books, partial: Boolean(data.partial) };
    } catch {
      catalog = undefined;
      throw error(503, 'LITERATURE_CATALOG', '本地开放图书目录暂不可用，请联系工作台管理员。');
    }
  })();
  return catalog;
}

async function searchBooks(q, page) {
  if (!sourceRegistry.isSourceEnabled('doab')) throw error(503, 'SOURCE_DISABLED', 'DOAB 开放图书检索已在设置中停用。');
  const { books, partial } = await loadCatalog();
  const catalog = { size: books.length, partial };
  const search = normalize(q);
  const tokens = [...new Set(search.split(' ').filter(Boolean))];
  const isbnQuery = /^[\dXx\s-]+$/.test(q) ? isbnDigits(q) : '';
  const byIsbn = isbnQuery.length === 10 || isbnQuery.length === 13;
  const doi = doiOf(q).toLowerCase();
  if (!tokens.length) return { records: [], total: 0, hasMore: false, catalog };
  const matches = [];
  for (const item of books) {
    if (byIsbn && !item.isbn.includes(isbnQuery)) continue;
    if (doi && item.book.doi?.toLowerCase() !== doi) continue;
    if (!byIsbn && !doi && !tokens.every(token => item.text.includes(token))) continue;
    const score = item.title === search ? 4 : item.title.startsWith(search) ? 3 :
      item.title.includes(search) ? 2 : tokens.every(token => item.title.includes(token)) ? 1 : 0;
    matches.push({ book: item.book, score });
  }
  matches.sort((a, b) => b.score - a.score || b.book.year - a.book.year);
  const end = page * pageSize;
  const records = matches.slice(end - pageSize, end).map(({ book }) => {
    const { id, ...fields } = book;
    return record('doab', id, { ...fields, type: 'M' });
  });
  return { records, total: matches.length, hasMore: end < matches.length, catalog };
}

async function fetchData(url, name, timeout = 15000) {
  const target = new URL(String(url));
  const mailto = sourceRegistry.getRuntimeCredential('CROSSREF_MAILTO');
  if (target.hostname === 'api.crossref.org' && mailto && !target.searchParams.has('mailto')) {
    target.searchParams.set('mailto', mailto);
  }
  const userAgent = mailto ? `zhixu-workbench/1.0 (mailto:${mailto})` : 'zhixu-workbench/1.0';
  let response;
  try {
    response = await fetch(target, {
      headers: { Accept: 'application/json', 'User-Agent': userAgent },
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw error(502, 'LITERATURE_CONNECTION', `暂时无法连接 ${name}，请稍后重试。`);
  }
  if (response.status === 404 && name === 'Crossref') return null;
  if (response.status === 429 || response.status === 403 || response.status === 401) {
    throw error(503, 'LITERATURE_QUOTA', `${name} 当前无法继续查询，请稍后重试或检查服务端 API 配置。`);
  }
  if (!response.ok) throw error(502, 'LITERATURE_UPSTREAM', `${name} 暂时未能返回检索结果。`);
  try {
    return await response.json();
  } catch {
    throw error(502, 'LITERATURE_PAYLOAD', `${name} 返回的数据无法读取。`);
  }
}

const openLibraryCache = new Map();
let lastOpenLibraryRequest = 0;
async function fetchOpenLibrary(url) {
  const key = String(url);
  const cached = openLibraryCache.get(key);
  const now = Date.now();
  if (cached && now - cached.at < 120000) return cached.data;
  if (now - lastOpenLibraryRequest < 1000) {
    throw error(429, 'LITERATURE_QUOTA', 'Open Library 检索过于频繁，请稍后重试。');
  }
  lastOpenLibraryRequest = now;
  const data = await fetchData(url, 'Open Library');
  openLibraryCache.delete(key);
  openLibraryCache.set(key, { at: now, data });
  if (openLibraryCache.size > 30) openLibraryCache.delete(openLibraryCache.keys().next().value);
  return data;
}

async function searchOpenLibrary(q, page) {
  if (!sourceRegistry.isSourceEnabled('openlibrary')) throw error(503, 'SOURCE_DISABLED', 'Open Library 检索已在设置中停用。');
  const base = 'https://openlibrary.org';
  const isbn = q.replace(/^ISBN(?:-1[03])?\s*[:：]?\s*/i, '').replace(/[\s-]+/g, '').toUpperCase();
  if (/^(?:\d{9}[\dX]|\d{13})$/.test(isbn)) {
    if (page !== 1) return { records: [], total: 0, hasMore: false };
    const key = `ISBN:${isbn}`;
    const url = new URL('/api/books', base);
    url.search = new URLSearchParams({ bibkeys: key, jscmd: 'data', format: 'json' });
    const data = await fetchOpenLibrary(url);
    const book = data?.[key];
    const edition = String(book?.url || '').match(/^https?:\/\/openlibrary\.org(\/books\/OL\d+M)(?:[/?#]|$)/)?.[1];
    if (!book?.title || !edition) return { records: [], total: 0, hasMore: false };
    const item = record('openlibrary', edition, {
      kind: 'book', type: 'M', title: book.title,
      author: (book.authors || []).map(author => author.name).filter(Boolean).join('; '),
      source: (book.publishers || []).map(publisher => publisher.name).filter(Boolean).join('; '),
      year: String(book.publish_date || '').match(/\b\d{4}\b/)?.[0] || '', isbn, url: base + edition,
    });
    return { records: [item], total: 1, hasMore: false };
  }
  const url = new URL('/search.json', base);
  url.search = new URLSearchParams({
    q, page: String(page), limit: String(pageSize), fields: 'key,title,author_name,first_publish_year',
  });
  const data = await fetchOpenLibrary(url);
  if (!Array.isArray(data?.docs)) throw error(502, 'LITERATURE_PAYLOAD', 'Open Library 返回的目录无法识别。');
  const records = data.docs.filter(book => book.title && /^\/works\/OL\d+W$/.test(book.key)).map(book => record('openlibrary', book.key, {
    kind: 'book', type: 'M', title: book.title, author: (book.author_name || []).join('; '),
    firstPublishedYear: book.first_publish_year, url: base + book.key,
  }));
  const total = Number(data.numFound ?? data.num_found) || records.length;
  return { records, total, hasMore: page < 50 && page * pageSize < total };
}

function abstractFromIndex(index) {
  const words = [];
  for (const [word, positions] of Object.entries(index || {})) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      if (Number.isInteger(position) && position >= 0 && position < 1500) words[position] = word;
    }
  }
  return words.filter(Boolean).join(' ').slice(0, 10000);
}

async function lookupDoi(doi) {
  const data = await fetchData('https://api.crossref.org/works/' + encodeURIComponent(doi), 'Crossref');
  if (!data) return { records: [], total: 0, hasMore: false };
  const work = data.message;
  if (!work?.title?.[0]) throw error(502, 'LITERATURE_PAYLOAD', 'Crossref 返回的题录缺少题名。');
  const item = record('crossref', doi.toLowerCase(), {
    title: work.title[0],
    author: (work.author || []).map(a => a.name || [a.given, a.family].filter(Boolean).join(' ')).filter(Boolean).join(', '),
    type: paperTypes[work.type] || 'Z',
    year: String(work.issued?.['date-parts']?.[0]?.[0] || ''),
    source: work.type === 'book-chapter' ? work.publisher || '' : work['container-title']?.[0] || work.publisher || '',
    volume: work.volume || '',
    issue: work.issue || '',
    pages: work.page || '',
    doi: doiOf(work.DOI) || doi,
    url: 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/'),
    ...(work.type === 'book-chapter' ? { kind: 'chapter', containerTitle: work['container-title']?.[0] || '' } : {}),
  });
  return { records: [item], total: 1, hasMore: false };
}

function matchesPublicationYear(record, yearFrom, yearTo) {
  return (!yearFrom || record.year >= yearFrom)
    && (!yearTo || Boolean(record.year && record.year <= yearTo));
}

async function searchPapers(q, page, yearFrom, yearTo, includeBooks=false) {
  const doi = doiOf(q);
  if (doi) {
    if (!sourceRegistry.isSourceEnabled('crossref')) throw error(503, 'SOURCE_DISABLED', 'Crossref DOI 检索已在设置中停用。');
    if (page !== 1) return { records: [], total: 0, hasMore: false };
    const result = await lookupDoi(doi);
    const records = result.records.filter(item => matchesPublicationYear(item, yearFrom, yearTo));
    return { ...result, records, total: records.length };
  }
  if (!sourceRegistry.isSourceEnabled('openalex')) throw error(503, 'SOURCE_DISABLED', 'OpenAlex 检索已在设置中停用。');
  const url = new URL('https://api.openalex.org/works');
  const filters = ['type:article|review|preprint|dissertation'+(includeBooks?'|book|book-chapter':'')];
  if (yearFrom || yearTo) filters.push(`publication_year:${yearFrom || '1000'}-${yearTo || '9999'}`);
  url.search = new URLSearchParams({
    search: q, page: String(page), per_page: String(pageSize),
    filter: filters.join(','),
    select: 'id,doi,display_name,publication_year,type,authorships,primary_location,best_oa_location,locations,abstract_inverted_index,biblio',
  });
  const openalexKey = sourceRegistry.getRuntimeCredential('OPENALEX_API_KEY');
  if (openalexKey) url.searchParams.set('api_key', openalexKey);
  const data = await fetchData(url, 'OpenAlex');
  if (!Array.isArray(data.results)) throw error(502, 'LITERATURE_PAYLOAD', 'OpenAlex 返回的数据无法识别。');
  const records = data.results.filter(work => work.id && work.display_name).map(work => record('openalex', work.id, {
    title: work.display_name,
    author: (work.authorships || []).map(a => a.author?.display_name).filter(Boolean).join(', '),
    type: paperTypes[work.type] || 'Z',
    year: String(work.publication_year || ''),
    source: work.primary_location?.source?.display_name || '',
    volume: work.biblio?.volume || '',
    issue: work.biblio?.issue || '',
    pages: [...new Set([work.biblio?.first_page, work.biblio?.last_page].filter(Boolean))].join('–'),
    doi: doiOf(work.doi),
    url: work.best_oa_location?.landing_page_url || work.best_oa_location?.pdf_url || work.primary_location?.landing_page_url || work.doi || '',
    hasOpenPdf: openPdfLinks(work).length>0,
    ...(work.type==='book-chapter'?{kind:'chapter'}:{}),
    abstract: abstractFromIndex(work.abstract_inverted_index),
  }));
  const total = Number(data.meta?.count) || records.length;
  return { records, total, hasMore: page < 50 && page * pageSize < total };
}

async function writingPdf(id) {
  if (!/^W\d{1,20}$/.test(id || '')) throw error(400, 'LITERATURE_ID', '文献编号无效。');
  const request = new URL(id, 'https://api.openalex.org/works/');
  request.searchParams.set('select', 'id,best_oa_location,locations');
  const openalexKey = sourceRegistry.getRuntimeCredential('OPENALEX_API_KEY');
  if (openalexKey) request.searchParams.set('api_key', openalexKey);
  const work = await fetchData(request, 'OpenAlex');
  const unavailable = () => error(404, 'LITERATURE_PDF_UNAVAILABLE', '未找到可以核对的开放 PDF。');
  if (work?.id !== `https://openalex.org/${id}`) throw unavailable();
  const urls=openPdfLinks(work).slice(0,2);
  try {
    return await Promise.any(urls.map(async url=>{
      const known=repositoryPdfUrl(url);
      const pdf=known?await fetchRepositoryPdf(known,AbortSignal.timeout(12000)):await getPage(url,0,{pdfOnly:true});
      if(!pdf.url.startsWith('https://'))throw unavailable();
      return pdf;
    }));
  } catch { throw unavailable(); }
}

const pmidOf = value => String(value || '').match(/^(?:PMID\s*[:：]?\s*)?(\d{1,9})$/i)?.[1] || '';
const pmcidOf = value => String(value || '').match(/^PMC\d{1,10}$/i)?.[0].toUpperCase() || '';
const pubmedUrl = id => `https://pubmed.ncbi.nlm.nih.gov/${id}/`;
const europeBase = 'https://www.ebi.ac.uk/europepmc/webservices/rest/';

let lastNcbiRequest = Promise.resolve();
function ncbiUrl(pathname, params) {
  const url = new URL(pathname, 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/');
  url.search = new URLSearchParams({ db: 'pubmed', retmode: 'json', tool: 'zhixu_workbench', ...params });
  const ncbiEmail = sourceRegistry.getRuntimeCredential('NCBI_EMAIL');
  const ncbiKey = sourceRegistry.getRuntimeCredential('NCBI_API_KEY');
  if (ncbiEmail) url.searchParams.set('email', ncbiEmail);
  if (ncbiKey) url.searchParams.set('api_key', ncbiKey);
  return url;
}
async function waitForNcbiSlot() {
  const ready = lastNcbiRequest;
  lastNcbiRequest = ready.then(() => new Promise(resolve => setTimeout(resolve, 350)));
  await ready;
}
async function ncbi(pathname, params) {
  await waitForNcbiSlot();
  return fetchData(ncbiUrl(pathname, params), 'PubMed');
}

async function europeSearch(query, perPage) {
  if (!sourceRegistry.isSourceEnabled('europepmc')) {
    throw error(503, 'SOURCE_DISABLED', 'Europe PMC 已在设置中停用');
  }
  const url = new URL('search', europeBase);
  url.search = new URLSearchParams({ query, resultType: 'core', format: 'json', pageSize: String(perPage) });
  let data;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      data = await fetchData(url, 'Europe PMC', 18000);
      break;
    } catch (err) {
      if (attempt === 0 && err.code === 'LITERATURE_CONNECTION') continue;
      throw err;
    }
  }
  if (data?.errCode || data?.errMsg) {
    throw error(502, 'LITERATURE_UPSTREAM', `Europe PMC 返回错误：${data.errMsg || data.errCode}`);
  }
  if (!Array.isArray(data?.resultList?.result)) {
    throw error(502, 'LITERATURE_PAYLOAD', 'Europe PMC 返回的数据无法识别。');
  }
  return data.resultList.result;
}

async function probeEuropePmc(q) {
  const rows = await europeSearch(`SRC:MED AND (${String(q || 'diabetes').trim()})`, 5);
  return rows.map(item => {
    const pmid = pmidOf(item.pmid || item.id);
    const pmcid = pmcidOf(item.pmcid);
    const doi = doiOf(item.doi);
    return record('europepmc', pmid || pmcid || item.id || doi, {
      title: String(item.title || '').replace(/<[^>]*>/g, '').trim(),
      author: String(item.authorString || ''),
      year: String(item.pubYear || ''),
      source: String(item.journalTitle || ''),
      doi,
      pmid,
      pmcid,
      abstract: String(item.abstractText || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
      type: 'J',
      url: pmcid ? `https://europepmc.org/article/PMC/${pmcid}` : (pmid ? `https://europepmc.org/article/MED/${pmid}` : ''),
      medicalXml: Boolean(pmcid && item.isOpenAccess === 'Y' && item.inEPMC === 'Y'),
    });
  }).filter(item => item.title);
}

async function searchDoaj(q, page) {
  if (!sourceRegistry.isSourceEnabled('doaj')) throw error(503, 'SOURCE_DISABLED', 'DOAJ 开放期刊检索已在设置中停用。');
  const url = `https://doaj.org/api/search/articles/${encodeURIComponent(q)}?page=${page}&pageSize=${pageSize}`;
  const data = await fetchData(url, 'DOAJ', 15000);
  if (!Array.isArray(data?.results)) {
    throw error(502, 'LITERATURE_PAYLOAD', 'DOAJ 返回的数据无法识别。');
  }
  const records = data.results.map(item => {
    const bib = item?.bibjson || {};
    const doi = doiOf((bib.identifier || []).find(i => i?.type === 'doi')?.id);
    const links = Array.isArray(bib.link) ? bib.link : [];
    const fulltextLink = links.find(l => l?.type === 'fulltext' && /^https?:\/\//i.test(l.url || ''))?.url || links[0]?.url || '';
    const licenses = (bib.journal?.license || []).map(l => l?.type).filter(Boolean).join(', ');
    const issn = (bib.journal?.issns || []).filter(Boolean)[0] || '';
    const pages = [bib.start_page, bib.end_page].filter(Boolean).join('–');
    return record('doaj', item.id || doi || bib.title, {
      title: String(bib.title || '').trim(),
      author: (bib.author || []).map(a => a?.name).filter(Boolean).join(', '),
      year: String(bib.year || ''),
      source: String(bib.journal?.title || ''),
      issn,
      volume: String(bib.journal?.volume || ''),
      issue: String(bib.journal?.number || ''),
      pages,
      doi,
      abstract: String(bib.abstract || '').trim(),
      type: 'J',
      isOpenAccess: true,
      license: licenses,
      url: fulltextLink || (doi ? `https://doi.org/${doi}` : ''),
      fulltextUrl: fulltextLink,
    });
  }).filter(item => item.title);
  const total = Number(data.total) || records.length;
  return { records, total, hasMore: page < 50 && page * pageSize < total, sources: [{ name: 'DOAJ' }] };
}

async function ncbiAbstracts(ids) {
  await waitForNcbiSlot();
  const url = ncbiUrl('efetch.fcgi',{id:ids.join(','),rettype:'medline',retmode:'text'});
  const response = await fetch(url,{signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw error(502,'MEDICAL_ABSTRACTS','PubMed 摘要暂不可用。');
  const documents = (await response.text()).split(/(?=^PMID-\s)/m);
  return new Map(documents.map(document=>{
    const id=pmidOf(document.match(/^PMID-\s*(\d+)/m)?.[1]);
    const text=document.match(/^AB\s+-\s+([^\r\n]*(?:\r?\n {6}[^\r\n]*)*)/m)?.[1] || '';
    return [id,text];
  }).filter(([id,text])=>id&&text));
}

function medicalRecord(id, summary, europe, pubmedAbstract) {
  const articleId = kind => summary.articleids?.find(item => item.idtype === kind)?.value;
  const doi = doiOf(articleId('doi') || europe?.doi);
  const pmcid = pmcidOf(articleId('pmc') || europe?.pmcid);
  const abstract = String(europe?.abstractText || pubmedAbstract || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 12000);
  const title = summary.title || europe?.title;
  if (!title) return null;
  return record('pubmed', id, {
    title, pmid: id, pmcid, doi, abstract, type: 'J', discipline: 'medicine',
    author: (summary.authors || []).map(author => author.name).filter(Boolean).join(', ') || europe?.authorString || '',
    source: summary.fulljournalname || europe?.journalTitle || summary.source || '',
    year: (String(summary.pubdate || europe?.pubYear || '').match(/\b\d{4}\b/) || [''])[0],
    volume: summary.volume || europe?.journalVolume || '',
    issue: summary.issue || europe?.issue || '',
    pages: summary.pages || europe?.pageInfo || '',
    url: pubmedUrl(id),
    fulltextUrl: pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : '',
    medicalXml: Boolean(pmcid && pmcid === pmcidOf(europe?.pmcid) && europe?.isOpenAccess === 'Y' && europe?.inEPMC === 'Y'),
  });
}

async function searchMedical(q, page, yearFrom, yearTo) {
  if (!sourceRegistry.isSourceEnabled('pubmed')) throw error(503, 'SOURCE_DISABLED', 'PubMed 检索已在设置中停用。');
  const id = pmidOf(q);
  const doi = doiOf(q);
  const start = (page - 1) * pageSize;
  const params = { term: id ? `${id}[uid]` : doi ? `${doi}[aid]` : q, retstart: String(start), retmax: String(pageSize), sort: 'relevance' };
  if (yearFrom || yearTo) {
    Object.assign(params, { datetype: 'pdat', mindate: yearFrom || '1000', maxdate: yearTo || '9999' });
  }
  const index = (await ncbi('esearch.fcgi', params))?.esearchresult;
  if (!Array.isArray(index?.idlist)) throw error(502, 'LITERATURE_PAYLOAD', 'PubMed 返回的数据无法识别。');
  const ids = index.idlist.map(pmidOf).filter(Boolean);
  const total = Number(index.count) || 0;
  if (!ids.length) return { records: [], total, hasMore: false, sources: [{ name: 'PubMed' }] };
  const [summary, enrichment, abstracts] = await Promise.all([
    ncbi('esummary.fcgi', { id: ids.join(',') }),
    europeSearch(`SRC:MED AND (${ids.map(value => `EXT_ID:${value}`).join(' OR ')})`, ids.length)
      .then(items => ({ items }), failure => ({ items: [], failure })),
    ncbiAbstracts(ids).catch(()=>new Map()),
  ]);
  if (!summary?.result) throw error(502, 'LITERATURE_PAYLOAD', 'PubMed 未返回题录详情。');
  const europeById = new Map(enrichment.items.map(item => [pmidOf(item.pmid || item.id), item]));
  const records = ids.map(value => medicalRecord(value, summary.result[value] || {}, europeById.get(value), abstracts.get(value)))
    .filter(item => item && matchesPublicationYear(item, yearFrom, yearTo));
  return {
    records, total, hasMore: page < 50 && start + ids.length < total,
    sources: [{ name: 'PubMed' }, { name: 'Europe PMC', error: enrichment.failure?.message }],
  };
}

async function readMedicalXml(url) {
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  } catch {
    throw error(502, 'MEDICAL_ORIGINAL_CONNECTION', '暂时无法连接开放原文服务。');
  }
  if (response.status === 404 || response.status === 403) {
    throw error(404, 'MEDICAL_ORIGINAL_UNAVAILABLE', '此来源未提供可收录的开放 XML。');
  }
  if (!response.ok || !/\/(?:[a-z.+-]*\+)?xml\b/i.test(response.headers.get('content-type') || '')) {
    throw error(502, 'MEDICAL_ORIGINAL_FORMAT', '开放原文服务没有返回可读取的 XML 原文。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 10 * 1024 * 1024) throw error(413, 'MEDICAL_ORIGINAL_SIZE', 'XML 原文过大，请通过来源页查看。');
    chunks.push(chunk);
  }
  const original = Buffer.concat(chunks);
  if (!/<article[\s>]/i.test(original.toString('utf8', 0, 8192)) || !/<body[\s>]/i.test(original.toString('utf8'))) {
    throw error(404, 'MEDICAL_ORIGINAL_UNAVAILABLE', '此来源未返回文章正文。');
  }
  return original;
}

async function openMedicalOriginal(id) {
  const pmcid = pmcidOf(id);
  if (!pmcid) throw error(400, 'MEDICAL_ORIGINAL_ID', '请输入有效的 PMCID。');
  await waitForNcbiSlot();
  try {
    const original = await readMedicalXml(ncbiUrl('efetch.fcgi',{db:'pmc',id:pmcid.slice(3),retmode:'xml'}));
    const front = original.toString('utf8').split(/<body[\s>]/i,1)[0];
    const license = front.match(/<license\b[\s\S]*?<\/license>/gi)?.join(' ') || '';
    if (/(?:creativecommons\.org\/(?:licenses|publicdomain)\/|license-type=["']open-access["'])/i.test(license)) return original;
  } catch (failure) {
    if (failure.status === 413) throw failure;
  }
  try {
    return await readMedicalXml(new URL(`${pmcid}/fullTextXML`, europeBase));
  } catch (failure) {
    if (failure.status === 404) throw error(404,'MEDICAL_ORIGINAL_UNAVAILABLE','暂未找到可收录的开放 XML，请打开 PMC 原文页面查看。');
    throw failure;
  }
}

async function search(params) {
  const q = (params.get('q') || '').trim();
  const source = params.get('source');
  const page = Number(params.get('page') || 1);
  if (!q || q.length > 250 || !Number.isInteger(page) || page < 1 || (source !== 'books' && page > 50)) {
    throw error(400, 'LITERATURE_QUERY', '请输入有效的检索词或页码。');
  }
  if (source === 'books') return searchBooks(q, page);
  if (source === 'openlibrary') return searchOpenLibrary(q, page);
  if (source === 'doaj') return searchDoaj(q, page);
  if (source === 'medical' || source === 'papers') {
    const yearFrom = params.get('yearFrom') || '';
    const yearTo = params.get('yearTo') || '';
    if ([yearFrom, yearTo].some(year => year && !/^[1-9]\d{3}$/.test(year)) || (yearFrom && yearTo && yearFrom > yearTo)) {
      throw error(400, 'LITERATURE_YEAR', '请输入有效的起止年份。');
    }
    return source === 'medical' ? searchMedical(q, page, yearFrom, yearTo) : searchPapers(q, page, yearFrom, yearTo, params.get('includeBooks')==='1');
  }
  throw error(400, 'LITERATURE_SOURCE', '请选择图书或论文检索。');
}

module.exports = { search, openMedicalOriginal, doiOf, writingPdf, probeEuropePmc, searchDoaj };
