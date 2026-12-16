const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const fsSync = require('node:fs');
const scratchDir = path.resolve(__dirname, 'verify-downloads');
fsSync.mkdirSync(scratchDir, { recursive: true });
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };

const server = http.createServer(async (req, res) => {
  const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(root, route === '/' ? 'index.html' : route);
  if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
  try {
    const content = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(content);
  } catch { res.writeHead(404).end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch({
    executablePath: require('./test-browser.cjs'),
    headless: 'new',
    args: ['--no-sandbox'],
    pipe: true
  });

  let stage = '初始化';
  const errors = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(14000);
    page.on('pageerror', err => errors.push(err.message));

    await page.evaluateOnNewDocument(() => {
      if (window.top !== window) return;
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true,
        profile: { role: '研究生', stage: '写作中' },
        current: 'p-studio',
        projects: [
          {
            id: 'p-studio',
            title: 'Oleafly 联动工作台论文',
            html: '<h2>一、研究背景</h2><p>探索写作编辑器与文献精读左右联动。</p><h3>1.1 研究意义</h3><p>支持直接参照左侧大纲和右侧 PDF 精读。</p>',
            records: []
          }
        ],
        library: [
          {
            id: 'book-personal-1',
            title: '自藏实验对照数据与批注手稿',
            author: '研究者本机',
            year: '2026',
            source: '自建资料库',
            sourceType: 'personal',
            material: 'dataset',
            availability: 'fulltext',
            note: '含完整对照样本与编码规范说明。',
            categories: ['uncategorized'],
            attachments: [{ id: 'att-1', name: '对照样本.pdf', type: 'application/pdf', size: 12000 }]
          },
          {
            id: 'book-journal-1',
            title: '生成式 AI 协同科研写作的双栏认知机制研究',
            author: '陈墨, 许林',
            year: '2025',
            source: '中国电化教育',
            type: 'J',
            sourceType: 'catalog',
            availability: 'abstract',
            abstract: '检验同屏对照阅读对论据准确率的提升效应。',
            categories: ['uncategorized'],
            attachments: []
          },
          {
            id: 'book-monograph-1',
            title: '学术写作与科研工作流方法论导论',
            author: '周言',
            year: '2024',
            source: '科学出版社',
            type: 'M',
            sourceType: 'catalog',
            availability: 'citation',
            abstract: '系统阐述文献管理、细读摘录与论点构建。',
            categories: ['uncategorized'],
            attachments: []
          },
          {
            id: 'book-thesis-1',
            title: '高校研究生数字学术阅读工具交互设计研究',
            author: '唐宇',
            year: '2025',
            source: '清华大学博士论文',
            type: 'D',
            sourceType: 'catalog',
            availability: 'abstract',
            abstract: '分析 PDF 原文与文本编辑器协同交互模型。',
            categories: ['uncategorized'],
            attachments: []
          }
        ],
        trash: []
      }));
    });

    stage = '1. 验证顶栏微细节、标签页条、[可视化 | Markdown] 与纸张切换';
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.waitForSelector('#studio-layout-switch');
    await page.waitForSelector('.topbar-crumb');
    await page.waitForSelector('#studio-tabbar');
    await page.waitForSelector('.editor-mode-pill');
    await page.waitForSelector('#editor-sync-reading');

    // Theme cycling white -> warm -> dark -> white
    const themeBefore = await page.$eval('#editor', el => el.dataset.paper || 'white');
    await page.click('#topbar-theme');
    assert.equal(await page.$eval('#editor', el => el.dataset.paper), 'warm');
    await page.click('#topbar-theme');
    assert.equal(await page.$eval('#editor', el => el.dataset.paper), 'dark');
    await page.click('#topbar-theme');
    assert.equal(await page.$eval('#editor', el => el.dataset.paper), themeBefore);

    // [可视化 | Markdown] opens markdown dialog
    await page.click('#editor-mode-source');
    await page.waitForFunction(() => document.getElementById('markdown-dialog')?.open);
    await page.click('#markdown-cancel');
    await page.waitForFunction(() => !document.getElementById('markdown-dialog')?.open);
    console.log('PASS 1: 顶栏面包屑、四态切换胶囊、微工具纸张切换、标签页条与可视化/Markdown 胶囊通过');

    stage = '2. 验证图书馆书架分区与实体书本封面视图';
    await page.click('[data-studio-mode="library"]');
    await page.waitForFunction(() => !document.getElementById('library-stage')?.hidden);
    const shelfStats = await page.evaluate(() => ({
      sections: document.querySelectorAll('.library-shelf-section').length,
      books: document.querySelectorAll('.library-book-card').length,
      spines: document.querySelectorAll('.library-book-card .book-spine').length,
      ribbons: document.querySelectorAll('.library-book-card .book-ribbon').length,
    }));
    assert.equal(shelfStats.sections, 4, '全部文献应清晰分成 4 个书架区（上传/期刊/书籍/学位）');
    assert.equal(shelfStats.books, 4);
    assert.equal(shelfStats.spines, 4);
    assert.equal(shelfStats.ribbons, 1);
    await page.screenshot({ path: path.join(scratchDir, 'studio_bookshelf_library.png') });

    // Toggle to list layout & back to shelf layout
    await page.click('[data-stage-layout="list"]');
    assert.equal(await page.$$eval('.library-book-card', els => els.length), 0, '切换列表视图应取消书本封面形态');
    await page.click('[data-stage-layout="shelf"]');
    assert.equal(await page.$$eval('.library-book-card', els => els.length), 4);
    console.log('PASS 2: 图书馆书架分区、实体书脊/封面/原文丝带及列表切换通过');

    stage = '3. 验证左写作 + 可拖拽分隔线 + 右文献精读大结合';
    await page.click('[data-studio-mode="split"]');
    await page.waitForFunction(() => document.querySelector('.manuscript')?.classList.contains('reading-split'));
    await page.waitForSelector('#reading-quick-picker:not([hidden])');

    // Verify LEFT editor and RIGHT reading positions
    const splitCoords = await page.evaluate(() => {
      const ed = document.getElementById('manuscript-content').getBoundingClientRect();
      const rd = document.getElementById('reading-mode').getBoundingClientRect();
      const rz = document.getElementById('studio-split-resizer').getBoundingClientRect();
      return { edLeft: ed.left, edRight: ed.right, rzLeft: rz.left, rdLeft: rd.left };
    });
    assert.ok(splitCoords.edLeft < splitCoords.rzLeft && splitCoords.rzLeft < splitCoords.rdLeft, `应满足左编辑区 < 分隔线 < 右精读区，实际: ${JSON.stringify(splitCoords)}`);

    // Pick sample paper inside right quick picker -> renders PDF & hides quick picker while keeping split open
    await page.click('#quick-pick-sample');
    await page.waitForSelector('#rw-pdf-page .textLayer span', { timeout: 15000 });
    await page.waitForFunction(() => document.getElementById('reading-quick-picker')?.hidden === true);
    assert.equal(await page.$eval('.manuscript', el => el.classList.contains('reading-split')), true);

    // Drag center resizer right (+80px) & verify --studio-split-left updates cleanly
    const rzBox = await page.$eval('#studio-split-resizer', el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.move(rzBox.x, rzBox.y);
    await page.mouse.down();
    await page.mouse.move(rzBox.x + 80, rzBox.y, { steps: 6 });
    await page.mouse.up();
    const splitPct = await page.$eval('.manuscript', el => el.style.getPropertyValue('--studio-split-left'));
    assert.ok(splitPct && parseFloat(splitPct) > 52, `拖拽分隔线应增大左侧占比，实际: ${splitPct}`);

    await page.screenshot({ path: path.join(scratchDir, 'studio_split_editor_reader.png') });

    // Insert evidence from right reader into left editor while keeping split open
    await page.waitForSelector('#rw-results [data-rw-collect]', { visible: true });
    await page.click('#rw-results [data-rw-collect]');
    await page.waitForSelector('#rw-note-form button.primary', { visible: true });
    await page.click('#rw-note-form button.primary');
    await page.waitForSelector('#rw-saved-list [data-rw-insert]', { visible: true });
    await page.click('#rw-saved-list [data-rw-insert]');
    await page.waitForFunction(() => document.getElementById('editor').textContent.includes('Retrieval practice improved recall'));
    assert.equal(await page.$eval('.manuscript', el => el.classList.contains('reading-split')), true, '写入正文后仍保持双栏');

    // Switch back to pure editor mode via topbar switch
    await page.click('[data-studio-mode="editor"]');
    await page.waitForFunction(() => !document.querySelector('.manuscript')?.classList.contains('reading-split') && document.getElementById('reading-mode')?.hidden);
    console.log('PASS 3: 左写作 + 可拖拽分隔线 + 右精读选书与写入闭环全部通过');

    stage = '4. 检查窄屏与桌面零溢出、零报错';
    const deskOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(deskOverflow <= 2, `桌面端存在横向溢出: ${deskOverflow}`);
    await page.setViewport({ width: 390, height: 844 });
    const mobOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(mobOverflow <= 2, `移动端存在横向溢出: ${mobOverflow}`);

    assert.deepEqual(errors, [], `不允许出现 pageerror: ${errors.join('; ')}`);
    console.log('ALL OLEAFLY STUDIO UPGRADE TESTS PASSED WITH 0 PAGE ERRORS!');
  } catch (err) {
    console.error('PAGE_ERRORS:', errors);
    throw new Error(`失败阶段 [${stage}]: ${err.message}`, { cause: err });
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => server.close());
