/* 验证代码结构拆分后的全局接口等价性：window.ZhixuUtils / window.ZhixuStore */
const { launch } = require('puppeteer-core');
const assert = require('node:assert/strict');
const BASE = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

(async () => {
  let browser;
  try {
    browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE, { waitUntil: 'networkidle0' });

    const result = await page.evaluate(() => {
      const U = window.ZhixuUtils || {}, S = window.ZhixuStore || {};
      return {
        utilsKeys: Object.keys(U),
        storeKeys: Object.keys(S),
        escape: U.escape?.('<a href="x">"&\''),
        normalize: U.normalizeTitle?.('  Hello, World！  '),
        dup: U.isDuplicate?.([{ doi: '10.1/A' }], { doi: '10.1/a' }),
        fileSize: U.fileSize?.(1048576),
        verifyLabel: U.verifyLabel?.('viewed'),
        fileStore: { put: typeof S.FileStore?.put, get: typeof S.FileStore?.get, del: typeof S.FileStore?.del },
      };
    });

    for (const k of ['uid', 'normalizeTitle', 'isDuplicate', 'formatTime', 'escape', 'verifyLabel', 'fileSize']) {
      assert.ok(result.utilsKeys.includes(k), `ZhixuUtils 缺少 ${k}`);
    }
    assert.equal(result.escape, '&lt;a href=&quot;x&quot;&gt;&quot;&amp;&#39;');
    assert.equal(result.normalize, 'helloworld');
    assert.equal(result.dup, true, 'DOI 大小写去重');
    assert.equal(result.fileSize, '1.0 MB');
    assert.equal(result.verifyLabel, '已查看原文');
    assert.deepEqual(result.fileStore, { put: 'function', get: 'function', del: 'function' });
    assert.equal(errors.length, 0, errors.join('; '));
    console.log('PASS utils/store 全局接口存在且行为正确，页面无异常');
  } catch (e) {
    console.error('FAIL', e.stack);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
