'use strict';

const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { launch } = require('puppeteer-core');

const originalFetch = global.fetch;
const zoteroKeys = { 'reader-a': 111, 'reader-b': 222, 'no-library': 333 };
const deepLKeys = ['free-reader:fx', 'pro-reader'];
const response = (body, status = 200, headers) => Response.json(body, { status, headers });

// In the child process, replace only the upstream APIs. Requests from Chrome
// still traverse the actual workbench server, including origin and route checks.
if (require.main !== module) {
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'api.zotero.org') {
      const id = zoteroKeys[options.headers['Zotero-API-Key']];
      if (!id) return response({}, 403);
      if (url.pathname === '/keys/current') return response({
        userID: id, username: 'Reader ' + id, access: { user: { library: id !== 333 } },
      });
      assert.equal(url.pathname, '/users/' + id + '/items/top');
      const next = url.searchParams.get('start') === '30';
      const term = url.searchParams.get('q');
      return response([{
        key: next ? 'SECOND08' : 'SAMEKEY1',
        data: { title: term ? term + ' ' + id : 'Article ' + id + (next ? ' page 2' : ''), itemType: 'journalArticle', date: '2024' },
      }], 200, { 'Total-Results': term ? '1' : '31' });
    }
    if (['api-free.deepl.com', 'api.deepl.com'].includes(url.hostname)) {
      const key = options.headers.Authorization.slice('DeepL-Auth-Key '.length);
      if (!deepLKeys.includes(key)) return response({}, 403);
      assert.equal(url.hostname, key.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com');
      if (url.pathname === '/v2/usage') return response({ character_count: 7, character_limit: 100 });
      assert.equal(url.pathname, '/v2/translate');
      const body = JSON.parse(options.body);
      if (body.text[0] === 'quota') return response({}, 456);
      return response({ translations: [{ text: body.text[0] + ' → ' + body.target_lang, detected_source_language: 'EN' }] });
    }
    return originalFetch(input, options);
  };
} else {
  async function freePort() {
    const socket = net.createServer();
    await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
    const { port } = socket.address();
    await new Promise(resolve => socket.close(resolve));
    return port;
  }

  async function verify(entry) {
    const port = await freePort();
    const base = 'http://zhixu.test:' + port;
    const server = spawn(process.execPath, ['--require', __filename, entry], {
      env: {
        ...process.env, PORT: String(port), HOST: '127.0.0.1',
        WORKBENCH_DISABLE_LOCAL_INTEGRATIONS: '1',
        DEEPL_API_KEY: 'server-default-must-stay-local:fx',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let browser;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.once('exit', code => reject(Error('Server exited with ' + code)));
        server.stdout.once('data', resolve);
      });
      const loopback = 'http://127.0.0.1:' + port;
      const post = (route, body, headers = {}) => fetch(loopback + '/api/integrations/' + route, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
      });
      assert.equal((await fetch(loopback + '/api/integrations/zotero')).status, 403);
      assert.equal((await fetch(loopback + '/api/integrations/translate/status')).status, 403);
      assert.equal((await post('translate', { text: 'hello' })).status, 403);
      assert.equal((await post('cloud/deepl/check', { key: 'free-reader:fx' }, { Origin: 'https://another.site' })).status, 403);
      assert.equal((await post('cloud/deepl/translate', { text: 'hello' })).status, 400);
      const permission = await post('cloud/zotero/check', { key: 'no-library' });
      assert.equal((await permission.json()).error.code, 'ZOTERO_LIBRARY_PERMISSION');

      browser = await launch({
        executablePath: require('./test-browser.cjs'),
        headless: true,
        args: ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP zhixu.test 127.0.0.1',
          '--unsafely-treat-insecure-origin-as-secure=' + base],
      });
      const errors = [];
      async function openWorkspace() {
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(base);
        await page.evaluate(() => localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
          completed: true, profile: { role: '研究生' }, current: 'p',
          projects: [{ id: 'p', title: '测试', html: '<p>正文</p>', records: [] }],
          library: [], categories: [{ id: 'uncategorized', name: '未分类' }], trash: [],
        })));
        await page.reload();
        return page;
      }
      const [a, b] = await Promise.all([openWorkspace(), openWorkspace()]);
      async function openZotero(page) {
        await page.$eval('#library-zotero', el => el.click());
        assert.equal(await page.$('#zotero-source'), null);
      }
      async function connect(page, provider, key) {
        await page.$eval('#integration-' + provider + '-key', el => { el.value = ''; });
        await page.type('#integration-' + provider + '-key', key);
        await page.click('#integration-' + provider + '-form [type=submit]');
      }
      async function waitText(page, selector, expected) {
        await page.waitForFunction((id, text) => document.querySelector(id)?.textContent.includes(text), {}, selector, expected);
      }
      await openZotero(a);
      await connect(a, 'zotero', 'reader-a');
      await waitText(a, '#zotero-results', 'Article 111');
      await a.click('[data-zotero-index="0"]');
      await a.click('#zotero-more');
      await waitText(a, '#zotero-results', 'page 2');
      assert.equal(await a.$eval('[data-zotero-index="0"]', el => el.checked), true);
      await a.click('#zotero-import');
      await waitText(a, '#zotero-status', '已加入 1');
      await a.click('[data-zotero-index="0"]');
      await a.click('#zotero-import');
      await waitText(a, '#zotero-status', '跳过 1');
      await a.type('#zotero-query', 'method');
      await a.click('#zotero-search-btn');
      await waitText(a, '#zotero-results', 'method 111');
      assert.equal(await a.$eval('#zotero-more', el => el.hidden), true);
      await openZotero(b);
      await waitText(b, '#zotero-status', '请连接');
      await connect(b, 'zotero', 'reader-b');
      await waitText(b, '#zotero-results', 'Article 222');
      assert.doesNotMatch(await b.$eval('#zotero-results', el => el.textContent), /111/);
      await b.click('#integration-zotero-disconnect');
      assert.equal(await b.$eval('#zotero-results', el => el.textContent), '');
      await a.reload();
      await openZotero(a);
      await waitText(a, '#zotero-results', 'Article 111');

      for (const [page, key, plan] of [[a, 'free-reader:fx', 'Free'], [b, 'pro-reader', 'Pro']]) {
        await page.keyboard.press('Escape');
        await page.$eval('#documents-add-material', el => el.click());
        await page.type('#personal-record-form [name=title]', '翻译测试原文');
        await (await page.$('#personal-files')).uploadFile(path.join(__dirname, '../论文写作工作台-HTML版/reading-sample.pdf'));
        await page.$eval('#personal-record-form', el => el.requestSubmit());
        await page.waitForFunction(() => !document.querySelector('#dialog').open);
        await page.$eval('#nav-library', el => el.click());
        await page.$eval('#library-all-tab', el => el.click());
        await page.waitForFunction(() => [...document.querySelectorAll('#record-list .record')].some(card =>
          card.querySelector('h3')?.textContent === '翻译测试原文' && card.querySelector('[data-lib-read]')));
        await page.$$eval('#record-list .record', cards => cards.find(card =>
          card.querySelector('h3')?.textContent === '翻译测试原文').querySelector('[data-lib-read]').click());
        await page.waitForFunction(() => !document.querySelector('#reading-mode').hidden
          && document.querySelector('#reading-frame').src.startsWith('blob:'));
        await page.click('.reading-translation summary');
        assert.equal(await page.$eval('#translation-submit', el => el.disabled), true);
        await page.click('#translation-configure');
        await connect(page, 'deepl', 'invalid-key');
        await waitText(page, '#settings-translation-status', '拒绝');
        await connect(page, 'deepl', key);
        await waitText(page, '#settings-translation-status', 'API ' + plan + ' 已连接');
        await page.keyboard.press('Escape');
        await page.$eval('#translation-input', el => { el.value = 'Hello'; });
        await page.select('#translation-target', 'EN-GB');
        await page.$eval('#translation-submit', el => el.click());
        await page.waitForFunction(() => document.querySelector('#translation-output').value === 'Hello → EN-GB');
        await page.$eval('#translation-input', el => { el.value = 'quota'; });
        await page.waitForFunction(() => !document.querySelector('#translation-submit').disabled);
        await page.$eval('#translation-submit', el => el.click());
        await waitText(page, '#translation-status', '额度已用尽');
        await page.$eval('#translation-configure', el => el.click());
        await page.click('#integration-deepl-disconnect');
        assert.equal(await page.$eval('#translation-submit', el => el.disabled), true);
        assert.equal(await page.evaluate(() => sessionStorage.getItem('zhixu.integration.deepl')), null);
      }
      assert.deepEqual(errors, []);
      console.log('PASS 在线 Zotero 账号隔离、分页、检索、去重、断开与 DeepL Free/Pro 验证、翻译、无效密钥、额度耗尽。');
    } finally {
      if (browser) await browser.close();
      server.kill();
    }
  }

  verify(path.join(__dirname, 'server.cjs')).catch(error => { console.error(error); process.exitCode = 1; });
}
