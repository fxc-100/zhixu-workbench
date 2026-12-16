'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');
const { launch } = require('puppeteer-core');
const executablePath = require('./test-browser.cjs');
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
  const heading1 = abstractStyles.find(style => attr(style, 'styleId') === 'Heading1');
  assert.equal(attr(word(heading1, 'rFonts')[0], 'ascii'), profile === 'hnu' ? 'Times New Roman' : 'Calibri');
  const [margin] = word(sections[2], 'pgMar');
  assert.equal(attr(margin, 'top'), customTop || (profile === 'hnu' ? '1701' : '1440'));
  return parsed;
}

async function verifyRegressions(origin) {
  const png = (await fs.readFile(path.join(__dirname, '../test/export-fixture.png'))).toString('base64');
  const browser = await launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluateOnNewDocument(() => {
      const manuscript = {
        id: 'word-regression',
        title: '边界回归测试',
        layout: 'generic',
        records: [],
        style: 'GB/T 7714',
        wordProfile: { name: '自定义高校.json', overrides: { margins: { top: 1560 } } },
        html: '<h2>引言</h2><p>用于验证定稿预检与自定义排版兼容。</p>',
      };
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true, profile: {}, current: manuscript.id, projects: [manuscript], library: [], trash: [],
      }));
    });
    await page.goto(origin, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.workbenchActiveProject?.() && window.ZHIXU_IMPORT));

    // P0-1: generic + custom JSON wordProfile (no registered template) must not crash pre-submission
    await page.click('.document-menu summary');
    await page.click('#menu-pre-submission');
    await page.waitForFunction(() => document.querySelector('#pre-submission-status')?.textContent === '已检查 5 项。');
    const preflightLayout = await page.$eval('[data-preflight-group="layout"]', node => node.textContent);
    assert.match(preflightLayout, /自定义高校\.json/);
    assert.doesNotMatch(preflightLayout, /预检未完成/);
    await page.keyboard.press('Escape');

    // P1-4: partial JSON override on hnu must keep hnu preview CSS variables in editor
    await page.click('.document-menu summary');
    await page.click('#menu-rename');
    await page.select('#layout-edit', 'hnu');
    await page.click('#confirm-name');
    await page.waitForFunction(() => !document.querySelector('#dialog').open);
    const editorVars = await page.evaluate(() => {
      const editor = document.getElementById('editor');
      return {
        bodyFont: editor.style.getPropertyValue('--tpl-body-font'),
        h1Size: editor.style.getPropertyValue('--tpl-h1-size'),
      };
    });
    assert.match(editorVars.bodyFont, /SimSun/);
    assert.equal(editorVars.h1Size, '18.0pt');

    // P0-2: importer.js extracting w:after="0"/w:before="0" stays valid in-memory; mergeProfile ignores undefined but rejects null
    const importerCheck = await page.evaluate(async () => {
      const zipFiles = {
        'word/document.xml': new TextEncoder().encode('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 引言</w:t></w:r></w:p><w:sectPr><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>'),
        'word/styles.xml': new TextEncoder().encode('<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:line="300" w:after="0" w:before="0"/></w:pPr><w:rPr><w:rFonts w:eastAsia="SimSun" w:ascii="Times New Roman"/><w:sz w:val="24"/></w:rPr></w:style></w:styles>'),
      };
      const tplBlob = await window.workbenchZip(zipFiles);
      const parsed = await window.ZHIXU_IMPORT.parseDocxTemplate(new File([tplBlob], 'zero-spacing.docx'));
      const merged = window.workbenchWordProfile('generic', parsed.layoutProfile);
      window.workbenchWordProfile('generic', { body: { eastAsia: 'SimSun', after: undefined } });
      let nullRejected = false;
      try { window.workbenchWordProfile('generic', { body: { size: null } }); } catch { nullRejected = true; }
      return { after: parsed.layoutProfile.body.after, before: parsed.layoutProfile.body.before, mergedAfter: merged.body.after, nullRejected };
    });
    assert.deepEqual(importerCheck, { after: 0, before: 0, mergedAfter: 0, nullRejected: true });

    // P1-1, P1-2, P1-3, P2-1: uncited footnote removal, rich-text inline math, caption colon stripping, numeric heading preservation
    const edgeBytes = await page.evaluate(async pngBase64 => {
      const blocks = [
        { type: 'H2', html: '<h2>12 月分析</h2>' },
        { type: 'P', html: '<p>含 <strong>加粗</strong> 与行内公式 $a+b=c$，代码 <code>$literal$</code>，有效脚注<sup data-word-noteref="used">1</sup>。</p>' },
        { type: 'P', html: '<p>表1：样本汇总表</p>' },
        { type: 'TABLE', html: '<table><tr><th>组别</th><th>值</th></tr><tr><td>甲</td><td>1</td></tr></table>' },
        { type: 'TABLE', html: '<table><caption>表2：内嵌标题</caption><tr><th>项</th></tr><tr><td>一</td></tr></table>' },
        { type: 'P', html: `<p><img src="data:image/png;base64,${pngBase64}" alt="图" /></p>` },
        { type: 'P', html: '<p>图1.2：实验曲线图</p>' },
        { type: 'H2', html: '<h2>2 研究结论</h2>' },
        { type: 'P', html: '<p>收尾段落。</p>' },
        { type: 'DIV', html: '<div data-word-footnote="used"><p>被引用脚注内容。</p></div>' },
        { type: 'DIV', html: '<div data-word-footnote="unused"><p>未引用孤立脚注内容。</p></div>' },
      ];
      const blob = await window.makeWordDocument('边界回归测试', blocks, [], false, { profile: 'hnu' });
      return [...new Uint8Array(await blob.arrayBuffer())];
    }, png);

    const edgeParts = wordParts(edgeBytes);
    const edgeDoc = new JSDOM(wordXml(edgeParts), { contentType: 'application/xml' }).window.document;
    const edgeFn = new JSDOM(wordXml(edgeParts, 'word/footnotes.xml'), { contentType: 'application/xml' }).window.document;
    const docText = text(edgeDoc);
    assert.doesNotMatch(docText, /未引用孤立脚注内容/);
    assert.doesNotMatch(text(edgeFn), /未引用孤立脚注内容/);
    assert.match(text(edgeFn), /被引用脚注内容/);
    assert.equal(elements(edgeDoc, 'm', 'oMath').length, 1);
    assert.doesNotMatch(docText, /\$a\+b=c\$/);
    assert.match(docText, /\$literal\$/);
    const captions = word(edgeDoc, 'p')
      .filter(p => word(p, 'pStyle').some(s => attr(s, 'val') === 'ThesisCaption'))
      .map(text);
    assert.deepEqual(captions, ['表 1　样本汇总表', '表 2　内嵌标题', '图 1　实验曲线图']);
    const headings = word(edgeDoc, 'p')
      .filter(p => word(p, 'pStyle').some(s => attr(s, 'val') === 'Heading1'))
      .map(text);
    assert.deepEqual(headings, ['12 月分析', '研究结论']);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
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
  await verifyRegressions(origin);
  console.log('PASS 回归验证：定稿预检自定义 JSON、模板 w:after="0" 导入、未引用脚注清理、富文本行内公式、题注编号与数字标题保留');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
