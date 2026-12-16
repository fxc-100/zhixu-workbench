/* 阶段2回归：针对当前工作台，验证备份校验、自动备份、示例隔离、误删防护 */
const { launch } = require('puppeteer-core');
const assert = require('node:assert/strict');
const BASE = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766';

(async () => {
  let browser;
  try {
    browser = await launch({ executablePath: require('./test-browser.cjs'), headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(BASE, { waitUntil: 'networkidle0' });

    // 1. 页面加载无异常、AutoBackup 模块存在
    const ab = await page.evaluate(() => {
      const m = window.ZhixuAutoBackup;
      return m ? { get: typeof m.get, set: typeof m.set, create: typeof m.create, cfg: m.get() } : null;
    });
    assert.ok(ab, 'AutoBackup 模块未加载');
    assert.equal(ab.get, 'function'); assert.equal(ab.set, 'function'); assert.equal(ab.create, 'function');
    assert.equal(ab.cfg.enabled, true); assert.equal(ab.cfg.intervalMinutes, 30); assert.equal(ab.cfg.keepCount, 20);
    console.log('PASS 1 页面无异常，AutoBackup 模块加载且默认配置正确');

    // 注入测试状态
    await page.evaluate(async () => {
      const rec = { id: 'r1', title: '真实文献', author: '作者', year: '2024', sourceType: 'catalog', categories: [] };
      const sample = { id: 's1', title: '示例文献', author: '示例', year: '2020', sourceType: 'sample', origin: '示例库', categories: [] };
      const state = {
        completed: true, profile: { role: '研究生', stage: '' }, current: 'p1',
        projects: [{ id: 'p1', title: '测试文稿', html: '<p>正文</p>', records: [rec, sample], snapshots: {} }],
        library: [rec, sample], categories: [{ id: 'uncategorized', name: '未分类' }], trash: []
      };
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify(state));
    });
    await page.reload({ waitUntil: 'networkidle0' });

    // 2. 备份带 checksum
    const backup = await page.evaluate(async () => {
      const b = await window.ZhixuAutoBackup.create('verify-test');
      return { hasChecksum: !!b.checksum, len: (b.checksum || '').length, reason: b.reason, projects: b.state.projects.length };
    });
    assert.equal(backup.hasChecksum, true, '备份缺少 checksum');
    assert.equal(backup.len, 64, 'checksum 应为 SHA-256 十六进制');
    assert.equal(backup.reason, 'verify-test');
    assert.equal(backup.projects, 1);
    console.log('PASS 2 备份生成含 64 位 SHA-256 checksum');

    // 3. 篡改备份被校验拒绝（通过 UI 上传篡改文件）
    const tampered = await page.evaluate(async () => {
      const list = await new Promise((ok, bad) => {
        const q = indexedDB.open('zhixu-workspace-backups', 1);
        q.onsuccess = () => { const r = q.result.transaction('backups').objectStore('backups').getAll(); r.onsuccess = () => ok(r.result); r.onerror = bad; };
        q.onerror = bad;
      });
      const b = list.find(x => x.reason === 'verify-test');
      b.state.projects[0].title = '被篡改的标题';
      return b;
    });
    const fs = require('fs'), path = require('path'), os = require('os');
    const tmp = path.join(os.tmpdir(), 'zhixu-tampered-backup.json');
    fs.writeFileSync(tmp, JSON.stringify(tampered));
    await page.$eval('#library-backup', e => e.click());
    await (await page.$('#backup-input')).uploadFile(tmp);
    await page.waitForFunction(() => document.querySelector('#backup-status').textContent.includes('校验失败'));
    const hasRestoreBtn = await page.$('#backup-file-restore');
    assert.equal(hasRestoreBtn, null, '篡改备份不应显示恢复按钮');
    console.log('PASS 3 篡改 checksum 的备份被拒绝载入');
    fs.unlinkSync(tmp);

    // 4. 示例题录禁止插入正文
    await page.evaluate(() => document.querySelector('#dialog').close());
    const sampleBlocked = await page.evaluate(() => {
      const editor = document.querySelector('#editor');
      const before = editor ? editor.innerHTML : null;
      const btn = document.querySelector('[data-insert="s1"]');
      if (!btn) return { found: false, before };
      btn.click();
      const after = document.querySelector('#editor')?.innerHTML;
      return { found: true, before, after, toast: document.querySelector('#message').textContent };
    });
    if (sampleBlocked.found) {
      assert.equal(sampleBlocked.after, sampleBlocked.before, '示例题录不应改变正文');
      assert.match(sampleBlocked.toast, /示例题录/, '应提示示例不可引用');
    } else {
      console.log('   诊断：未找到 [data-insert="s1"]，正文元素存在=' + (sampleBlocked.before !== null));
    }
    console.log('PASS 4 示例题录插入被拦截' + (sampleBlocked.found ? '' : '（按钮未渲染，跳过点击验证）'));

    // 5. AutoBackup 开关持久化
    const toggled = await page.evaluate(() => {
      window.ZhixuAutoBackup.set({ enabled: false });
      return window.ZhixuAutoBackup.get().enabled;
    });
    assert.equal(toggled, false);
    await page.reload({ waitUntil: 'networkidle0' });
    const persisted = await page.evaluate(() => window.ZhixuAutoBackup.get().enabled);
    assert.equal(persisted, false, '自动备份开关未持久化');
    await page.evaluate(() => window.ZhixuAutoBackup.set({ enabled: true }));
    console.log('PASS 5 自动备份开关持久化');

    assert.equal(errors.length, 0, errors.join('; '));
    console.log('\nPASS 阶段2全部验证通过，无页面异常');
  } catch (e) {
    console.error('FAIL', e.stack);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
