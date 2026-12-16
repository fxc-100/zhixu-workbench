'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { gzipSync } = require('node:zlib');

const feed = 'https://memo.doabooks.org/file/oapen/DOAB_KBART.tsv';
const output = path.join(__dirname, 'catalog-data', 'doab.json.gz');

async function build(file, partial) {
  const lines = createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  let headers;
  const rows = new Map();
  const parents = new Map();
  for await (const line of lines) {
    const columns = line.split('\t');
    if (!headers) {
      headers = new Map(columns.map((name, index) => [name.replace(/^\uFEFF/, ''), index]));
      if (!['title_id', 'publication_title', 'title_url', 'publication_type'].every(name => headers.has(name))) {
        throw new Error('无法识别 DOAB KBART 表头。');
      }
      continue;
    }
    if (columns.length !== headers.size) continue;
    const field = name => (columns[headers.get(name)] || '').trim();
    const id = field('title_id');
    const title = field('publication_title');
    const url = field('title_url');
    if (!id || !title || !/^https?:\/\//i.test(url)) continue;
    const parent = field('parent_publication_title_id');
    const kind = /chapter/i.test(field('publication_type')) ? 'chapter' : 'book';
    const isbn = [...new Set([field('print_identifier'), field('online_identifier'), field('other_ISBNs')]
      .join(',').split(/[,;|]/).map(value => value.replace(/[^0-9Xx]/g, '').toUpperCase())
      .filter(value => /^(?:\d{9}[0-9X]|\d{13})$/.test(value)))].join(',');
    const year = /^\d{4}/.exec(field('date_monograph_published_print') || field('date_monograph_published_online'))?.[0];
    const license = field('notes').match(/https?:\/\/creativecommons\.org\/[^\s,;]+/i)?.[0];
    const fields = { author: field('first_author'), editor: field('first_editor'), year, source: field('publisher_name'),
      isbn, doi: field('doi_identifier'), edition: field('monograph_edition'), volume: field('monograph_volume'), license };
    rows.set(id, { id, title, url, kind, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) });
    if (kind === 'chapter' && parent) parents.set(id, parent);
  }
  if (rows.size < 1000) throw new Error('输入记录过少，请确认已下载完整的 DOAB 书目快照。');
  for (const [id, parent] of parents) {
    const book = rows.get(parent);
    if (book) rows.get(id).containerTitle = book.title;
  }
  const data = { source: feed, license: 'CC0-1.0', importedAt: new Date().toISOString(), partial, rows: [...rows.values()] };
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const temporary = output + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temporary, gzipSync(JSON.stringify(data), { level: 9 }));
    fs.renameSync(temporary, output);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  const chapters = data.rows.filter(row => row.kind === 'chapter').length;
  console.log(`DOAB ${partial?'部分':'完整'}快照 ${rows.size} 条，含图书 ${rows.size - chapters} 条、章节 ${chapters} 条。`);
}

if (!process.argv[2]) {
  console.error(`用法：node research-onboarding/build-doab-catalog.cjs <DOAB_KBART.tsv> [--partial]\n官方文件：${feed}`);
  process.exitCode = 1;
} else {
  build(process.argv[2], process.argv[3] === '--partial').catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
