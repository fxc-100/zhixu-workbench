(() => {
  'use strict';
  const release='2026.11.29', logKey='zhixu-workbench-operations-v1';
  let entries=[];
  try {
    const saved=JSON.parse(localStorage.getItem(logKey)||'[]');
    if(Array.isArray(saved))entries=saved.filter(item=>item&&typeof item.action==='string');
  } catch (_) {}
  function record(action,result,detail=''){
    entries=[{time:new Date().toISOString(),action,result,detail},...entries].slice(0,200);
    try{localStorage.setItem(logKey,JSON.stringify(entries))}catch(_){}
  }
  function download(data,name){
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  if(!entries.some(item=>item.action==='工作台更新'&&item.detail===release))record('工作台更新','已加载',release);
  window.workbenchOperations={record,download};

  const defaults={fontSize:'21',lineHeight:'1.75',paper:'white',font:'default',spellcheck:false,english:'en-US',researchNotes:false,maxDocuments:20};
  const options={fontSize:['17','19','21','23'],lineHeight:['1.65','1.75','2.1'],paper:['white','warm','dark'],font:['default','sans','serif'],english:['en-US','en-GB']};
  const legacyFontSizes={'15':'17','17':'19','19':'21','21':'23'};
  const categories=[
    ['backup','数据存储','备份 恢复 版本 回收站 空间'],['general','通用与外观','字体 字号 行距 主题 容量 研究笔记 引导'],
    ['assistant','模型','AI 助手 对话 模型 提供商 本地已有模型 外部接入'],['memory','AI 记忆库','记忆 研究背景 写作风格 规则 禁忌 个性化'],
    ['dictionary','写作规范','词典 术语 缩写 英文 拼写 论文模板'],
    ['integrations','文献与翻译','Zotero 万方 图书馆 检索 DeepL PDF 翻译'],['logs','日志与帮助','日志 更新 操作 记录 快捷键 帮助 关于 指引']
  ];
  const memoryFallbackPresets=[
    {id:'style-restrained',category:'style',title:'克制严谨学术风',content:'行文保持客观克制、论证严密，用具体概念、变量与机制推演替代空泛形容词和情绪化感叹。'},
    {id:'taboo-cliche',category:'taboo',title:'禁用常见 AI 套话',content:'避免高频堆砌“值得注意的是”“综上所述”“毋庸置疑”“扮演着至关重要的角色”“不仅如此”等套路化衔接词。'},
    {id:'style-gb7714',category:'style',title:'中文论文规范口径',content:'优先采用中文核心期刊学术书面语体，文献引注口径遵循 GB/T 7714 规范，概念首次出现时给出明确界定。'},
    {id:'taboo-tense',category:'taboo',title:'严格区分拟开展与已完成',content:'开题报告或研究设计部分仅描述拟开展路径与预期贡献，绝不将尚未采集的数据或结果写成已完成事实。'},
    {id:'style-claim-first',category:'style',title:'先判断后论证',content:'每个自然段围绕一个明确核心论点展开，先亮出主题判断，再结合理论机制、对比差异或给定文献依据推进分析。'},
    {id:'style-abbr',category:'style',title:'英文缩写首次全称',content:'专业英文术语或缩写首次出现时规范标注中文全称与英文原文及缩写，后文保持术语拼写完全一致。'},
  ];
  const modelFallbackPresets={
    openai:{id:'openai',label:'ChatGPT (OpenAI)',api:'openai',url:'https://api.openai.com/v1/chat/completions',defaultModel:'gpt-4o',models:['gpt-4o','gpt-4.1','gpt-4o-mini','o3-mini']},
    anthropic:{id:'anthropic',label:'Claude (Anthropic)',api:'anthropic',url:'https://api.anthropic.com/v1/messages',defaultModel:'claude-sonnet-4-5',models:['claude-sonnet-4-5','claude-3-7-sonnet-latest','claude-3-5-haiku-latest']},
    gemini:{id:'gemini',label:'Gemini (Google)',api:'openai',url:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',defaultModel:'gemini-2.5-pro',models:['gemini-2.5-pro','gemini-2.5-flash','gemini-2.0-flash']},
    deepseek:{id:'deepseek',label:'DeepSeek',api:'openai',url:'https://api.deepseek.com/v1/chat/completions',defaultModel:'deepseek-chat',models:['deepseek-chat','deepseek-reasoner']},
    moonshot:{id:'moonshot',label:'Moonshot AI (Kimi)',api:'openai',url:'https://api.moonshot.cn/v1/chat/completions',defaultModel:'kimi-k2-0711-preview',models:['kimi-k2-0711-preview','moonshot-v1-32k','moonshot-v1-8k']},
    custom:{id:'custom',label:'自定义兼容接口',api:'openai',url:'',defaultModel:'',models:[]},
  };
  function providerGlyph(preset){
    const map={
      local:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.2 5.3L19.5 10.5l-5.3 2.2L12 18l-2.2-5.3L4.5 10.5l5.3-2.2z"/></svg>',
      openai:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><path d="M12 4.5v15M5.5 8.2l13 7.6M18.5 8.2l-13 7.6"/></svg>',
      anthropic:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 18L12 6l3.5 12M9.7 14h4.6"/></svg>',
      gemini:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c.6 4.8 4.2 8.4 9 9-4.8.6-8.4 4.2-9 9-.6-4.8-4.2-8.4-9-9 4.8-.6 8.4-4.2 9-9z"/></svg>',
      deepseek:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13c3-5 11-7 16-4-1.5 5-6 9-12 9-2.5 0-4-2-4-5z"/><circle cx="14.5" cy="10.5" r="1.2"/></svg>',
      moonshot:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 15.5A6.5 6.5 0 0 1 8.5 7.5a6.5 6.5 0 1 0 8 8z"/></svg>',
      custom:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="6" width="16" height="12" rx="3"/><path d="M9 10l-2 2 2 2M15 10l2 2-2 2M13 9l-2 6"/></svg>',
    };
    return map[preset]||map.custom;
  }
  const get=id=>document.getElementById(id);
  const button=(id,label,extra='')=>`<button type="button" class="button ${extra}" id="${id}">${label}</button>`;
  const select=(id,label,values)=>`<label class="settings-field">${label}<select data-preference="${id}">${values.map(([value,title])=>`<option value="${value}">${title}</option>`).join('')}</select></label>`;
  const section=(id,body)=>`<section id="settings-${id}" class="settings-page"${id==='backup'?'':' hidden'}>${body}</section>`;

  function displayPreferences(values={}){
    const size=values?.fontSizeVersion===2?values.fontSize:legacyFontSizes[values?.fontSize];
    return {...defaults,...values,fontSize:options.fontSize.includes(size)?size:defaults.fontSize};
  }

  function applyPreferences(values={}){
    const p=displayPreferences(values),editor=get('editor');
    if(!editor)return;
    editor.style.setProperty('--workspace-editor-size',p.fontSize+'px');
    editor.style.setProperty('--workspace-editor-leading',options.lineHeight.includes(p.lineHeight)?p.lineHeight:defaults.lineHeight);
    editor.dataset.paper=options.paper.includes(p.paper)?p.paper:'white';
    editor.dataset.font=options.font.includes(p.font)?p.font:'default';
    editor.spellcheck=p.spellcheck===true;
    editor.lang=editor.spellcheck&&options.english.includes(p.english)?p.english:'zh-CN';
    get('settings-note-tool').hidden=p.researchNotes!==true;
  }

  function open(app,initial='backup'){
    const {escape,formatTime,fileSize}=app,s=app.summary(),project=app.project();
    const localAiSettings=window.workbenchLocalAiSettings!==false;
    const visibleCategories=localAiSettings?categories:categories.filter(([id])=>id!=='assistant'&&id!=='memory');
    const latestBackup=entries.find(item=>item.action==='创建备份'&&item.result==='成功');
    const latestRestore=entries.find(item=>item.action==='恢复工作台');
    const metric=(value,label)=>`<div><strong>${escape(value)}</strong><span>${label}</span></div>`;
    app.dialog(`<div class="connection-settings settings-center">
      <header class="settings-header"><h2 tabindex="-1">工作台设置</h2><button type="button" class="button small" data-close>关闭</button></header>
      <div class="settings-layout">
        <nav class="settings-nav" aria-label="设置分类"><input type="search" id="settings-search" aria-label="搜索设置" placeholder="搜索设置">${visibleCategories.map(([id,label])=>`<button type="button" class="button" data-settings="settings-${id}" aria-controls="settings-${id}" aria-pressed="false">${label}</button>`).join('')}<p id="settings-no-results" hidden>没有匹配的设置</p></nav>
        <div class="settings-content">
          ${section('backup',`<div class="settings-hero"><div><h3>数据存储</h3><p>当前浏览器 · ${escape(s.location)}</p></div><span class="settings-state" role="status">${escape(s.saveStatus)}</span></div>
            <div class="settings-metrics">${metric(s.projects,'文稿')}${metric(s.library,'图书馆文献')}${metric(s.attachments,'关联附件')}${metric(s.versions,'文稿版本')}</div>
            <div class="settings-dashboard-grid"><section class="connection-card"><h4>备份与恢复</h4><p>保存文稿、引用、文献、附件与版本。备份可导出到浏览器之外。</p><dl><dt>自动备份</dt><dd id="settings-autobackup-state">正在读取…</dd><dt>最近一次手动备份</dt><dd>${latestBackup?escape(formatTime(latestBackup.time)):'暂无记录'}</dd><dt>最近一次恢复</dt><dd>${latestRestore?`${escape(latestRestore.result)} · ${escape(formatTime(latestRestore.time))}`:'暂无记录'}</dd></dl><div class="connection-actions">${button('settings-open-backup','管理工作台备份','primary')}${button('settings-toggle-autobackup','切换自动备份','small')}</div></section>
            <section class="connection-card"><h4>本机数据</h4><dl><dt>文稿及记录</dt><dd>${fileSize(s.textBytes)}</dd><dt>已知附件大小</dt><dd>${fileSize(s.attachmentBytes)}<small>${s.missingAttachments?' · 含未记录大小的旧附件':''}</small></dd><dt>浏览器文件库占用</dt><dd id="settings-storage-usage">正在估算…</dd><dt>回收站</dt><dd>${s.trash} 份文稿</dd></dl><div class="connection-actions">${button('settings-open-history','当前文稿版本','small')}${button('settings-open-trash','打开回收站','small')}</div></section></div>`)}
          ${section('general',`<h3>通用与外观</h3><section class="connection-card"><h4>正文显示</h4><p>这些偏好用于编辑器显示。Word 排版可在项目设置调整。</p><div class="settings-fields">${select('fontSize','正文字号',options.fontSize.map(value=>[value,value+' px']))}${select('lineHeight','正文行距',[['1.65','紧凑'],['1.75','标准'],['2.1','宽松']])}${select('paper','正文背景',[['white','浅色'],['warm','暖色'],['dark','深色']])}${select('font','正文字体',[['default','默认'],['sans','系统无衬线'],['serif','系统衬线']])}</div>${button('settings-reset-appearance','恢复显示默认值','small')}</section><section class="connection-card"><h4>文稿容量</h4><p>本地浏览器可保存的文稿数量上限。文稿与附件都保存在此浏览器，数量过多会占用空间，请定期导出备份。</p><div class="settings-fields"><label class="settings-field">最多保存文稿数<input type="number" data-preference="maxDocuments" min="1" max="200" step="1"></label></div></section><section class="connection-card"><h4>辅助功能与新手引导</h4><p>研究笔记会保存在对应文稿与工作台备份中；也可随时重温界面交互引导。</p><label class="settings-checkbox"><input type="checkbox" data-preference="researchNotes"> 显示研究笔记工具</label><div class="connection-actions">${button('settings-project-format','当前文稿排版设置','small')}${button('settings-replay-tour','重新查看分步引导','small')}</div></section>`)}
          ${section('assistant',`<div class="settings-model-page">
            <div class="settings-model-head">
              <div><h3>模型</h3><p class="settings-subtitle">选择与配置对话预设和外部模型 LLM，本机自带与本地接口将标注为「本地已有模型」。</p></div>
              ${button('settings-open-chat','打开 AI 聊天','primary small')}
            </div>
            <div class="settings-model-block">
              <h4 class="model-section-title">主模型</h4>
              <div class="model-group-card">
                <div id="settings-primary-models" class="model-row-list"></div>
                <div class="model-picker-anchor">
                  <button type="button" id="settings-add-model-btn" class="model-add-row" aria-expanded="false" aria-controls="settings-model-picker"><span>＋</span> 添加/切换模型</button>
                  <div id="settings-model-picker" class="model-picker-popover" hidden>
                    <div class="model-picker-search-wrap"><input type="search" id="settings-model-picker-search" placeholder="搜索模型或提供商…" autocomplete="off" aria-label="搜索模型或提供商"></div>
                    <div id="settings-model-picker-list" class="model-picker-list"></div>
                  </div>
                </div>
              </div>
            </div>
            <section id="settings-provider-config" class="model-provider-config-card" hidden aria-label="配置外部模型提供商"></section>
            <div class="settings-model-block">
              <h4 class="model-section-title">提供商</h4>
              <div class="model-group-card provider-group-card">
                <div class="model-row provider-row provider-local-row">
                  <span class="model-icon is-local">${providerGlyph('local')}</span>
                  <div class="model-row-body">
                    <div class="model-row-title"><strong>工作台内置模型服务</strong><span class="model-badge model-badge-local">本地已有模型</span></div>
                    <div class="model-row-meta"><span id="settings-ai-status" class="connection-status" role="status">正在检查…</span></div>
                  </div>
                  <div class="model-row-actions">${button('settings-check-ai','重新检查','small')}</div>
                </div>
                <div id="settings-external-providers"></div>
              </div>
            </div>
          </div>`)}
          ${section('memory',`<div class="settings-memory-page">
            <div class="memory-head">
              <div>
                <div class="memory-head-title"><h3>AI 记忆库</h3><span id="settings-memory-count" class="model-badge model-badge-active">0 项生效</span></div>
                <p class="settings-subtitle">维护个人研究背景、写作风格与表达禁忌。开启后将在全部 AI 对话、AI 写一段、正文续写与目录/规划生成中自动调取生效。</p>
              </div>
              <label class="memory-switch"><input type="checkbox" id="settings-memory-enabled" checked><span>全工作台生效</span></label>
            </div>
            <section class="connection-card">
              <h4>个人研究背景与文风画像（长期全局生效）</h4>
              <form id="settings-memory-profile-form" class="form-stack">
                <div class="memory-profile-grid">
                  <label class="settings-field">学科与专业方向<input name="discipline" maxlength="100" placeholder="如 教育技术学 / 临床流行病学"></label>
                  <label class="settings-field">学位或投稿目标<input name="degreeGoal" maxlength="80" placeholder="如 学术型硕士学位论文 / CSSCI 期刊"></label>
                </div>
                <label class="settings-field">核心研究主题与方法口径<textarea name="researchFocus" rows="2" maxlength="300" placeholder="如 基于结构方程模型检验自我调节学习机制，样本量 N=320；仅按已给实证材料推演，不夸大因果推断"></textarea></label>
                <div class="memory-profile-grid">
                  <label class="settings-field">写作风格偏好<input name="styleTone" maxlength="240" placeholder="如 客观克制、先判断后论证、段落衔接自然"></label>
                  <label class="settings-field">写作禁忌与规避表达<input name="avoidRules" maxlength="240" placeholder="如 少用“值得注意的是”“综上所述”等空洞套话"></label>
                </div>
                <div class="memory-form-footer">
                  <button type="submit" class="button primary small">保存背景画像</button>
                  <span id="settings-memory-profile-status" class="memory-inline-status" role="status"></span>
                </div>
              </form>
            </section>
            <section class="connection-card">
              <h4>写作风格与研究规则条目</h4>
              <p>可点击常用预设一键收录，或为「所有文稿 / 当前文稿」单独添加细分写作口径与禁忌规则。</p>
              <div id="settings-memory-presets" class="memory-preset-chips"></div>
              <form id="settings-memory-item-form" class="memory-item-form">
                <input type="hidden" name="id" value="">
                <div class="memory-profile-grid">
                  <label class="settings-field">类别<select name="category"><option value="style">写作风格规则</option><option value="background">研究背景事实</option><option value="taboo">写作禁忌</option></select></label>
                  <label class="settings-field">生效范围<select name="scope"><option value="global">所有文稿</option><option value="project"${project?'':' disabled'}>${project?`当前文稿（${escape(project.title)}）`:'当前文稿（未打开）'}</option></select></label>
                </div>
                <label class="settings-field">规则名称<input name="title" required maxlength="80" placeholder="如 引文采用 GB/T 7714 口径 / 实证样本边界"></label>
                <label class="settings-field">具体指令内容<textarea name="content" required rows="2" maxlength="500" placeholder="描述希望 AI 在对话和正文生成中严格遵守的习惯、术语口径或禁忌…"></textarea></label>
                <div class="memory-form-footer">
                  <button type="submit" class="button primary small" id="settings-memory-item-submit">添加记忆条目</button>
                  <button type="button" class="button small" id="settings-memory-item-cancel" hidden>取消编辑</button>
                  <span id="settings-memory-item-status" class="memory-inline-status" role="status"></span>
                </div>
              </form>
              <ul id="settings-memory-list" class="memory-item-list"></ul>
            </section>
            <details id="settings-memory-preview-box" class="connection-card memory-preview-box">
              <summary>查看当前实际注入 AI 的记忆内容（<span id="settings-memory-chars">0 / 2400 字</span>）</summary>
              <pre id="settings-memory-preview" class="memory-preview-text"></pre>
            </details>
          </div>`)}
          ${section('dictionary',`<h3>写作规范</h3><section class="connection-card"><h4>英文拼写提示</h4><p>使用当前浏览器的拼写检查。实际语言支持取决于浏览器配置。</p><div class="settings-fields"><label class="settings-checkbox"><input type="checkbox" data-preference="spellcheck"> 在正文中启用</label>${select('english','英语变体',[['en-US','美式英语'],['en-GB','英式英语']])}</div></section><section class="connection-card"><h4>学术术语库</h4><p>添加首选写法和需要统一的变体。检查结果由作者逐条处理。</p><form id="settings-term-form" class="settings-term-form"><label>范围<select name="scope"><option value="global">所有文稿</option><option value="document"${project?'':' disabled'}>当前文稿</option></select></label><label>首选术语<input name="term" required maxlength="80" placeholder="如 自我调节学习"></label><label>其他写法<input name="aliases" maxlength="160" placeholder="如 自我调控学习、SRL"></label><button class="button primary">添加术语</button></form><div class="connection-actions">${button('settings-check-terms','检查当前正文','small')}</div><p id="settings-term-status" role="status"></p><ul id="settings-term-list" class="settings-term-list"></ul></section><section class="connection-card"><h4>论文结构模板库</h4><div id="settings-templates" class="settings-resources"></div><p id="settings-template-status" role="status"></p></section>`)}
          ${section('integrations',`<h3>文献与翻译</h3><section class="connection-card" id="settings-sources-card"><div class="connection-heading"><div><h4>文献数据源状态、配置与真实性验证</h4><p>管理已接入数据源的启停、API 凭据与真实性探针校验（强制校验权威 ID、必填字段完整性与 HTTP 200 静默失败拦截）。</p></div><span id="settings-sources-summary" class="model-badge model-badge-local">正在读取…</span></div><div class="connection-actions">${button('settings-sources-refresh','刷新状态','small')}${button('settings-sources-verify-all','全部验证真实性','primary small')}</div><p id="settings-sources-status" class="settings-hint" role="status"></p><div id="settings-sources-list" class="settings-resources" style="display:grid;gap:10px;margin-top:10px;"></div></section><section class="connection-card"><div class="connection-heading"><div><h4>Zotero 文献库</h4><p>连接 Zotero 网页库，选取个人文献题录。</p></div></div><div class="connection-actions">${button('settings-open-zotero','连接 Zotero','primary')}</div></section><section class="connection-card"><h4>在线文献检索</h4><p>检索、收录和接入指引可以在图书馆与文献检索中使用。</p><div class="connection-actions">${button('settings-open-library','打开图书馆')}${button('settings-open-search','打开文献检索')}${button('settings-guide','文献接入指引')}</div></section>${window.workbenchIntegrations.deepLCard()}`)}
          ${section('logs',`<h3>日志与帮助</h3><section class="connection-card"><h4>操作日志</h4><p>记录工作台更新、保存异常、备份和恢复。最多保留最近 200 条。</p><div class="settings-log-controls"><label>筛选<select id="settings-log-filter"><option value="all">全部</option><option value="backup">备份与恢复</option><option value="update">工作台更新</option><option value="failure">失败</option></select></label>${button('settings-export-logs','导出日志','small')}</div><div id="settings-log-list" class="settings-log-list"></div></section><section class="connection-card"><h4>键盘快捷键</h4><dl class="settings-key-list"><dt>保存文稿</dt><dd><kbd>Ctrl / ⌘</kbd> <kbd>S</kbd></dd><dt>打开工作台设置</dt><dd><kbd>Ctrl / ⌘</kbd> <kbd>,</kbd></dd><dt>发送 AI 消息</dt><dd><kbd>Ctrl / ⌘</kbd> <kbd>Enter</kbd></dd><dt>关闭弹窗或侧栏</dt><dd><kbd>Esc</kbd></dd></dl></section><section class="connection-card"><h4>知序 · 论文工作台</h4><p>设置中心 · ${release}。在「数据存储」创建本机备份并导出 JSON，可随时在另一台设备上完整恢复。</p><div class="connection-actions">${button('settings-help-guide','文献接入指引')}${button('settings-backup-help','备份与恢复')}${button('settings-update-log','筛选更新日志')}</div></section>`)}
        </div>
      </div>
    </div>`);
    const tabs=[...document.querySelectorAll('.settings-center [data-settings]')];
    const sectionAliases={resources:'memory',literature:'integrations',translation:'integrations',experiments:'general',shortcuts:'logs',help:'logs'};
    function show(rawId){
      const id=sectionAliases[rawId]||rawId;
      const targetId=visibleCategories.some(([category])=>category===id)?id:'backup';
      for(const tab of tabs){
        const active=tab.dataset.settings===`settings-${targetId}`;
        tab.setAttribute('aria-pressed',String(active));
        get(tab.dataset.settings).hidden=!active;
      }
      get('settings-'+targetId)?.scrollIntoView({block:'nearest'});
    }
    tabs.forEach(tab=>tab.onclick=()=>show(tab.dataset.settings.slice(9)));
    const search=get('settings-search');
    search.oninput=()=>{
      const query=search.value.trim().toLowerCase();
      tabs.forEach((tab,index)=>tab.hidden=!visibleCategories[index].slice(1).join(' ').toLowerCase().includes(query));
      get('settings-no-results').hidden=tabs.some(tab=>!tab.hidden);
      const first=tabs.find(tab=>!tab.hidden);
      if(first&&tabs.some(tab=>tab.hidden&&tab.getAttribute('aria-pressed')==='true'))first.click();
    };
    const usage=get('settings-storage-usage');
    if(navigator.storage?.estimate)navigator.storage.estimate().then(info=>usage.textContent=Number.isFinite(info.usage)?fileSize(info.usage)+'（浏览器估算）':'浏览器未提供估算').catch(()=>usage.textContent='浏览器未提供估算');
    else usage.textContent='浏览器未提供估算';

    const actions={
      'open-backup':app.backup,'open-history':app.history,'open-trash':app.trash,'open-zotero':app.zotero,
      'open-library':app.library,'open-search':app.search,'open-chat':app.chat,'guide':app.guide,'help-guide':app.guide,
      'project-format':app.format,'backup-help':app.backup,'replay-tour':app.replayTour,
      'update-log':()=>{show('logs');get('settings-log-filter').value='update';renderLogs()}
    };
    for(const [id,action] of Object.entries(actions)){const btn=get('settings-'+id);if(btn&&action)btn.onclick=()=>action();}

    function initMemorySettings(){
      const enabledToggle=get('settings-memory-enabled'),countBadge=get('settings-memory-count');
      const profileForm=get('settings-memory-profile-form'),profileStatus=get('settings-memory-profile-status');
      const presetsBox=get('settings-memory-presets'),itemForm=get('settings-memory-item-form');
      const itemSubmit=get('settings-memory-item-submit'),itemCancel=get('settings-memory-item-cancel'),itemStatus=get('settings-memory-item-status');
      const listEl=get('settings-memory-list'),previewEl=get('settings-memory-preview'),charsEl=get('settings-memory-chars');
      if(!enabledToggle||!profileForm||!itemForm||!listEl)return;

      const projectId=project?.id||'';
      const categoryLabels={background:'研究背景',style:'写作风格',taboo:'写作禁忌'};
      let memState={enabled:true,profile:{},items:[],activeCount:0,previewPrompt:'',presets:memoryFallbackPresets};
      const notifyMemory=()=>window.dispatchEvent(new CustomEvent('workbench-memory-changed'));

      function paintMemory(){
        enabledToggle.checked=memState.enabled!==false;
        const count=Number(memState.activeCount)||0;
        countBadge.textContent=memState.enabled===false?'已暂停':`${count} 项生效`;
        countBadge.className=`model-badge ${memState.enabled!==false&&count?'model-badge-active':'model-badge-local'}`;

        const p=memState.profile||{};
        profileForm.elements.discipline.value=p.discipline||'';
        profileForm.elements.degreeGoal.value=p.degreeGoal||'';
        profileForm.elements.researchFocus.value=p.researchFocus||'';
        profileForm.elements.styleTone.value=p.styleTone||'';
        profileForm.elements.avoidRules.value=p.avoidRules||'';

        const presets=memState.presets||memoryFallbackPresets;
        const items=memState.items||[];
        presetsBox.innerHTML=`<span class="memory-preset-label">常用规则预设：</span>`+presets.map(preset=>{
          const added=items.some(x=>x.title===preset.title);
          return `<button type="button" class="button small${added?' is-added':''}" data-mem-preset="${escape(preset.id)}"${added?' disabled':''}>${added?'✓ ':''}${escape(preset.title)}</button>`;
        }).join('');
        presetsBox.querySelectorAll('[data-mem-preset]').forEach(btn=>btn.onclick=async()=>{
          const preset=presets.find(x=>x.id===btn.dataset.memPreset);
          if(!preset)return;
          await postMemory({action:'saveItem',item:{category:preset.category,scope:'global',title:preset.title,content:preset.content,enabled:true}},itemStatus,`已添加预设「${preset.title}」。`);
        });

        listEl.innerHTML=items.length?items.map(item=>{
          const scopeText=item.scope==='project'?`仅文稿：${item.projectTitle||'当前文稿'}`:'全局';
          return `<li class="memory-item-row${item.enabled===false?' is-muted':''}">
            <label class="memory-item-check"><input type="checkbox" data-mem-toggle="${escape(item.id)}"${item.enabled!==false?' checked':''} aria-label="启用 ${escape(item.title)}"></label>
            <div class="memory-item-body">
              <div class="memory-item-title"><strong>${escape(item.title)}</strong><span class="memory-tag is-${escape(item.category)}">${escape(categoryLabels[item.category]||'规则')}</span><span class="memory-tag">${escape(scopeText)}</span></div>
              <p>${escape(item.content)}</p>
            </div>
            <div class="memory-item-actions">
              <button type="button" class="button small" data-mem-edit="${escape(item.id)}">编辑</button>
              <button type="button" class="text-button small" data-mem-del="${escape(item.id)}">删除</button>
            </div>
          </li>`;
        }).join(''):'<li class="memory-empty">尚未添加细则条目，可点击上方预设或填写下方表单新增。</li>';

        listEl.querySelectorAll('[data-mem-toggle]').forEach(box=>box.onchange=()=>postMemory({action:'toggleItem',id:box.dataset.memToggle,enabled:box.checked}));
        listEl.querySelectorAll('[data-mem-del]').forEach(btn=>btn.onclick=()=>postMemory({action:'deleteItem',id:btn.dataset.memDel},itemStatus,'已删除记忆条目。'));
        listEl.querySelectorAll('[data-mem-edit]').forEach(btn=>btn.onclick=()=>{
          const target=items.find(x=>x.id===btn.dataset.memEdit);
          if(!target)return;
          itemForm.elements.id.value=target.id;
          itemForm.elements.category.value=target.category||'style';
          itemForm.elements.scope.value=target.scope==='project'&&project?'project':'global';
          itemForm.elements.title.value=target.title;
          itemForm.elements.content.value=target.content;
          itemSubmit.textContent='保存修改';
          itemCancel.hidden=false;
          itemStatus.textContent=`正在编辑「${target.title}」`;
          itemForm.elements.title.focus({preventScroll:true});
        });

        const preview=memState.previewPrompt||'';
        charsEl.textContent=`${preview.length} / 2400 字`;
        previewEl.textContent=preview||'当前尚未启用任何研究背景或写作风格记忆。';
      }

      async function loadMemory(){
        try{
          const r=await fetch('/api/ai/memory'+(projectId?`?projectId=${encodeURIComponent(projectId)}`:''),{cache:'no-store'});
          if(!r.ok)throw Error();
          const data=await r.json();
          memState={
            enabled:data.enabled!==false,
            profile:data.profile||{},
            items:Array.isArray(data.items)?data.items:[],
            activeCount:Number(data.activeCount)||0,
            previewPrompt:data.previewPrompt||'',
            presets:Array.isArray(data.presets)?data.presets:memoryFallbackPresets,
          };
        }catch(_){}
        paintMemory();
      }

      async function postMemory(payload,statusTarget=null,okText=''){
        try{
          const r=await fetch('/api/ai/memory',{
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({projectId,...payload}),
          });
          const data=await r.json();
          if(!r.ok||data.error)throw Error(data.error||'操作失败');
          memState={
            enabled:data.enabled!==false,
            profile:data.profile||{},
            items:Array.isArray(data.items)?data.items:[],
            activeCount:Number(data.activeCount)||0,
            previewPrompt:data.previewPrompt||'',
            presets:Array.isArray(data.presets)?data.presets:memState.presets,
          };
          paintMemory();
          notifyMemory();
          if(statusTarget&&okText)statusTarget.textContent=okText;
          return true;
        }catch(err){
          if(statusTarget)statusTarget.textContent=err.message||'记忆库保存失败（需通过本地服务打开）';
          return false;
        }
      }

      enabledToggle.onchange=()=>postMemory({action:'setEnabled',enabled:enabledToggle.checked});
      profileForm.onsubmit=async event=>{
        event.preventDefault();
        profileStatus.textContent='正在保存…';
        await postMemory({action:'saveProfile',profile:Object.fromEntries(new FormData(profileForm))},profileStatus,'已保存背景画像，并在全部对话与生成中生效。');
      };
      itemCancel.onclick=()=>{
        itemForm.reset();
        itemForm.elements.id.value='';
        itemSubmit.textContent='添加记忆条目';
        itemCancel.hidden=true;
        itemStatus.textContent='';
      };
      itemForm.onsubmit=async event=>{
        event.preventDefault();
        const raw=Object.fromEntries(new FormData(itemForm));
        const item={
          ...(raw.id?{id:raw.id}:{}),
          category:raw.category,
          scope:raw.scope==='project'&&project?'project':'global',
          projectId:raw.scope==='project'&&project?project.id:'',
          projectTitle:raw.scope==='project'&&project?project.title:'',
          title:raw.title,
          content:raw.content,
          enabled:true,
        };
        const ok=await postMemory({action:'saveItem',item},itemStatus,raw.id?'已更新记忆条目。':'已添加记忆条目。');
        if(ok){
          itemForm.reset();
          itemForm.elements.id.value='';
          itemSubmit.textContent='添加记忆条目';
          itemCancel.hidden=true;
        }
      };

      paintMemory();
      loadMemory();
    }
    if(localAiSettings)initMemorySettings();

    function initModelSettings(){
      let mState={activeId:'default',defaultConfigured:false,items:[],presets:modelFallbackPresets};
      const primaryEl=get('settings-primary-models'),extEl=get('settings-external-providers');
      const addBtn=get('settings-add-model-btn'),picker=get('settings-model-picker');
      const pickerSearch=get('settings-model-picker-search'),pickerList=get('settings-model-picker-list');
      const configBox=get('settings-provider-config');
      if(!primaryEl||!extEl||!addBtn||!picker||!pickerSearch||!pickerList||!configBox)return;
      const closePicker=()=>{picker.hidden=true;addBtn.setAttribute('aria-expanded','false');};
      const notifyChanged=()=>window.dispatchEvent(new CustomEvent('workbench-providers-changed'));

      async function selectModel(id){
        try{
          const r=await fetch('/api/ai/providers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'select',id})});
          const data=await r.json();
          if(!r.ok)throw Error(data.error||'切换失败');
          mState={...mState,activeId:data.activeId||'default',items:Array.isArray(data.items)?data.items:mState.items};
          closePicker();
          renderModelSections();
          get('settings-check-ai')?.click();
          notifyChanged();
        }catch(_){}
      }

      async function deleteModel(id){
        try{
          const r=await fetch('/api/ai/providers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',id})});
          if(!r.ok)return;
          await loadModelState();
          get('settings-check-ai')?.click();
          notifyChanged();
        }catch(_){}
      }

      function openConfig(opts={}){
        closePicker();
        const presets=mState.presets||modelFallbackPresets;
        const item=opts.itemId?(mState.items||[]).find(x=>x.id===opts.itemId):null;
        const pKey=item?.preset||opts.preset||'openai';
        const p=presets[pKey]||modelFallbackPresets.custom;
        configBox.hidden=false;
        configBox.innerHTML=`
          <div class="model-config-header">
            <div><h5>${item?'编辑已接入模型':'接入外部大模型'}</h5><p>支持 ChatGPT、Claude、Gemini、DeepSeek、Moonshot 与任意 OpenAI 兼容或本地服务接口，密钥仅保存在本机。</p></div>
            <button type="button" class="button small" id="smp-cancel">收起</button>
          </div>
          <form id="smp-form" class="form-stack model-provider-form">
            <div class="model-preset-bar"><span>快速预设：</span>${Object.entries(presets).map(([k,v])=>`<button type="button" class="button small${k===pKey?' is-picked':''}" data-smp-preset="${escape(k)}">${escape(v.label)}</button>`).join('')}</div>
            <input type="hidden" name="id" value="${escape(item?.id||'')}">
            <input type="hidden" name="preset" value="${escape(pKey)}">
            <div class="form-row">
              <label>显示名称<input name="label" required maxlength="60" value="${escape(item?.label||p.label||'')}" placeholder="如：ChatGPT / 本地 Ollama"></label>
              <label>接口协议<select name="api"><option value="openai">OpenAI 兼容格式</option><option value="anthropic">Anthropic (Claude 原生)</option></select></label>
            </div>
            <label>接口地址（Base URL 或完整端点）<input name="url" required value="${escape(item?.url||p.url||'')}" placeholder="https://api.openai.com/v1/chat/completions 或 http://127.0.0.1:11434/v1/chat/completions"></label>
            <div class="form-row">
              <label>模型名称（Model ID）<input name="model" required list="smp-model-list" value="${escape(item?.model||opts.model||p.defaultModel||'')}" placeholder="如 gpt-4o / claude-sonnet-4-5 / gemini-2.5-pro"><datalist id="smp-model-list">${Object.values(presets).flatMap(x=>x.models||[]).map(m=>`<option value="${escape(m)}">`).join('')}</datalist></label>
              <label>API Key<input name="key" type="password" autocomplete="off" placeholder="${item?'编辑留空则沿用原密钥':'sk-... / AIza...（本地无鉴权接口可填 local）'}"></label>
            </div>
            <p id="smp-status" class="search-note" role="status"></p>
            <div class="dialog-actions">
              <button type="button" class="button" id="smp-test">测试连接</button>
              <button type="submit" class="button primary" id="smp-save">保存并启用</button>
            </div>
          </form>`;
        const form=get('smp-form'),statusEl=get('smp-status');
        form.elements.api.value=item?.api||p.api||'openai';
        get('smp-cancel').onclick=()=>{configBox.hidden=true;configBox.innerHTML='';};
        configBox.querySelectorAll('[data-smp-preset]').forEach(btn=>btn.onclick=()=>{
          const k=btn.dataset.smpPreset,np=presets[k]||modelFallbackPresets.custom;
          configBox.querySelectorAll('[data-smp-preset]').forEach(b=>b.classList.toggle('is-picked',b===btn));
          form.elements.id.value='';
          form.elements.preset.value=k;
          form.elements.label.value=np.label||'';
          form.elements.api.value=np.api||'openai';
          form.elements.url.value=np.url||'';
          form.elements.model.value=np.defaultModel||'';
          form.elements.key.value='';
          statusEl.textContent='';
        });
        get('smp-test').onclick=async()=>{
          const payload=Object.fromEntries(new FormData(form));
          statusEl.textContent='正在测试模型连接…';
          try{
            const r=await fetch('/api/ai/providers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'test',...payload})});
            const data=await r.json();
            if(!r.ok||!data.ok)throw Error(data.error||'连接测试失败');
            statusEl.textContent=`连接成功（耗时 ${data.latencyMs} ms）。`;
          }catch(err){statusEl.textContent='测试失败：'+(err.message||'请检查地址、模型名和密钥');}
        };
        form.onsubmit=async event=>{
          event.preventDefault();
          const payload=Object.fromEntries(new FormData(form));
          statusEl.textContent='正在保存…';
          try{
            const r=await fetch('/api/ai/providers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save',makeActive:true,...payload})});
            const data=await r.json();
            if(!r.ok||data.error)throw Error(data.error||'保存失败');
            await loadModelState();
            get('settings-check-ai')?.click();
            notifyChanged();
            configBox.hidden=true;
            configBox.innerHTML='';
          }catch(err){statusEl.textContent=err.message||'保存失败';}
        };
        configBox.scrollIntoView({block:'nearest'});
      }

      function renderPicker(){
        const q=pickerSearch.value.trim().toLowerCase();
        const presets=mState.presets||modelFallbackPresets;
        const items=mState.items||[];
        const activeId=mState.activeId||'default';
        const match=(...fields)=>!q||fields.some(v=>String(v||'').toLowerCase().includes(q));
        const localRows=[];
        if(match('工作台默认对话模型','本地已有模型','default','本机服务')){
          localRows.push(`<button type="button" class="model-picker-item${activeId==='default'?' is-selected':''}" data-pick-select="default">
            <span class="model-icon is-local">${providerGlyph('local')}</span>
            <span class="model-picker-item-body"><strong>工作台默认对话模型</strong><small>本机内置服务 · 日常对话与写作默认</small></span>
            <span class="model-badge model-badge-local">本地已有模型</span>
          </button>`);
        }
        for(const item of items.filter(x=>x.isLocal)){
          if(!match(item.label,item.model,item.url,'本地已有模型'))continue;
          localRows.push(`<button type="button" class="model-picker-item${activeId===item.id?' is-selected':''}" data-pick-select="${escape(item.id)}">
            <span class="model-icon is-local">${providerGlyph(item.preset||'custom')}</span>
            <span class="model-picker-item-body"><strong>${escape(item.label)}</strong><small>${escape(item.model)}</small></span>
            <span class="model-badge model-badge-local">本地已有模型</span>
          </button>`);
        }
        const extSaved=items.filter(x=>!x.isLocal&&match(x.label,x.model,x.preset)).map(item=>`
          <button type="button" class="model-picker-item${activeId===item.id?' is-selected':''}" data-pick-select="${escape(item.id)}">
            <span class="model-icon">${providerGlyph(item.preset||'custom')}</span>
            <span class="model-picker-item-body"><strong>${escape(item.label)}</strong><small>${escape(item.model)} · ${escape(item.keyMask)}</small></span>
            <span class="model-picker-status">${activeId===item.id?'当前使用':'点击启用'}</span>
          </button>`).join('');
        const providerRows=Object.entries(presets).map(([k,v])=>{
          if(!match(k,v.label,...(v.models||[])))return '';
          const count=items.filter(x=>x.preset===k).length;
          return `<button type="button" class="model-picker-item" data-pick-preset="${escape(k)}">
            <span class="model-icon">${providerGlyph(k)}</span>
            <span class="model-picker-item-body"><strong>${escape(v.label)}</strong><small>${escape((v.models||[]).slice(0,3).join(' · ')||'自定义 OpenAI 兼容或本地端口')}</small></span>
            <span class="model-picker-status${count?' is-connected':''}">${count?`已接入 ${count}`:'去接入 ›'}</span>
          </button>`;
        }).filter(Boolean).join('');

        let html='';
        if(localRows.length)html+=`<div class="model-picker-group"><div class="model-picker-heading">本地已有模型</div>${localRows.join('')}</div>`;
        if(extSaved)html+=`<div class="model-picker-group"><div class="model-picker-heading">已接入外部模型</div>${extSaved}</div>`;
        if(providerRows)html+=`<div class="model-picker-group"><div class="model-picker-heading">提供商（点击配置接入）</div>${providerRows}</div>`;
        pickerList.innerHTML=html||'<p class="model-picker-empty">没有找到匹配的模型或提供商</p>';
        pickerList.querySelectorAll('[data-pick-select]').forEach(btn=>btn.onclick=()=>selectModel(btn.dataset.pickSelect));
        pickerList.querySelectorAll('[data-pick-preset]').forEach(btn=>btn.onclick=()=>openConfig({preset:btn.dataset.pickPreset}));
      }

      function renderModelSections(){
        const items=mState.items||[];
        const activeId=mState.activeId||'default';
        const presets=mState.presets||modelFallbackPresets;
        const rows=[`
          <div class="model-row${activeId==='default'?' is-active':''}">
            <span class="model-icon is-local">${providerGlyph('local')}</span>
            <div class="model-row-body">
              <div class="model-row-title"><strong>工作台默认对话模型</strong><span class="model-badge model-badge-local">本地已有模型</span>${activeId==='default'?'<span class="model-badge model-badge-active">当前使用</span>':''}</div>
              <div class="model-row-meta">${mState.defaultConfigured?'工作台自带连接 · 已就绪':'未检测到本机环境变量密钥，可启用外部模型替代'}</div>
            </div>
            <div class="model-row-actions">
              ${activeId==='default'?'':`<button type="button" class="button small" data-ms-use="default">设为当前</button>`}
            </div>
          </div>`];
        for(const item of items){
          const isCurrent=activeId===item.id;
          rows.push(`
            <div class="model-row${isCurrent?' is-active':''}">
              <span class="model-icon${item.isLocal?' is-local':''}">${providerGlyph(item.preset||'custom')}</span>
              <div class="model-row-body">
                <div class="model-row-title"><strong>${escape(item.label)}</strong>${item.isLocal?'<span class="model-badge model-badge-local">本地已有模型</span>':''}${isCurrent?'<span class="model-badge model-badge-active">当前使用</span>':''}</div>
                <div class="model-row-meta">${escape(item.model)} · ${item.api==='anthropic'?'Anthropic 原生':'OpenAI 兼容'} · ${escape(item.keyMask)}</div>
              </div>
              <div class="model-row-actions">
                ${isCurrent?'':`<button type="button" class="button small" data-ms-use="${escape(item.id)}">启用</button>`}
                <button type="button" class="button small" data-ms-edit="${escape(item.id)}">编辑</button>
                <button type="button" class="text-button small" data-ms-del="${escape(item.id)}">删除</button>
              </div>
            </div>`);
        }
        primaryEl.innerHTML=rows.join('');
        primaryEl.querySelectorAll('[data-ms-use]').forEach(btn=>btn.onclick=()=>selectModel(btn.dataset.msUse));
        primaryEl.querySelectorAll('[data-ms-edit]').forEach(btn=>btn.onclick=()=>openConfig({itemId:btn.dataset.msEdit}));
        primaryEl.querySelectorAll('[data-ms-del]').forEach(btn=>btn.onclick=()=>deleteModel(btn.dataset.msDel));

        extEl.innerHTML=Object.entries(presets).map(([k,v])=>{
          const matched=items.filter(x=>x.preset===k);
          const connected=matched.length>0;
          return `<div class="model-row provider-row">
            <span class="model-icon">${providerGlyph(k)}</span>
            <div class="model-row-body">
              <div class="model-row-title"><strong>${escape(v.label)}</strong>${connected?`<span class="model-badge model-badge-active">已接入 ${matched.length}</span>`:''}</div>
              <div class="model-row-meta">${connected?escape(matched.map(x=>x.model).join(' · ')):'支持接入官方 API Key 或自定义代理地址'}</div>
            </div>
            <div class="model-row-actions">
              <button type="button" class="button small model-provider-chevron" data-ms-provider="${escape(k)}">${connected?'管理 ›':'配置 ›'}</button>
            </div>
          </div>`;
        }).join('');
        extEl.querySelectorAll('[data-ms-provider]').forEach(btn=>btn.onclick=()=>{
          const k=btn.dataset.msProvider;
          const existing=items.find(x=>x.preset===k);
          openConfig(existing?{itemId:existing.id}:{preset:k});
        });
        if(!picker.hidden)renderPicker();
      }

      async function loadModelState(){
        try{
          const r=await fetch('/api/ai/providers',{cache:'no-store'});
          if(!r.ok)throw Error();
          const data=await r.json();
          mState={
            activeId:data.activeId||'default',
            defaultConfigured:Boolean(data.defaultConfigured),
            items:Array.isArray(data.items)?data.items:[],
            presets:data.presets||modelFallbackPresets,
          };
        }catch(_){}
        renderModelSections();
      }

      addBtn.onclick=event=>{
        event.stopPropagation();
        const nextHidden=!picker.hidden;
        picker.hidden=nextHidden;
        addBtn.setAttribute('aria-expanded',String(!nextHidden));
        if(!nextHidden){
          pickerSearch.value='';
          renderPicker();
          pickerSearch.focus({preventScroll:true});
        }
      };
      pickerSearch.oninput=renderPicker;
      picker.onclick=event=>event.stopPropagation();
      const centerRoot=document.querySelector('.settings-center');
      if(centerRoot)centerRoot.addEventListener('click',()=>{if(!picker.hidden)closePicker();});
      renderModelSections();
      loadModelState();
    }

    if(localAiSettings)initModelSettings();
    const ab=window.ZhixuAutoBackup;
    const abState=get('settings-autobackup-state');
    const paintAutoBackup=()=>{
      if(!ab||!abState){if(abState)abState.textContent='自动备份模块不可用';return}
      const c=ab.get();
      abState.textContent=c.enabled?`已开启 · 每 ${c.intervalMinutes} 分钟 · 最多保留 ${c.keepCount} 份`:'已关闭';
      const toggle=get('settings-toggle-autobackup');if(toggle)toggle.textContent=c.enabled?'关闭自动备份':'开启自动备份';
    };
    paintAutoBackup();
    if(ab){const toggle=get('settings-toggle-autobackup');if(toggle)toggle.onclick=()=>{ab.set({enabled:!ab.get().enabled});paintAutoBackup()}}
    for(const id of ['open-history','project-format','check-terms'])get('settings-'+id).disabled=!project;
    window.workbenchIntegrations.bindDeepLCard();

    function initSourceRegistrySettings(){
      const listEl=get('settings-sources-list'),summaryEl=get('settings-sources-summary'),statusEl=get('settings-sources-status');
      const refreshBtn=get('settings-sources-refresh'),verifyAllBtn=get('settings-sources-verify-all');
      if(!listEl||!summaryEl||!statusEl)return;

      let sourcesData=[];
      const reportByKey=new Map();

      function badgeFor(src){
        if(!src.enabled)return {text:'已停用',cls:'model-badge-local'};
        if(src.verificationStatus==='verified')return {text:'已通过真实性验证',cls:'model-badge-active'};
        if(src.verificationStatus==='failed')return {text:'真实性验证未通过',cls:'model-badge-local'};
        return {text:src.configured?'待验证真实性':'待配置凭据',cls:'model-badge-local'};
      }

      function renderSources(){
        const enabledList=sourcesData.filter(s=>s.enabled&&s.verifiable);
        const verifiedCount=enabledList.filter(s=>s.verificationStatus==='verified').length;
        summaryEl.textContent=`${verifiedCount} / ${enabledList.length} 已验证`;
        summaryEl.className=`model-badge ${verifiedCount&&verifiedCount===enabledList.length?'model-badge-active':'model-badge-local'}`;

        listEl.innerHTML=sourcesData.map(src=>{
          const badge=badgeFor(src);
          const report=reportByKey.get(src.key);
          const latestChecks=report?.checks||src.recentLogs?.[0]?.result?.checks||[];
          const latestSamples=report?.sampleTitles||src.recentLogs?.[0]?.result?.sampleTitles||[];
          const fieldsHtml=(src.credentialFields||[]).map(f=>{
            const masked=src.credentials?.[f.key]||'';
            const inputVal=f.secret?'':masked;
            const placeholder=f.secret?(masked?`已配置：${masked}（留空保持不变）`:f.placeholder):f.placeholder;
            return `<label style="display:grid;gap:4px;font-size:12px;"><span>${escape(f.label)}</span><input type="${f.secret?'password':'text'}" data-source-cred="${escape(src.key)}" data-cred-key="${escape(f.key)}" data-secret="${f.secret?'1':'0'}" value="${escape(inputVal)}" placeholder="${escape(placeholder)}" autocomplete="off" spellcheck="false"></label>`;
          }).join('');
          const checksHtml=latestChecks.length
            ? `<details style="margin-top:6px;"${report?' open':''}><summary style="font-size:12px;cursor:pointer;">真实性核验明细（${latestChecks.filter(c=>c.passed).length}/${latestChecks.length} 项通过）</summary><ul style="margin:6px 0 0 18px;font-size:12px;line-height:1.5;">${latestChecks.map(c=>`<li>${c.passed?'✅':'❌'} <strong>${escape(c.name)}</strong>：${escape(c.detail)}</li>`).join('')}</ul>${latestSamples.length?`<p class="settings-hint" style="margin-top:4px;">抽检样本：${latestSamples.map(s=>escape(s.title)+(s.doi?` (${escape(s.doi)})`:'')).join('；')}</p>`:''}</details>`
            : '';
          return `<div class="connection-card" data-source-card="${escape(src.key)}" style="padding:12px;">
            <div class="connection-heading" style="gap:8px;align-items:flex-start;">
              <div>
                <strong>${escape(src.name)}</strong>
                <span class="model-badge ${badge.cls}" style="margin-left:6px;">${escape(badge.text)}</span>
                <p class="settings-hint" style="margin:4px 0 0;">${escape(src.category)} · ${escape(src.rateLimitNote)}</p>
                <p class="settings-hint" style="margin:2px 0 0;">接口：<code>${escape(src.apiBase)}</code>${src.lastVerifiedAt?` · 最近验证：${escape(formatTime(src.lastVerifiedAt))}`:''}</p>
                ${src.verificationSummary?`<p class="settings-hint" style="margin:4px 0 0;">${escape(src.verificationSummary)}</p>`:''}
              </div>
              <label class="settings-checkbox" style="white-space:nowrap;"><input type="checkbox" data-source-enable="${escape(src.key)}" ${src.enabled?'checked':''}> 启用</label>
            </div>
            ${fieldsHtml?`<div style="display:grid;gap:6px;margin-top:8px;">${fieldsHtml}</div>`:''}
            <div class="connection-actions" style="margin-top:8px;">
              ${(fieldsHtml||true)?`<button type="button" class="button small" data-source-save="${escape(src.key)}">保存配置</button>`:''}
              ${src.verifiable?`<button type="button" class="button small primary" data-source-verify="${escape(src.key)}">验证真实性</button>`:''}
            </div>
            ${checksHtml}
          </div>`;
        }).join('');

        listEl.querySelectorAll('[data-source-save]').forEach(btn=>btn.onclick=async()=>{
          const key=btn.dataset.sourceSave;
          const card=listEl.querySelector(`[data-source-card="${key}"]`);
          const enabled=Boolean(card?.querySelector(`[data-source-enable="${key}"]`)?.checked);
          const credentials={};
          card?.querySelectorAll(`[data-source-cred="${key}"]`).forEach(input=>{
            const val=input.value.trim();
            if(input.dataset.secret==='1'&&!val)return;
            credentials[input.dataset.credKey]=val;
          });
          btn.disabled=true;
          statusEl.textContent=`正在保存 ${key} 配置…`;
          try{
            const resp=await fetch('/api/sources/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceKey:key,enabled,credentials})});
            const data=await resp.json();
            if(!resp.ok||!data.ok)throw Error(data.error?.message||'保存失败');
            sourcesData=data.sources||sourcesData;
            renderSources();
            statusEl.textContent=`已保存 ${key} 配置。`;
          }catch(err){
            statusEl.textContent='保存配置失败：'+(err?.message||'未知错误');
          }finally{btn.disabled=false;}
        });

        listEl.querySelectorAll('[data-source-verify]').forEach(btn=>btn.onclick=async()=>{
          const key=btn.dataset.sourceVerify;
          btn.disabled=true;
          statusEl.textContent=`正在对 ${key} 执行真实性探针核验…`;
          try{
            const resp=await fetch('/api/sources/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceKey:key})});
            const data=await resp.json();
            if(!resp.ok||!data.ok)throw Error(data.error?.message||'验证请求失败');
            if(data.report?.result)reportByKey.set(key,data.report.result);
            sourcesData=data.sources||sourcesData;
            renderSources();
            const r=data.report?.result;
            statusEl.textContent=r?(r.passed?`✅ ${r.name} 通过真实性验证：${r.summary}`:`❌ ${r.name} 验证未通过：${r.summary}`):'验证完成。';
          }catch(err){
            statusEl.textContent='验证失败：'+(err?.message||'网络或服务错误');
          }finally{btn.disabled=false;}
        });
      }

      async function loadSources(){
        if(location.protocol==='file:'){
          summaryEl.textContent='本地文件模式';
          statusEl.textContent='请通过工作台服务（http://127.0.0.1:8766/）访问以管理数据源。';
          return;
        }
        statusEl.textContent='正在读取数据源状态…';
        try{
          const resp=await fetch('/api/sources/status',{cache:'no-store'});
          const data=await resp.json();
          if(!resp.ok||!data.ok)throw Error(data.error?.message||'读取失败');
          sourcesData=data.sources||[];
          renderSources();
          statusEl.textContent='';
        }catch(err){
          summaryEl.textContent='连接异常';
          statusEl.textContent='无法读取数据源配置：'+(err?.message||'请检查工作台后端服务');
        }
      }

      refreshBtn.onclick=loadSources;
      verifyAllBtn.onclick=async()=>{
        verifyAllBtn.disabled=true;
        statusEl.textContent='正在对所有已启用数据源逐一发起真实性探针校验，请稍候…';
        try{
          const resp=await fetch('/api/sources/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceKey:'all'})});
          const data=await resp.json();
          if(!resp.ok||!data.ok)throw Error(data.error?.message||'批量验证失败');
          for(const r of data.report?.results||[])reportByKey.set(r.sourceKey,r);
          sourcesData=data.sources||sourcesData;
          renderSources();
          statusEl.textContent=`批量验证完成：${data.report?.passedCount||0} / ${data.report?.total||0} 个数据源通过真实性校验。`;
        }catch(err){
          statusEl.textContent='批量验证失败：'+(err?.message||'未知错误');
        }finally{verifyAllBtn.disabled=false;}
      };
      loadSources();
    }
    initSourceRegistrySettings();
    const statusChecks=localAiSettings?[
      ['ai','/api/ai/status',data=>data.configured?['已配置（未验证）','configured']:['未配置','unavailable'],'服务不可用']
    ]:[];
    for(const [name,url,describe,error] of statusChecks){
      const field=get(`settings-${name}-status`),trigger=get('settings-check-'+name);
      trigger.onclick=async()=>{
        trigger.disabled=true;field.textContent='正在检查…';field.dataset.state='checking';
        try {
          const response=await fetch(url,{cache:'no-store'}),data=await response.json();
          if(!response.ok||data.ok===false)throw Error();
          [field.textContent,field.dataset.state]=describe(data);
        } catch(_){field.textContent=location.protocol==='file:'?'请通过本地服务打开工作台':error;field.dataset.state='unavailable'}
        finally{trigger.disabled=false}
      };
      trigger.onclick();
    }

    const fields=[...document.querySelectorAll('.settings-center [data-preference]')];
    function paintPreferences(){
      const data=displayPreferences(app.preferences());
      for(const field of fields){
        const value=data[field.dataset.preference];
        if(field.type==='checkbox')field.checked=value===true;
        else field.value=value;
      }
    }
    fields.forEach(field=>field.onchange=()=>{
      const name=field.dataset.preference,value=field.type==='checkbox'?field.checked:field.value;
      const next={...app.preferences(),[name]:value};
      if(name==='fontSize')next.fontSizeVersion=2;
      if(!app.setPreferences(next))paintPreferences();
    });
    get('settings-reset-appearance').onclick=()=>{
      const {fontSize,lineHeight,paper,font}=defaults;
      app.setPreferences({...app.preferences(),fontSize,lineHeight,paper,font,fontSizeVersion:2});paintPreferences();
    };
    paintPreferences();

    const form=get('settings-term-form'),termList=get('settings-term-list'),termStatus=get('settings-term-status');
    function paintTerms(){
      const scope=form.elements.scope.value,terms=app.terms(scope);
      termList.innerHTML=terms.map((item,index)=>`<li><span><strong>${escape(item.term)}</strong>${item.aliases.length?`<small>${escape(item.aliases.join('、'))}</small>`:''}</span><button type="button" class="button small" data-term-index="${index}" aria-label="删除 ${escape(item.term)}">删除</button></li>`).join('');
      termList.querySelectorAll('[data-term-index]').forEach(control=>control.onclick=()=>{
        if(app.setTerms(scope,terms.filter((_,index)=>index!==Number(control.dataset.termIndex))))paintTerms();
      });
    }
    form.elements.scope.onchange=paintTerms;
    form.onsubmit=event=>{
      event.preventDefault();
      const {scope,term,aliases}=Object.fromEntries(new FormData(form)),name=term.trim();
      if(!name)return;
      const items=app.terms(scope);
      if(items.some(item=>item.term.toLowerCase()===name.toLowerCase())){termStatus.textContent='这个范围已有该术语。';return}
      const variants=[...new Set(aliases.split(/[,，、]+/).map(item=>item.trim()).filter(item=>item&&item!==name))];
      if(app.setTerms(scope,[...items,{term:name,aliases:variants}])){form.elements.term.value='';form.elements.aliases.value='';termStatus.textContent='已添加术语。';paintTerms()}
    };
    get('settings-check-terms').onclick=()=>{
      const global=app.terms('global'),local=app.terms('document');
      const matches=findTermAliases([app.documentText()],global,local).map(({alias,term})=>alias+' → '+term);
      termStatus.textContent=matches.length?matches.join(' · '):global.length||local.length?'未发现已登记的其他写法。':'先添加需要检查的术语和其他写法。';
    };
    paintTerms();

    const templates=get('settings-templates');
    const tplList=window.workbenchTemplates?.list?window.workbenchTemplates.list():app.templates();
    templates.innerHTML=`<div class="connection-actions" style="margin-bottom:8px"><button type="button" class="button small primary" id="settings-open-tpl-library">＋ 收录高校模板 / 管理模板库</button></div>`+tplList.map((item,index)=>`<details><summary>${escape(item.name)} · ${escape(item.university||'通用（不限高校）')} · ${escape(item.category||'其他模板')}</summary><p>${escape(item.desc||'')}</p><p>${escape((item.headings||[]).slice(0,7).map(heading=>typeof heading==='string'?heading:heading?.sub||heading?.sub3||'').filter(Boolean).join('、'))}</p><button type="button" class="button small" data-template-index="${index}">与初稿对照</button></details>`).join('');
    get('settings-open-tpl-library')?.addEventListener('click',()=>{document.getElementById('dialog')?.close();window.workbenchOpenTemplateLibrary?.();});
    templates.querySelectorAll('[data-template-index]').forEach(control=>control.onclick=()=>{
      const item=tplList[Number(control.dataset.templateIndex)];
      if(window.workbenchTemplates?.list&&item?.id){
        const idx=app.templates().findIndex(t=>t.id===item.id);
        if(idx>=0)app.useTemplate(idx);
        else{document.getElementById('dialog')?.close();window.workbenchOpenTemplateLibrary?.();}
      }else app.useTemplate(Number(control.dataset.templateIndex));
    });

    function renderLogs(){
      const filter=get('settings-log-filter').value;
      const visible=entries.filter(item=>filter==='all'||(filter==='failure'&&item.result==='失败')||(filter==='update'&&item.action==='工作台更新')||(filter==='backup'&&/备份|恢复/.test(item.action)));
      get('settings-log-list').innerHTML=visible.length?visible.map(item=>`<div><time>${escape(formatTime(item.time))}</time><span><strong>${escape(item.action)}</strong><small>${escape(item.detail)}</small></span><span>${escape(item.result)}</span></div>`).join(''):'<p>暂无符合条件的操作。</p>';
    }
    get('settings-log-filter').onchange=renderLogs;
    get('settings-export-logs').onclick=()=>download(entries,'知序操作日志.json');
    renderLogs();
    show(initial);
    get('dialog-title').focus({preventScroll:true});
  }
  function findTermAliases(texts, globalTerms = [], projectTerms = []){
    const terms=new Map([...globalTerms,...projectTerms].map(item=>[item.term,item]));
    return [...terms.values()].flatMap(({term,aliases})=>(aliases||[]).flatMap(alias=>{
      if(!alias||alias===term)return [];
      const literal=alias.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      const english=/^[\x00-\x7F]+$/.test(alias)
        ? new RegExp('(?:^|[^A-Za-z0-9])'+literal+'(?:$|[^A-Za-z0-9])','i') : null;
      const index=texts.findIndex(text=>english ? english.test(text) : text.includes(alias));
      return index<0?[]:[{term,alias,index}];
    }));
  }
  window.workbenchSettings={open,applyPreferences,findTermAliases};
})();
