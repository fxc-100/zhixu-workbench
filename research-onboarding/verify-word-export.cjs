'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');
const { captureWordExport } = require('../test/capture-word-export.cjs');
const { wordParts, wordXml } = require('./word-test-parts.cjs');

const namespaces = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
};
const elements = (node, key, name) => [...node.getElementsByTagNameNS(namespaces[key], name)];
const word = (node, name) => elements(node, 'w', name);
const attr = (node, name) => node.getAttributeNS(namespaces.w, name);
const text = node => word(node, 't').map(run => run.textContent).join('');

function validate(bytes, profile, customTop) {
  const parts = wordParts(bytes);
  const parsed = new Map();
  for (const name of parts.keys()) {
    if (!/\.(?:xml|rels)$/.test(name)) continue;
    const dom = new JSDOM(wordXml(parts, name), { contentType: 'application/xml' });
    assert.equal(dom.window.document.querySelector('parsererror'), null, name);
    parsed.set(name, dom.window.document);
  }
  const doc = parsed.get('word/document.xml');
  assert(doc, 'document.xml');
  assert.equal(word(doc, 'tbl').length, 1);
  assert.equal(word(doc, 'drawing').length, 1);
  assert([...parts].some(([name, data]) => name.startsWith('word/media/') && data.length > 100));
  const numbering = parsed.get('word/numbering.xml');
  assert(word(doc, 'numPr').length >= 6);
  assert(word(numbering, 'start').some(value => attr(value, 'val') === '3'));
  assert(word(numbering, 'lvlText').some(value => attr(value, 'val') === '%1.%2.%3'));
  assert(word(numbering, 'numFmt').some(value => attr(value, 'val') === 'bullet'));
  const sections = word(doc, 'sectPr');
  assert.equal(sections.length, 3);
  assert.equal(word(sections[0], 'footerReference').length, 0);
  assert.deepEqual(sections.slice(1).map(section => {
    const [pageNumber] = word(section, 'pgNumType');
    return [attr(pageNumber, 'fmt'), attr(pageNumber, 'start')];
  }), [['upperRoman', '1'], ['decimal', '1']]);
  assert.equal(word(sections[2], 'headerReference').length, 1);
  assert.equal(word(sections[2], 'footerReference').length, 1);
  assert(word(doc, 'instrText').some(value => /^TOC\s/.test(value.textContent.trim())));
  assert(word(doc, 'fldSimple').some(value => /SEQ Table/.test(attr(value, 'instr'))));
  assert(word(doc, 'fldSimple').some(value => /SEQ Figure/.test(attr(value, 'instr'))));
  assert.equal(elements(doc, 'm', 'oMath').length, 2);
  assert.equal(elements(doc, 'm', 'f').length, 1);
  assert.equal(word(doc, 'footnoteReference').length, 1);
  assert.match(text(parsed.get('word/footnotes.xml')), /这是实际脚注内容/);
  assert.match(text(doc), /中文甲组/);
  assert.match(text(doc), /This abstract mixes English with 中文/);
  assert.match(text(doc), /第三级有序项目/);
  assert.doesNotMatch(text(doc), /\uFFFD|\$\$|\[\^scope\]/);
  const paragraphs = word(doc, 'p').filter(paragraph => paragraph.parentElement.localName === 'body');
  const referencesAt = paragraphs.findIndex(paragraph => text(paragraph) === '参考文献');
  const notesAt = paragraphs.findIndex(paragraph => text(paragraph) === '文末核查说明');
  const pendingAt = paragraphs.findIndex(paragraph => text(paragraph) === '待核验文献');
  assert(referencesAt >= 0 && notesAt > referencesAt && pendingAt > notesAt);
  const references = paragraphs.slice(referencesAt + 1, notesAt).map(text);
  assert.equal(references.length, 2);
  assert.match(references[0], /^\[1\].*中文样稿来源/);
  assert.match(references[1], /^\[2\].*English fixture source/);
  assert.match(paragraphs.slice(notesAt + 1, pendingAt).map(text).join(''), /样稿的测试范围/);
  assert.equal(references[1].endsWith('.'), profile === 'generic');
  const [defaults] = word(parsed.get('word/styles.xml'), 'docDefaults');
  const [font] = word(defaults, 'rFonts');
  assert.equal(attr(font, 'eastAsia'), 'SimSun');
  assert.equal(attr(font, 'ascii'), profile === 'hnu' ? 'Times New Roman' : 'Calibri');
  const abstractStyles = word(parsed.get('word/styles.xml'), 'style');
  const english = abstractStyles.find(style => attr(style, 'styleId') === 'EnglishAbstract');
  assert.equal(attr(word(english, 'rFonts')[0], 'ascii'), 'Times New Roman');
  const [margin] = word(sections[2], 'pgMar');
  assert.equal(attr(margin, 'top'), customTop || (profile === 'hnu' ? '1701' : '1440'));
  return parsed;
}

async function main() {
  const origin = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766/';
  const output = process.env.WORD_EXPORT_EVIDENCE_DIR;
  if (output) await fs.mkdir(output, { recursive: true });
  for (const profile of ['hnu', 'generic']) {
    const bytes = await captureWordExport(origin, profile, {
      includeChecks: true,
      screenshot: output && path.join(output, `word-export-${profile}-workbench.png`),
    });
    validate(bytes, profile);
    if (output) await fs.writeFile(path.join(output, `word-export-${profile}.docx`), bytes);
    console.log(`PASS ${profile} ZIP/XML、表格、图片、嵌套编号、节与页码、目录、题注、脚注、公式、中文、引用与核查说明 (${bytes.length} 字节)`);
  }
  const localApp = pathToFileURL(path.resolve(__dirname, '../论文写作工作台-HTML版/index.html')).href;
  const custom = await captureWordExport(localApp, 'hnu', {
    includeChecks: true,
    customProfile: { margins: { top: 1560 }, thesis: { header: '测试学校学位论文' } },
    profileScreenshot: output && path.join(output, 'word-profile-validation.png'),
  });
  const customParts = validate(custom, 'hnu', '1560');
  assert([...customParts].some(([name, document]) => /^word\/header/.test(name) && text(document).includes('测试学校学位论文')));
  console.log('PASS 直接打开本地 HTML，非法 JSON 字段有提示，自定义配置持久化并应用到页眉和页边距');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
