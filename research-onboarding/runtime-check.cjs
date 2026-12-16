'use strict';
const fs = require('node:fs');
const path = require('node:path');
async function check() {
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('需要 Node.js 24 或更高版本');
  require('node:sqlite');
  await import('./pi-harness/run.mjs');
  const sample = fs.readFileSync(path.join(__dirname, '../论文写作工作台-HTML版/reading-sample.pdf'));
  const parsed = await require('./source-review-v2.cjs').pdfText(sample);
  if (!parsed.pages || !parsed.text.trim()) throw Error('PDF 解析组件自检未通过');
}
check().then(() => console.log('OK'), error => {
  console.log(error.message);
  process.exitCode = 1;
});
