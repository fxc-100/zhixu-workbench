'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('node:module').createRequire(require.resolve('../research-onboarding/package.json'))('puppeteer-core');
const executablePath = require('../research-onboarding/test-browser.cjs');


async function setCustomWordProfile(page, overrides, screenshot) {
  await page.click('.document-menu summary');
  await page.click('#menu-rename');
  const setFile = value => page.$eval('#layout-profile-file', (input, data) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([JSON.stringify(data)], '测试学校.json', { type: 'application/json' }));
    input.files = transfer.files;
  }, value);
  await setFile({ body: { notAField: 12 } });
  await page.click('#confirm-name');
  await page.waitForFunction(() => document.querySelector('#layout-profile-status')?.textContent.includes('body.notAField'));
  if (screenshot) await page.screenshot({ path: screenshot });
  await setFile(overrides);
  await page.click('#confirm-name');
  await page.waitForFunction(() => !document.querySelector('#dialog').open);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')).projects[0].wordProfile);
  assert.deepEqual(stored?.overrides, overrides);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.workbenchActiveProject?.()?.wordProfile));
}

async function captureWordExport(url, profile, options = {}) {
  const markdown = await fs.readFile(path.join(__dirname, 'export-fixture.md'), 'utf8');
  const image = await fs.readFile(path.join(__dirname, 'export-fixture.png'));
  const [cover, ...body] = markdown.split('\n');
  const title = cover.replace(/^# /, '');
  const source = body.join('\n').split('\n## 参考文献')[0]
    .replace('./export-fixture.png', `data:image/png;base64,${image.toString('base64')}`);
  const browser = await launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.setViewport({ width: 1440, height: 900 });
    await page.evaluateOnNewDocument((title, profile, includeChecks) => {
      const records = [
        { id: 'fixture-zh', title: '中文样稿来源', author: '样稿作者甲', year: '2024', type: 'J' },
        { id: 'fixture-en', title: 'English fixture source', author: 'Fixture Author B', year: '2025', type: 'J' },
      ];
      const manuscript = {
        id: 'word-export-fixture', title, layout: profile, records, style: 'GB/T 7714',
        writingFollowups: includeChecks ? [{ label: '事实核对', section: '研究方法', detail: '样稿的测试范围' }] : [],
        html: '<p><span data-cite="fixture-zh">[9]</span> <span data-cite="fixture-en">[11]</span></p>',
      };
      if (!localStorage.getItem('zhixu-workspace-v1')) localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true, profile: {}, current: manuscript.id, projects: [manuscript], library: [], trash: [],
      }));
      const createObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        if (blob.type.includes('wordprocessingml.document')) window.capturedWord = blob;
        return createObjectURL(blob);
      };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (!this.download.endsWith('.docx')) return click.call(this);
        window.capturedName = this.download;
      };
    }, title, profile, Boolean(options.includeChecks));
    page.on('pageerror', error => console.error(error.message));
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.workbenchActiveProject?.()));
    if (options.customProfile) await setCustomWordProfile(page, options.customProfile, options.profileScreenshot);
    await page.waitForSelector('#editor-mode-source', { visible: true });
    await page.click('#editor-mode-source');
    await page.$eval('#markdown-dialog .CodeMirror', (editor, value) => editor.CodeMirror.setValue(value), source);
    await page.click('#markdown-apply');
    await page.waitForFunction(() => !document.querySelector('#markdown-dialog').open);
    assert.equal(await page.$$eval('#editor table, #editor img', nodes => nodes.length), 2);
    assert.equal(await page.$$eval('#editor [data-cite]', nodes => nodes.length), 2);
    await page.click('#bar-export');
    const confirmation = '#export-gap-confirm';
    await page.waitForFunction(selector => window.capturedName || document.querySelector(selector), {}, confirmation);
    if (await page.$(confirmation)) await page.click(confirmation);
    await page.waitForFunction(() => Boolean(window.capturedName));
    if (options.screenshot) await page.screenshot({ path: options.screenshot });
    return Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await window.capturedWord.arrayBuffer()))));
  } finally {
    await browser.close();
  }
}

module.exports = { captureWordExport };

if (require.main === module) {
  const [url, profile, output, screenshot] = process.argv.slice(2);
  captureWordExport(url, profile, { screenshot })
    .then(buffer => fs.writeFile(output, buffer))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
