const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const literature = require('./literature.cjs');

const pmcPaper = {
  id: 'pubmed-example', provider: 'pubmed', sourceId: '12345', pmid: '12345', pmcid: 'PMC12345',
  title: 'Stroke nursing sample', author: 'J. Example', year: '2024', source: 'Test Journal',
  type: 'J', doi: '10.1234/medical', discipline: 'medicine', medicalXml: true,
  url: 'https://pubmed.ncbi.nlm.nih.gov/12345/', fulltextUrl: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12345/',
};
const abstractOnly = {
  ...pmcPaper, title: 'Abstract only sample', id: 'abstract-example', pmid: '54321',
  sourceId: '54321', url: 'https://pubmed.ncbi.nlm.nih.gov/54321/', pmcid: '', fulltextUrl: '', medicalXml: false, doi: '10.1234/abstract',
  abstract: 'This record contains an abstract.', availability: 'abstract',
};
const wanfangPaper = { ...pmcPaper, id: 'wanfang-example', pmid: '', pmcid: '', medicalXml: false, fulltextUrl: '',
  url: 'https://example.org/paper', provider: 'wanfang', sourceId: 'WF-12345', docId: 'Periodical_medical_test', hasFulltext: true };
const xml = '<?xml version="1.0"?><article><body><sec><title>Results</title><p>Locally archived content.</p></sec></body></article>';

async function verifyPublicationYear() {
  const realFetch = global.fetch;
  global.fetch = async input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/esearch.fcgi')) {
      assert.equal(url.searchParams.get('maxdate'), '2025');
      return Response.json({ esearchresult: {count:'2',idlist:['12345','54321']} });
    }
    if (url.pathname.endsWith('/esummary.fcgi')) {
      return Response.json({ result: {
        12345:{title:'Published in range',pubdate:'2024 Dec'},
        54321:{title:'Early online in 2025',pubdate:'2026 Jan',epubdate:'2025 Dec'},
      }});
    }
    if (url.pathname.endsWith('/efetch.fcgi')) {
      return new Response('PMID- 12345\nAB  - Test abstract\n      continued.\n');
    }
    if (url.pathname.endsWith('/search')) return Response.json({ resultList:{result:[]} });
    throw Error('Unexpected verification request '+url.pathname);
  };
  try {
    const result = await literature.search(new URLSearchParams({
      source:'medical',q:'stroke rehabilitation nursing',yearFrom:'2022',yearTo:'2025',
    }));
    assert.deepEqual(result.records.map(item => [item.pmid,item.year,item.abstract]),
      [['12345','2024','Test abstract continued.']]);
  } finally {
    global.fetch = realFetch;
  }
}

async function verify() {
  await verifyPublicationYear();
  const browser = await puppeteer.launch({
    executablePath: require('./test-browser.cjs'),
    headless: true, args: ['--no-sandbox'],
  });
  const downloads = await fs.mkdtemp(path.join(os.tmpdir(),'zhixu-medical-backup-'));
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.setViewport({ width: 1440, height: 900 });
    const errors = [];
    let xmlRequests = 0;
    let observedYears = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      function json(body, status=200) {
        return request.respond({ status, contentType: 'application/json', body: JSON.stringify(body) });
      }
      if (url.pathname === '/api/wf/search') {
        const params = JSON.parse(request.postData());
        if (params.q === '部分来源失败')return json({ ok:false,error:{message:'万方测试超时'} }, 502);
        return json({ ok:true,total:1,records:[wanfangPaper] });
      }
      if (url.pathname === '/api/literature/search' && url.searchParams.get('source') === 'medical') {
        observedYears = [url.searchParams.get('yearFrom'), url.searchParams.get('yearTo')];
        return json({ ok:true,total:2,records:[pmcPaper,abstractOnly],sources:[{name:'PubMed'},{name:'Europe PMC'}] });
      }
      if (url.pathname === '/api/literature/medical-original') {
        xmlRequests++;
        assert.equal(url.searchParams.get('pmcid'), 'PMC12345');
        return request.respond({ contentType: 'application/xml', body: xml });
      }
      return request.continue();
    });

    const base = process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766/';
    await page.goto(base, {waitUntil:'domcontentloaded'});
    await page.evaluate(() => localStorage.setItem('zhixu-workspace-v1',JSON.stringify({
      completed:true,profile:{},current:'',projects:[],library:[],trash:[],
    })));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.type('#topic','卒中康复护理');
    await page.click('#proceed');
    await page.select('#setup-literature-scope','medical');
    await page.select('#setup-year','custom');
    await page.type('#setup-year-from','2020');
    await page.type('#setup-year-to','2024');
    await page.click('#setup-literature-extra');
    await page.click('#setup-search');
    const choices = '#setup-online-list [data-material-index]';
    await page.waitForSelector(choices);
    assert.deepEqual(observedYears, ['2020','2024']);
    assert.equal(await page.$$(choices).then(items=>items.length), 2);
    assert.match(await page.$eval('#setup-online-list',el=>el.textContent), /万方.*PubMed|PubMed.*万方/);
    await page.click(choices);
    await page.select('#setup-literature-scope','general');
    assert.equal(await page.$eval(choices,el=>el.checked),true);
    await page.select('#setup-literature-scope','medical');
    assert.equal(await page.$eval(choices,el=>el.checked),true);
    await page.click('#setup-online-list [data-material-read]');
    await page.click('#original-medical-xml');
    await page.waitForSelector('#medical-original-text',{visible:true});
    assert.match(await page.$eval('#medical-original-text',el=>el.textContent),/ResultsLocally archived content/);
    await page.click('#dialog-content [data-close]');
    assert.equal(await page.$eval(choices,el=>el.checked),true);
    await page.click('#setup-online-list [data-material-read]');
    await page.waitForSelector('#medical-original-text',{visible:true});
    await page.click('#dialog-content [data-close]');
    assert.equal(xmlRequests,1);

    await page.click('#setup-sinomed-import');
    await page.type('#import-text','%0 Journal Article\n%T 卒中康复护理测试\n%A 试验作者\n%D 2023\n%J 示例医学期刊\n%R 10.1234/sinomed');
    await page.click('#import-preview-btn');
    await page.click('#import-confirm');
    assert.match(await page.$eval('#setup-library-list',el=>el.textContent),/卒中康复护理测试.*SinoMed/);
    const records=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).library);
    assert.equal(records.find(record=>record.provider==='sinomed').source,'示例医学期刊');
    assert.equal(records.find(record=>record.pmid==='12345').attachments[0].originalFormat,'xml');
    await page.click('#proceed');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.$eval('#library-supplement',el=>el.click());
    assert.equal(await page.$eval('#supplement-source',el=>el.value),'general');
    await page.select('#supplement-source','medical');
    await page.type('#supplement-query','部分来源失败');
    await page.click('#supplement-extra');
    await page.click('#supplement-form [type=submit]');
    await page.waitForSelector('#supplement-results .record');
    assert.match(await page.$eval('#supplement-status',el=>el.textContent),/万方测试超时.*PubMed/);
    assert.match(await page.$eval('#supplement-results',el=>el.textContent),/读本地 XML.*有摘要/s);
    await page.click('#dialog-content [data-close]');
    await page.$eval('#library-supplement',el=>el.click());
    await page.click('#supplement-form [data-domestic-tools] summary');
    assert.equal(await page.$eval('#supplement-form [data-domestic-tools] a[href*="cqvip.com"]', link => link.href),
      'https://www.cqvip.com/advancesearch');
    await page.select('#supplement-form [data-domestic-provider]','cnki');
    await page.click('#supplement-form [data-domestic-import]');
    assert.equal(await page.$eval('#dialog-title',el=>el.textContent),'导入 知网 题录');
    await page.type('#import-text','题名,作者,年份,来源,doi\nStroke nursing sample,J. Example,2024,Test Journal,https://doi.org/10.1234/medical\nStroke nursing sample,A Different Author,2024,Test Journal,\nStroke nursing sample,J. Example,2024,Test Journal,10.1234/different\n');
    await page.click('#import-preview-btn');
    assert.match(await page.$eval('#import-result',el=>el.textContent),/复用馆藏/);
    await page.click('#import-confirm');
    const saved=await page.evaluate(()=>{
      const state=JSON.parse(localStorage.getItem('zhixu-workspace-v1'));
      const project=state.projects.find(item=>item.id===state.current);
      const original=state.library.find(item=>item.pmid==='12345');
      const cite=document.createElement('span');
      cite.dataset.cite=project.records[0].id;
      cite.dataset.evidenceAttachment=original.attachments[0].id;
      cite.dataset.evidenceLocation='Results 第 1 段';
      cite.dataset.evidenceQuote='Locally archived content.';
      cite.textContent='[1]';
      project.html='<p>测试引用 '+cite.outerHTML+'</p>';
      localStorage.setItem('zhixu-workspace-v1',JSON.stringify(state));
      return {id:original.id,sources:original.sourceRefs.map(item=>item.provider),sameTitle:state.library.filter(item=>item.title===original.title).length};
    });
    assert.equal(saved.sameTitle,3);
    assert.ok(saved.sources.includes('cnki')&&saved.sources.includes('pubmed'));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.$eval('#nav-library',button=>button.click());
    await page.$eval('#open-global-library',button=>button.click());
    await page.$eval(`[data-lib-detail="${saved.id}"]`,button=>button.click());
    const note=await page.$eval('.doi-conflict-note',el=>el.textContent);
    assert.match(note,/10\.1234\/medical.*10\.1234\/different/);
    await page.click('#dialog-content [data-close]');
    async function checkCitation(target) {
      await target.$eval('#editor [data-cite]',anchor=>anchor.click());
      await target.$eval('.manuscript-citation-review',button=>button.click());
      await target.click('#cite-read');
      await target.waitForSelector('#medical-original-text mark');
      assert.equal(await target.$eval('#medical-original-text mark',node=>node.textContent),'Locally archived content.');
    }
    await checkCitation(page);
    await page.click('#dialog-content [data-close]');
    const cdp = await page.target().createCDPSession();
    await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    await page.$eval('#library-backup',button=>button.click());
    await page.click('#backup-create');
    await page.waitForSelector('#backup-export');
    await page.click('#backup-export');
    let backupName;
    for(let attempt=0;attempt<50&&!backupName;attempt++){
      backupName=(await fs.readdir(downloads)).find(name=>name.endsWith('.json'));
      if(!backupName)await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(backupName,'没有生成可恢复的备份文件');
    const cleanContext=await browser.createBrowserContext();
    const restored=await cleanContext.newPage();
    restored.on('dialog',dialog=>dialog.accept());
    await restored.goto(base,{waitUntil:'domcontentloaded'});
    await restored.evaluate(()=>localStorage.setItem('zhixu-workspace-v1',JSON.stringify({
      completed:true,profile:{},current:'',projects:[],library:[],trash:[],
    })));
    await restored.reload({waitUntil:'domcontentloaded'});
    await restored.$eval('#library-backup',button=>button.click());
    await (await restored.$('#backup-input')).uploadFile(path.join(downloads,backupName));
    await restored.waitForSelector('#backup-file-restore');
    await Promise.all([restored.waitForNavigation({waitUntil:'domcontentloaded'}),restored.click('#backup-file-restore')]);
    await checkCitation(restored);
    const originalText=await restored.evaluate(async()=>{
      const state=JSON.parse(localStorage.getItem('zhixu-workspace-v1'));
      const stored=state.library.find(item=>item.pmid==='12345').attachments[0];
      return (await window.workbenchChatReferences.getPdf(stored)).text();
    });
    assert.equal(originalText,xml);
    assert.deepEqual(errors,[]);
    console.log('PASS 综合／医学入口、年份、跨库去重与出处、勾选保留、开放 XML 归档、中文题录导入、部分来源失败、引用定位、跨浏览器备份恢复。');
  } finally {
    await browser.close();
    for(const file of await fs.readdir(downloads))await fs.unlink(path.join(downloads,file));
    await fs.rmdir(downloads);
  }
}

verify().catch(error => { console.error(error); process.exitCode=1; });
