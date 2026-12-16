const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch } = require('puppeteer-core');

const root = path.resolve(__dirname, '../论文写作工作台-HTML版');
const fsSync = require('node:fs');
const scratchDir = path.resolve(__dirname, 'verify-downloads');
fsSync.mkdirSync(scratchDir, { recursive: true });
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };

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
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 920 });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.evaluateOnNewDocument(() => {
      if (window.top !== window) return;
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed: true,
        profile: { role: '研究生', stage: '立项' },
        current: '',
        projects: [],
        library: [
          {
            id: 'lib-1',
            title: '跨模态精读标注系统的设计与实证检验',
            author: '张辰, 李岚',
            year: '2025',
            source: '现代图书情报技术',
            sourceType: 'catalog',
            availability: 'abstract',
            abstract: '研究了基于语义色的文献精读对论文写作效率的提升作用。',
            categories: ['uncategorized'],
            attachments: []
          },
          {
            id: 'lib-mine-1',
            title: '个人实验手稿：不同标注策略对照记录',
            author: '本机整理',
            year: '2026',
            source: '实验原始记录',
            sourceType: 'personal',
            material: 'dataset',
            availability: 'fulltext',
            note: '包含三个样本组的完整标注时长与准确度统计数据。',
            categories: ['uncategorized'],
            attachments: [{ id: 'att-fake-1', name: '对照记录.pdf', type: 'application/pdf', size: 20480 }]
          }
        ],
        trash: []
      }));
    });

    stage = '1. 无正文（立项页）进入图书馆中央展开视图';
    await page.goto(origin, { waitUntil: 'networkidle0' });
    await page.waitForSelector('#setup-screen:not([hidden])');
    await page.waitForSelector('#explore-sources');

    // Click explore-sources in setup screen -> opens center #library-stage
    await page.click('#explore-sources');
    await page.waitForFunction(() => !document.getElementById('library-stage')?.hidden && document.getElementById('setup-screen')?.hidden);
    const stageCards = await page.$$eval('.library-stage-card', els => els.length);
    assert.equal(stageCards, 2, '中央图书馆应显示 2 条全部文献');
    await page.screenshot({ path: path.join(scratchDir, 'library_stage_center.png') });

    // Switch to 我上传的文献 tab + search filter
    await page.click('[data-stage-tab="personal"]');
    await page.waitForFunction(() => document.querySelectorAll('.library-stage-card').length === 1);
    await page.screenshot({ path: path.join(scratchDir, 'library_stage_personal.png') });
    await page.type('#library-stage-query', '实验手稿');
    assert.equal(await page.$$eval('.library-stage-card', els => els.length), 1, '关键词搜索应命中个人文献');

    // Return to setup page via #library-stage-back
    await page.click('#library-stage-back');
    await page.waitForFunction(() => document.getElementById('library-stage')?.hidden && !document.getElementById('setup-screen')?.hidden);

    // Also verify clicking #nav-library directly from setup screen (no manuscript) opens center stage
    await page.click('#nav-library');
    await page.waitForFunction(() => !document.getElementById('library-stage')?.hidden);
    await page.click('#library-stage-back');
    console.log('PASS 1: 立项页（无正文）从探索卡与侧栏直接居中展开图书馆');

    stage = '2. 立项套用多级模板并创建文稿，或空白文稿点击图书馆居中展开';
    await page.type('#topic', '基于多级结构化精读的学术写作研究');
    await page.click('#proceed');
    await page.waitForSelector('#setup-template');
    // Verify graduate thesis template includes 3-level option and skip first to test blank project library stage
    await page.click('#proceed'); // templateId = none -> blank project
    await page.waitForFunction(() => !document.getElementById('manuscript-content')?.hidden);

    // Blank document has empty #editor -> #nav-library still opens center stage
    await page.click('#nav-library');
    await page.waitForFunction(() => !document.getElementById('library-stage')?.hidden && document.getElementById('manuscript-content')?.hidden);
    await page.click('#library-stage-back');
    await page.waitForFunction(() => !document.getElementById('manuscript-content')?.hidden);
    console.log('PASS 2: 空白文稿点击左侧图书馆直接居中展开并可返回写作');

    stage = '3. 修复「未命名标题」与多级目录/模板层级联动';
    // Inject an empty <h2><br></h2> and empty <h3></h3> plus test template preset in outline-generate
    await page.evaluate(() => {
      const ed = document.getElementById('editor');
      ed.innerHTML = '<h2><br></h2><h3></h3>';
      ed.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const outlineWithEmptyOnly = await page.$eval('#outline', el => el.textContent);
    assert.ok(!outlineWithEmptyOnly.includes('未命名标题'), `空白标题不应渲染「未命名标题」，实际: ${outlineWithEmptyOnly}`);

    // Open 生成目录 dialog -> select gr-thesis preset -> prefill multi-level -> insert
    await page.click('#outline-start');
    await page.waitForSelector('#outline-template');
    await page.select('#outline-template', 'gr-thesis');
    await page.click('#outline-apply-template');
    const prefilled = await page.$eval('#outline-result', el => el.value);
    assert.ok(prefilled.includes('  研究意义') && prefilled.includes('    理论意义'), `模板预填应生成 0/2/4 空格缩进的多级目录，实际:\n${prefilled}`);
    await page.click('#outline-insert');
    await page.waitForFunction(() => !document.querySelector('dialog.ai-write-dialog')?.open);

    // Inject another empty <h2><br></h2> after generated headings to double check #outline ignores empty tags
    await page.evaluate(() => {
      const ed = document.getElementById('editor');
      const blankH2 = document.createElement('h2');
      blankH2.append(document.createElement('br'));
      ed.append(blankH2);
      ed.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const outlineCheck = await page.evaluate(() => {
      const entries = [...document.querySelectorAll('#outline .chapter-guide-entry')];
      const texts = entries.map(e => e.querySelector('.outline-button')?.textContent?.trim());
      const depths = [...new Set(entries.map(e => e.dataset.depth))];
      const selOpts = [...document.querySelectorAll('#manuscript-section-select option')].map(o => o.textContent);
      return { texts, depths, selOpts };
    });
    assert.ok(!outlineCheck.texts.some(t => t.includes('未命名')), '章节提示列表绝对不能出现「未命名标题」');
    assert.ok(outlineCheck.depths.includes('0') && outlineCheck.depths.includes('1') && outlineCheck.depths.includes('2'), `章节提示应包含一/二/三级深度，实际: ${outlineCheck.depths}`);
    assert.ok(outlineCheck.texts.includes('理论意义') && outlineCheck.texts.includes('国内外研究现状'), '模板生成的一/二/三级标题均应同步到章节提示');
    assert.ok(outlineCheck.selOpts.some(o => o.includes('└ 理论意义')), '小节导航下拉框应同步体现缩进层级');

    // Change a heading level dynamically via editor-format (h3 -> h4) & verify #outline depth refreshes immediately
    await page.evaluate(() => {
      const h3 = [...document.querySelectorAll('#editor h3')].find(el => el.textContent.includes('研究背景与问题提出'));
      const r = document.createRange();
      r.selectNodeContents(h3);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    await page.select('#editor-format', 'h4');
    await page.waitForFunction(() => {
      const btn = [...document.querySelectorAll('#outline .outline-button')].find(b => b.textContent.trim() === '研究背景与问题提出');
      return btn?.closest('.chapter-guide-entry')?.dataset.depth === '2';
    });

    // Verify DOCX style output preserves Heading3 for H4
    const docxChecks = await page.evaluate(async () => {
      const blob = window.makeWordDocument('测试标题', [
        { type: 'H2', text: '一级' },
        { type: 'H3', text: '二级' },
        { type: 'H4', text: '三级' },
      ], [], false);
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const decoder = new TextDecoder();
      const raw = decoder.decode(bytes);
      return { hasHeading3Style: raw.includes('w:styleId="Heading3"'), size: blob.size };
    });
    assert.ok(docxChecks.hasHeading3Style && docxChecks.size > 500, 'Word 导出应包含 Heading3 样式支持三级标题');

    await page.screenshot({ path: path.join(scratchDir, 'outline_hierarchy.png') });
    console.log('PASS 3: 未命名标题消除、一/二/三级目录联动与 Word 三级样式通过');

    stage = '4. 有正文时侧栏抽屉保留且支持「居中展开」与「插入引用」回写';
    // Document now has headings (hasManuscriptBody() === true) -> #nav-library opens left drawer #sources-panel
    await page.click('#nav-library');
    await page.waitForFunction(() => !document.getElementById('sources-panel')?.hidden && document.getElementById('library-stage')?.hidden);
    // Click #sources-expand-center inside drawer -> opens #library-stage in center
    await page.click('#sources-expand-center');
    await page.waitForFunction(() => !document.getElementById('library-stage')?.hidden && document.getElementById('sources-panel')?.hidden);
    // Click add-to-project inside center library stage -> adds to current project & updates project tab count
    await page.click('[data-stage-project="lib-mine-1"]');
    await page.waitForFunction(() => document.querySelector('[data-stage-tab="project"]')?.textContent?.includes('1'));
    await page.click('[data-stage-tab="project"]');
    await page.waitForFunction(() => document.querySelectorAll('.library-stage-card').length === 1);

    // Click insert citation in center library stage -> closes stage back to manuscript & opens evidence picker dialog
    await page.click('[data-stage-proj-insert="lib-mine-1"]');
    await page.waitForFunction(() => document.getElementById('library-stage')?.hidden && !document.getElementById('manuscript-content')?.hidden && document.getElementById('dialog')?.open);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('dialog')?.open);
    assert.ok((await page.$$eval('#editor h2, #editor h3, #editor h4', els => els.length)) >= 10, '返回写作后正文多级结构保持完好');
    console.log('PASS 4: 正文编辑态侧栏抽屉 + 一键居中展开 + 加入项目/引用入口与返回写作全部通过');

    assert.deepEqual(errors, [], `不允许出现 pageerror: ${errors.join('; ')}`);
    console.log('ALL OUTLINE + LIBRARY STAGE TESTS PASSED WITH 0 PAGE ERRORS!');
  } catch (err) {
    throw new Error(`失败阶段 [${stage}]: ${err.message}`, { cause: err });
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => server.close());
