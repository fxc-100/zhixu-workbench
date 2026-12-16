'use strict';

const { unzipSync, strFromU8 } = require('../论文写作工作台-HTML版/vendor/fflate/index.js');
const { JSDOM } = require('jsdom');

function wordParts(bytes) {
  return new Map(Object.entries(unzipSync(new Uint8Array(bytes))));
}

function wordXml(parts, filename = 'word/document.xml') {
  const bytes = parts.get(filename);
  if (!bytes) throw new Error(`Missing DOCX part: ${filename}`);
  return strFromU8(bytes);
}

function manuscriptText(bytes) {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const { window } = new JSDOM(wordXml(wordParts(bytes)), { contentType: 'application/xml' });
  const [body] = window.document.getElementsByTagNameNS(ns, 'body');
  const paragraphs = [...body.children].filter(node => node.localName === 'p');
  const text = paragraphs.map(node => [...node.getElementsByTagNameNS(ns, 't')].map(run => run.textContent).join('')).join('\n');
  window.close();
  return text;
}

module.exports = { wordParts, wordXml, manuscriptText };
