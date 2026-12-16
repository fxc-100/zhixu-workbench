const assert = require('node:assert/strict');
const { launch } = require('puppeteer-core');

(async () => {
  const browser = await launch({
    executablePath:require('./test-browser.cjs'),
    headless:true, pipe:true, args:['--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({width:1440,height:900});
    await page.goto(process.env.WORKBENCH_TEST_URL || 'http://127.0.0.1:8766/');
    await page.waitForSelector('#onboarding:not([hidden])',{visible:true});
    await page.click('#onboarding .choice');
    await page.click('#next');
    await page.click('#skip');
    await page.click('#enter');
    await page.waitForSelector('#open-account-profile',{visible:true});
    assert.equal(await page.$eval('#account-name',node=>node.textContent),'本机用户');
    assert.equal(await page.$('#edit-profile'),null);
    await page.click('#open-account-profile');
    await page.type('#account-profile-form [name=displayName]','张同学');
    await page.type('#account-profile-form [name=accountLabel]','research.example@university.example');
    await page.click('#account-profile-form [type=submit]');
    assert.equal(await page.$eval('#account-name',node=>node.textContent),'张同学');
    await page.reload({waitUntil:'networkidle0'});
    assert.equal(await page.$eval('#onboarding',node=>node.hidden),true);
    assert.equal(await page.$eval('#account-label',node=>node.textContent),'research.example@university.example');
    const savedProfile=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhixu-workspace-v1')).profile);
    assert.equal(savedProfile.role,'本科生');
    await page.click('#nav-settings');
    await page.waitForSelector('.settings-center');
    assert.equal(await page.$('#settings-replay'),null);
    await page.keyboard.press('Escape');
    for(const [entry,back] of [['nav-documents','documents-back'],['nav-library','sources-back'],['nav-search','find-back']]){
      await page.click('#'+entry);
      await page.waitForSelector('#'+back,{visible:true});
      const account=await page.$eval('#open-account-profile',node=>node.getBoundingClientRect().toJSON());
      assert(account.height>=44&&account.bottom<=900&&account.top>750);
      await page.click('#'+back);
      assert.equal(await page.evaluate(()=>document.activeElement.id),entry);
    }

    await page.setViewport({width:390,height:844});
    await page.click('#mobile-nav');
    await page.click('#nav-documents');
    await page.waitForSelector('#open-account-profile',{visible:true});
    const bounds=await page.$eval('#open-account-profile',node=>node.getBoundingClientRect().toJSON());
    assert(bounds.left>=0&&bounds.right<=390&&bounds.bottom<=844);
    await page.click('#open-account-profile');
    await page.$eval('#account-profile-form [name=accountLabel]',input=>{input.value='不保存';});
    await page.click('#account-profile-form [data-close]');
    assert.equal(await page.$eval('#account-label',node=>node.textContent),'research.example@university.example');
    await page.setViewport({width:1440,height:900});
    await page.evaluate(() => {
      const projects = Array.from({length:9}, (_,i) => ({
        id:'p'+i,title:'文稿'+i,html:'<p>正文'+i+'</p>',records:[],
      }));
      localStorage.setItem('zhixu-workspace-v1', JSON.stringify({
        completed:true, profile:{}, preferences:{maxDocuments:10}, projects, current:'p0',
        trash:[{project:{id:'old',title:'旧文稿',html:'旧正文',records:[]},deletedAt:Date.now()}],
      }));
    });
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('zhixu-workspace-v1')));
    const newBlank = async () => {
      await page.click('#nav-new');
      await page.click('#nav-create-document');
    };
    await page.reload({waitUntil:'networkidle0'});
    for (const width of [1440,1000,390]) {
      await page.setViewport({width,height:900});
      await page.click('.document-menu summary');
      const covered = await page.$$eval('.document-menu-popover button', buttons => buttons.filter(button => {
        const rect=button.getBoundingClientRect();
        return !button.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
      }).map(button => button.textContent));
      assert.deepEqual(covered, [], '菜单项被遮挡，视口宽度 '+width);
      await page.keyboard.press('Escape');
    }
    await page.setViewport({width:1440,height:900});
    await newBlank();
    await newBlank();
    await page.evaluate(()=>window.workbenchChatStorage.saveDraft('__independent__','聊天草稿'));
    await page.click('#nav-documents');
    assert.equal((await stored()).current,'p0');
    assert.equal(await page.$$('.document-row').then(rows=>rows.length),9);
    await page.click('#documents-create');
    await page.click('#skip-writing');
    await page.reload({waitUntil:'networkidle0'});
    assert.equal((await stored()).projects.length,9);
    assert.equal(await page.$eval('#editor', el=>el.innerText),'正文0');
    await newBlank();
    await page.click('#editor');
    await page.keyboard.type('测试正文');
    await page.click('#nav-documents');
    assert.match(await page.$eval('#documents-capacity',el=>el.innerText),/10 \/ 10/);
    await page.click('#documents-create');
    assert.match(await page.$eval('#message',el=>el.innerText),/最多保存 10 份/);
    assert.equal((await stored()).projects.length,10);
    await page.click('#documents-back');
    await page.click('#open-trash');
    await page.click('[data-trash-restore]');
    assert.match(await page.$eval('#message',el=>el.innerText),/已达 10 份/);
    assert.equal((await stored()).trash.length,1);
    await page.click('#dialog-content [data-close]');
    await page.click('.document-menu summary');
    page.once('dialog', dialog => dialog.accept());
    await page.click('#menu-delete-project');
    assert.equal((await stored()).projects.length,9);
    await page.click('#open-trash');
    await page.click('[data-trash-restore]');
    assert.equal((await stored()).projects.length,10);
    await page.reload({waitUntil:'networkidle0'});
    assert.equal(await page.$eval('#editor',el=>el.innerText),'测试正文');
    await page.addScriptTag({url:'/workflow-workspace.js'});
    const workflowResult=await page.evaluate(()=>{
      const adapter=window.workbenchWorkflowWorkspace;
      const write=()=>adapter.write({markdown:'工作流正文',records:[]},{title:'工作流文档',section:'',marker:'workflow-test'});
      let reason;
      try{write()}catch(error){reason=error.message}
      const workspace=adapter.read();
      workspace.projects=workspace.projects.slice(0,9);
      localStorage.setItem('zhixu-workspace-v1',JSON.stringify(workspace));
      const created=write();
      return [reason,created.title,adapter.read().projects.length];
    });
    assert.deepEqual(workflowResult,['我的文档已达 10 份上限，请选已有文档。','工作流文档',10]);
    assert.deepEqual(errors,[]);
    console.log('PASS 首次引导、用户资料保存、桌面和窄屏导航、菜单命中、空白草稿、文档上限及回收站恢复');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error);process.exitCode=1});
