(() => {
  'use strict';

  const heading = /^H[1-6]$/;
  const titleKey = title => title.normalize('NFKC').toLowerCase()
    .replace(/^\s*(?:第[一二三四五六七八九十百\d]+[章节篇部]|\d+(?:\.\d+)*[.、\s]+|[一二三四五六七八九十]+[、.]|\([一二三四五六七八九十\d]+\))\s*/,'')
    .replace(/[\s:：]/g,'');
  const nameGroups = [
    ['摘要','abstract'], ['引言','绪论','前言','introduction'],
    ['方法','研究方法','materialsandmethods','methods'],
    ['结果','研究结果','results'], ['讨论','结果讨论','discussion'],
    ['结论','研究结论','结语','conclusion'],
  ];

  function splitDraft(draft) {
    const nodes=[...draft.childNodes];
    const headings=nodes.filter(node=>heading.test(node.tagName));
    if(!headings.length)return {lead:[],sections:[{title:'未分节正文',body:nodes}]};
    const level=Math.min(...headings.map(node=>Number(node.tagName[1])));
    const lead=[],sections=[];
    let body=lead;
    for(const node of nodes){
      if(node.tagName===`H${level}`){
        const section={title:node.textContent.trim()||'未命名小节',heading:node,body:[]};
        sections.push(section);
        body=section.body;
      }else body.push(node);
    }
    if(lead.some(node=>node.textContent.trim()))sections.unshift({title:'标题前的正文',body:lead.splice(0)});
    return {lead,sections};
  }

  function templateSections(template) {
    const sections=[];
    for(const item of template.headings){
      if(typeof item==='string')sections.push({title:item,children:[]});
      else if(item&&item.sub)sections.at(-1)?.children.push({title:item.sub,children:[]});
      else if(item&&item.sub3)sections.at(-1)?.children.at(-1)?.children.push(item.sub3);
    }
    return sections;
  }

  function matchSections(targets,sections) {
    const used=new Set();
    return targets.map(target=>{
      const key=titleKey(target.title);
      const keys=nameGroups.find(group=>group.includes(key))||[key];
      const available=sections.map((section,index)=>({key:titleKey(section.title),index})).filter(item=>!used.has(item.index));
      const exact=available.filter(item=>item.key===key);
      const matches=exact.length?exact:available.filter(item=>keys.includes(item.key));
      if(matches.length!==1)return -1;
      used.add(matches[0].index);
      return matches[0].index;
    });
  }

  function missingChildren(target,section) {
    const originals=new Set((section?.body||[]).filter(node=>heading.test(node.tagName)).map(node=>titleKey(node.textContent)));
    const gaps=[];
    for(const sub of target.children){
      const hasSub=originals.has(titleKey(sub.title));
      if(!hasSub)gaps.push(sub.title);
      for(const sub3 of sub.children){
        if(!originals.has(titleKey(sub3)))gaps.push(hasSub?sub3:`${sub.title} / ${sub3}`);
      }
    }
    return gaps;
  }

  function renderDraft(lead,sections,targets,mapping,{withParagraphStubs=false}={}) {
    const copy=document.createElement('div');
    const clone=nodes=>nodes.forEach(node=>copy.append(node.cloneNode(true)));
    const addHeading=(level,title)=>{
      const node=document.createElement(level);
      node.textContent=title;
      copy.append(node);
      if(withParagraphStubs){
        const p=document.createElement('p');
        p.append(document.createElement('br'));
        copy.append(p);
      }
      return node;
    };
    function appendSectionBody(section,target){
      if(!section)return new Set();
      const originals=new Set((section.body||[]).filter(node=>heading.test(node.tagName)).map(node=>titleKey(node.textContent)));
      const subMap=new Map((target?.children||[]).map(sub=>[titleKey(sub.title),sub]));
      const insertedSub3=new Set();
      const originalLevel=Number(section.heading?.tagName[1]);
      for(let i=0;i<section.body.length;i++){
        const node=section.body[i];
        if(!originalLevel||!heading.test(node.tagName)){clone([node]);continue;}
        const level=Math.min(6,2+Number(node.tagName[1])-originalLevel);
        const title=document.createElement(`h${level}`);
        title.append(...[...node.childNodes].map(child=>child.cloneNode(true)));
        copy.append(title);
        const matchedSub=subMap.get(titleKey(node.textContent));
        if(matchedSub&&matchedSub.children.length){
          const hasContentNext=section.body[i+1]&&!heading.test(section.body[i+1].tagName);
          if(!hasContentNext){
            for(const sub3 of matchedSub.children){
              if(!originals.has(titleKey(sub3))){
                addHeading('h4',sub3);
                insertedSub3.add(`${titleKey(matchedSub.title)}::${titleKey(sub3)}`);
              }
            }
          }else{
            let j=i+1;
            while(j<section.body.length&&!heading.test(section.body[j].tagName)){
              clone([section.body[j]]);
              j++;
            }
            i=j-1;
            for(const sub3 of matchedSub.children){
              if(!originals.has(titleKey(sub3))){
                addHeading('h4',sub3);
                insertedSub3.add(`${titleKey(matchedSub.title)}::${titleKey(sub3)}`);
              }
            }
          }
        }
      }
      return insertedSub3;
    }
    clone(lead);
    targets.forEach((target,index)=>{
      const section=sections[mapping[index]];
      const originals=new Set((section?.body||[]).filter(node=>heading.test(node.tagName)).map(node=>titleKey(node.textContent)));
      const title=addHeading('h2',target.title);
      if(section?.heading)title.append(...[...section.heading.querySelectorAll('[data-cite]')].map(cite=>cite.cloneNode(true)));
      const insertedSub3=appendSectionBody(section,target);
      for(const sub of target.children){
        if(!originals.has(titleKey(sub.title))){
          addHeading('h3',sub.title);
          sub.children.forEach(sub3=>addHeading('h4',sub3));
        }else{
          for(const sub3 of sub.children){
            const key=`${titleKey(sub.title)}::${titleKey(sub3)}`;
            if(!originals.has(titleKey(sub3))&&!insertedSub3.has(key))addHeading('h4',sub3);
          }
        }
      }
    });
    sections.forEach((section,index)=>{
      if(mapping.includes(index))return;
      if(section.heading){
        const title=document.createElement('h2');
        title.append(...[...section.heading.childNodes].map(node=>node.cloneNode(true)));
        copy.append(title);
      }
      appendSectionBody(section);
    });
    return copy;
  }

  function formatHeadingsText(headings = []) {
    return (headings || []).map(item => typeof item === 'string' ? item : item?.sub ? `  ${item.sub}` : item?.sub3 ? `    ${item.sub3}` : '').filter(Boolean).join('\n');
  }

  function parseHeadingsText(text = '') {
    const headings = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const md = raw.match(/^\s*(#{1,6})\s+(.+)$/);
      if (md) {
        const lvl = Math.min(3, md[1].length);
        const label = md[2].trim();
        if (lvl === 1) headings.push(label);
        else if (lvl === 2) { if (!headings.length) headings.push('正文'); headings.push({ sub: label }); }
        else { if (!headings.length) headings.push('正文'); if (typeof headings.at(-1) === 'string') headings.push({ sub: '主要内容' }); headings.push({ sub3: label }); }
        continue;
      }
      const indent = raw.match(/^([ \t]*)/)?.[1].replace(/\t/g, '  ').length || 0;
      if (indent >= 4) {
        if (!headings.length) headings.push('正文');
        if (typeof headings.at(-1) === 'string') headings.push({ sub: '主要内容' });
        headings.push({ sub3: cleaned });
      } else if (indent >= 2) {
        if (!headings.length) headings.push('正文');
        headings.push({ sub: cleaned });
      } else {
        headings.push(cleaned);
      }
    }
    return headings;
  }

  function groupOptionsByUniv(list, escape, selectedId) {
    const byUniv = new Map();
    for (const tpl of list) {
      const univ = tpl.university || '通用（不限高校）';
      if (!byUniv.has(univ)) byUniv.set(univ, []);
      byUniv.get(univ).push(tpl);
    }
    return [...byUniv.entries()].map(([univ, items]) => `<optgroup label="${escape(univ)}">${items.map(t => `<option value="${escape(t.id)}" ${t.id === selectedId ? 'selected' : ''}>${escape(t.name)}${t.category ? ` · ${escape(t.category)}` : ''}</option>`).join('')}</optgroup>`).join('');
  }

  function open({draft,templates,templateId,categories=[],universities=[],escape,dialog,generate,applyToEditor,openLibrary}) {
    const {lead,sections}=splitDraft(draft);
    const univList=['',...new Set([...templates.map(t=>t.university||'通用（不限高校）'),...universities].filter(Boolean))];
    const catList=['',...new Set([...categories,...templates.map(t=>t.category).filter(Boolean)])];
    dialog(`<div class="manuscript-template"><h2>模板对照</h2>
      <p>核对各模板一/二/三级小节对应的初稿内容，可按归属高校与论文分类筛选，补全多级目录或导出 Word。</p>
      <div class="tpl-compare-filters">
        <label>归属高校<select id="tpl-compare-univ">${univList.map(u=>`<option value="${escape(u)}">${escape(u||'全部高校')}</option>`).join('')}</select></label>
        <label>论文分类<select id="tpl-compare-cat">${catList.map(c=>`<option value="${escape(c)}">${escape(c||'全部分类')}</option>`).join('')}</select></label>
        ${openLibrary?'<button type="button" class="button small" id="open-template-collector">＋ 收录/管理高校模板</button>':''}
      </div>
      <label class="template-picker">论文模板<select id="manuscript-template-choice">${groupOptionsByUniv(templates,escape,templateId)}</select></label>
      <div class="template-comparison" aria-label="模板与初稿小节" id="manuscript-template-comparison"></div>
      <p id="manuscript-template-unmatched" class="muted" role="status"></p>
      <p id="manuscript-template-status" role="status"></p>
      <div class="dialog-actions"><button type="button" class="button" data-close>返回初稿</button>${applyToEditor?'<button type="button" class="button" id="manuscript-template-apply">套用目录到正文</button>':''}<button type="button" class="button primary" id="manuscript-template-generate">生成 Word</button></div></div>`);
    const get=id=>document.getElementById(id);
    const picker=get('manuscript-template-choice'),comparison=get('manuscript-template-comparison');
    const univFilter=get('tpl-compare-univ'),catFilter=get('tpl-compare-cat');
    let targets=[],mapping=[];
    function filteredTemplates(){
      const u=univFilter?.value||'',c=catFilter?.value||'';
      return templates.filter(t=>(!u||(t.university||'通用（不限高校）')===u)&&(!c||t.category===c));
    }
    function update(){
      const controls=[...comparison.querySelectorAll('select')];
      controls.forEach((control,index)=>{
        [...control.options].forEach(option=>{
          const value=Number(option.value);
          option.disabled=value!==-1&&mapping.some((assigned,i)=>i!==index&&assigned===value);
        });
        control.value=String(mapping[index]);
        const section=sections[mapping[index]];
        const excerpt=(section?.body||[]).filter(node=>!heading.test(node.tagName)).map(node=>node.textContent.trim()).filter(Boolean).join(' ');
        const missing=missingChildren(targets[index],section);
        control.parentElement.querySelector('.template-excerpt').textContent=excerpt.length>90?`${excerpt.slice(0,90)}…`:excerpt;
        control.parentElement.querySelector('.template-gaps').textContent=missing.length?`待补多级小节：${missing.join('、')}`:'';
      });
      const unmatched=sections.filter((_,index)=>!mapping.includes(index));
      get('manuscript-template-unmatched').textContent=unmatched.length?`以下初稿内容将保留在模板章节之后：${unmatched.map(section=>section.title).join('、')}`:'';
    }
    function compare(){
      const tpl=templates.find(template=>template.id===picker.value);
      if(!tpl){comparison.innerHTML='<p class="muted">当前筛选条件下暂无模板。</p>';get('manuscript-template-unmatched').textContent='';return;}
      targets=templateSections(tpl);
      mapping=matchSections(targets,sections);
      comparison.innerHTML=`<div class="template-comparison-labels" aria-hidden="true"><strong>模板小节</strong><strong>对应的初稿内容</strong></div>`+targets.map((target,index)=>`
        <div class="template-comparison-row">
          <label for="template-section-${index}">${escape(target.title)}</label>
          <div><select id="template-section-${index}" aria-label="${escape(target.title)}对应的初稿内容">
            <option value="-1">待补正文</option>${sections.map((section,i)=>`<option value="${i}">${escape(section.title)}</option>`).join('')}
          </select><small class="template-excerpt"></small><small class="template-gaps"></small></div>
        </div>`).join('');
      comparison.querySelectorAll('select').forEach((control,index)=>{
        control.onchange=()=>{mapping[index]=Number(control.value);update();};
      });
      get('manuscript-template-status').textContent='';
      update();
    }
    function applyFilter(){
      const list=filteredTemplates();
      const current=list.some(t=>t.id===picker.value)?picker.value:(list[0]?.id||'');
      picker.innerHTML=list.length?groupOptionsByUniv(list,escape,current):'<option value="">无匹配模板</option>';
      if(current)picker.value=current;
      compare();
    }
    if(templates.some(template=>template.id===templateId))picker.value=templateId;
    picker.onchange=compare;
    if(univFilter)univFilter.onchange=applyFilter;
    if(catFilter)catFilter.onchange=applyFilter;
    if(openLibrary&&get('open-template-collector')){
      get('open-template-collector').onclick=()=>{openLibrary();};
    }
    if(applyToEditor&&get('manuscript-template-apply')){
      get('manuscript-template-apply').onclick=()=>{
        const template=templates.find(t=>t.id===picker.value);
        if(!template)return;
        const result=renderDraft(lead,sections,targets,mapping,{withParagraphStubs:true});
        const msg=applyToEditor(result,template);
        if(msg)get('manuscript-template-status').textContent=msg;
      };
    }
    get('manuscript-template-generate').onclick=()=>{
      const tpl=templates.find(t=>t.id===picker.value);
      if(!tpl)return;
      get('manuscript-template-status').textContent=generate(renderDraft(lead,sections,targets,mapping),tpl)||'已生成 Word 文件。';
    };
    compare();
  }

  function openTemplateLibrary({templates=[],categories=[],universities=[],activeTemplateId='',hasDraft=false,escape,dialog,toast,onSave,onDelete,onApply,parseDocx,parseText}) {
    let tab='list',editing=null,parsedLayout=null,parsedSummary='';
    const get=id=>document.getElementById(id);
    function render(){
      const allUnivs=[...new Set([...templates.map(t=>t.university||'通用（不限高校）'),...universities].filter(Boolean))];
      const allCats=[...new Set([...categories,...templates.map(t=>t.category).filter(Boolean)])];
      const univCounts=new Map();
      const catCounts=new Map();
      for(const t of templates){
        const u=t.university||'通用（不限高校）',c=t.category||'其他模板';
        univCounts.set(u,(univCounts.get(u)||0)+1);
        catCounts.set(c,(catCounts.get(c)||0)+1);
      }
      dialog(`<div class="tpl-library-dialog">
        <div class="tpl-lib-header">
          <div><h2>高校论文模板库</h2><p class="muted">收录用户提供的校级/期刊模板，按归属高校与论文分类精准管理，并自适应编辑器与 Word 导出排版。</p></div>
          <div class="tpl-tabs" role="tablist">
            <button type="button" id="tpl-tab-list" role="tab" aria-selected="${tab==='list'}">已收录模板库 (${templates.length})</button>
            <button type="button" id="tpl-tab-collect" role="tab" aria-selected="${tab==='collect'}">＋ 收录新模板</button>
          </div>
        </div>
        <div id="tpl-panel-list" ${tab==='list'?'':'hidden'}>
          <div class="tpl-filters">
            <label>归属高校<select id="tpl-lib-univ"><option value="">全部高校 (${templates.length})</option>${[...univCounts.entries()].map(([u,n])=>`<option value="${escape(u)}">${escape(u)} (${n})</option>`).join('')}</select></label>
            <label>论文分类<select id="tpl-lib-cat"><option value="">全部分类 (${templates.length})</option>${allCats.map(c=>`<option value="${escape(c)}">${escape(c)} (${catCounts.get(c)||0})</option>`).join('')}</select></label>
            <label>搜索模板<input type="search" id="tpl-lib-search" placeholder="输入高校、学院、名称或小节…"></label>
          </div>
          <div id="tpl-lib-list" class="tpl-lib-list"></div>
        </div>
        <form id="tpl-collect-form" ${tab==='collect'?'':'hidden'}>
          <div class="tpl-upload-drop">
            <div><strong>从文件自动识别与收录</strong><small>支持高校官方 .docx 模板（自动提取多级目录、字体/行距/页边距与归属高校）或 .md / .txt 大纲</small></div>
            <label class="button small">选择模板文件<input type="file" id="tpl-upload-file" accept=".docx,.md,.markdown,.txt" hidden></label>
          </div>
          <p id="tpl-parse-status" class="tpl-parse-status" role="status"></p>
          <div class="tpl-collect-grid">
            <label><span>模板名称 <em class="tpl-req">*</em></span><input id="tpl-form-name" required maxlength="80" placeholder="如：清华大学计算机系硕士学位论文"></label>
            <label><span>归属高校 <em class="tpl-req">*</em></span><input id="tpl-form-university" list="tpl-univ-datalist" required maxlength="50" placeholder="选择或输入精确高校名称"><datalist id="tpl-univ-datalist">${allUnivs.map(u=>`<option value="${escape(u)}"></option>`).join('')}</datalist></label>
            <label><span>归属学院/学部（可选）</span><input id="tpl-form-college" maxlength="50" placeholder="如：计算机科学与技术学院"></label>
            <label><span>论文分类 <em class="tpl-req">*</em></span><select id="tpl-form-category" required>${allCats.map(c=>`<option value="${escape(c)}">${escape(c)}</option>`).join('')}</select></label>
          </div>
          <label class="tpl-full-field"><span>模板说明（可选）</span><input id="tpl-form-desc" maxlength="160" placeholder="如：包含双盲审格式要求与学校参考文献规范"></label>
          <label class="tpl-full-field"><span>多级章节目录（每行一个标题；行首缩进 2 格为二级，4 格为三级）</span><textarea id="tpl-form-headings" rows="6" placeholder="摘要&#10;绪论&#10;  研究背景&#10;  研究意义&#10;    理论意义&#10;    实践意义"></textarea></label>
          <p id="tpl-layout-preview" class="muted"></p>
          <div class="dialog-actions">
            <button type="button" class="button" id="tpl-form-cancel">返回模板库</button>
            <button type="submit" class="button" id="tpl-form-save">收录到模板库</button>
            <button type="button" class="button primary" id="tpl-form-save-apply">收录并立即适配当前文稿</button>
          </div>
        </form>
      </div>`);

      const paintList=()=>{
        const u=get('tpl-lib-univ').value,c=get('tpl-lib-cat').value,q=get('tpl-lib-search').value.trim().toLowerCase();
        const filtered=templates.filter(t=>{
          if(u&&(t.university||'通用（不限高校）')!==u)return false;
          if(c&&t.category!==c)return false;
          if(!q)return true;
          const hay=[t.name,t.university,t.college,t.category,t.desc,...(t.headings||[]).map(h=>typeof h==='string'?h:h?.sub||h?.sub3||'')].join(' ').toLowerCase();
          return hay.includes(q);
        });
        const listEl=get('tpl-lib-list');
        if(!filtered.length){listEl.innerHTML='<p class="muted tpl-empty">没有符合当前高校/分类条件的模板，点击右上角「收录新模板」添加。</p>';return;}
        const grouped=new Map();
        for(const t of filtered){
          const univ=t.university||'通用（不限高校）';
          if(!grouped.has(univ))grouped.set(univ,[]);
          grouped.get(univ).push(t);
        }
        listEl.innerHTML=[...grouped.entries()].map(([univ,items])=>`
          <section class="tpl-univ-group" data-univ="${escape(univ)}">
            <h3 class="tpl-univ-heading"><span>${escape(univ)}</span><small>${items.length} 个模板</small></h3>
            <div class="tpl-cards">${items.map(t=>{
              const active=t.id===activeTemplateId;
              const isCustom=t.source==='custom';
              const hCount=(t.headings||[]).length;
              return `<article class="tpl-card ${active?'is-active':''}" data-tpl-id="${escape(t.id)}">
                <div class="tpl-card-head">
                  <strong>${escape(t.name)}</strong>
                  <div class="tpl-meta-badges">
                    <span class="tpl-badge tpl-badge-univ">${escape(t.university||'通用（不限高校）')}</span>
                    ${t.college?`<span class="tpl-badge tpl-badge-college">${escape(t.college)}</span>`:''}
                    <span class="tpl-badge tpl-badge-cat">${escape(t.category||'其他模板')}</span>
                    <span class="tpl-badge">${isCustom?'用户收录':'内置'}</span>
                    ${active?'<span class="tpl-badge tpl-badge-active">当前使用</span>':''}
                  </div>
                </div>
                <p class="tpl-card-desc">${escape(t.desc||'')}</p>
                <p class="tpl-card-spec">${hCount} 个章节节点 · ${t.levels||1} 级目录${t.layoutSummary?` · ${escape(t.layoutSummary)}`:''}</p>
                <div class="tpl-card-actions">
                  <button type="button" class="button small primary" data-tpl-apply="${escape(t.id)}">适配到当前文稿</button>
                  ${hasDraft?`<button type="button" class="button small" data-tpl-style="${escape(t.id)}">仅套用排版</button>`:''}
                  <button type="button" class="button small" data-tpl-edit="${escape(t.id)}">${isCustom?'编辑分类与结构':'基于此模板另存'}</button>
                  ${isCustom?`<button type="button" class="button small rw-danger-link" data-tpl-delete="${escape(t.id)}">删除</button>`:''}
                </div>
              </article>`;
            }).join('')}</div>
          </section>`).join('');
        listEl.querySelectorAll('[data-tpl-apply]').forEach(btn=>btn.onclick=()=>{
          const tpl=templates.find(t=>t.id===btn.dataset.tplApply);
          if(tpl)onApply(tpl,'full');
        });
        listEl.querySelectorAll('[data-tpl-style]').forEach(btn=>btn.onclick=()=>{
          const tpl=templates.find(t=>t.id===btn.dataset.tplStyle);
          if(tpl)onApply(tpl,'style');
        });
        listEl.querySelectorAll('[data-tpl-edit]').forEach(btn=>btn.onclick=()=>{
          const tpl=templates.find(t=>t.id===btn.dataset.tplEdit);
          if(!tpl)return;
          editing=tpl.source==='custom'?tpl:{...tpl,id:'',source:'custom',name:`${tpl.name}（副本）`};
          parsedLayout=tpl.layoutProfile||null;
          parsedSummary=tpl.layoutSummary||'';
          tab='collect';
          render();
        });
        listEl.querySelectorAll('[data-tpl-delete]').forEach(btn=>btn.onclick=()=>{
          const id=btn.dataset.tplDelete;
          templates=templates.filter(t=>t.id!==id);
          onDelete?.(id);
          paintList();
          get('tpl-tab-list').textContent=`已收录模板库 (${templates.length})`;
        });
      };

      const fillForm=(data)=>{
        if(!data)return;
        get('tpl-form-name').value=data.name||'';
        get('tpl-form-university').value=data.university||'通用（不限高校）';
        get('tpl-form-college').value=data.college||'';
        if(allCats.includes(data.category))get('tpl-form-category').value=data.category;
        get('tpl-form-desc').value=data.desc||'';
        get('tpl-form-headings').value=formatHeadingsText(data.headings||[]);
        parsedLayout=data.layoutProfile||parsedLayout;
        parsedSummary=data.layoutSummary||parsedSummary;
        get('tpl-layout-preview').textContent=parsedSummary?`提取的排版参数：${parsedSummary}`:'将使用默认通用排版或可另行在项目设置调整。';
      };

      get('tpl-tab-list').onclick=()=>{tab='list';editing=null;render();};
      get('tpl-tab-collect').onclick=()=>{tab='collect';editing=null;parsedLayout=null;parsedSummary='';render();};
      get('tpl-form-cancel').onclick=()=>{tab='list';editing=null;render();};
      get('tpl-lib-univ').onchange=paintList;
      get('tpl-lib-cat').onchange=paintList;
      get('tpl-lib-search').oninput=paintList;

      if(editing)fillForm(editing);

      const upload=get('tpl-upload-file');
      if(upload){
        upload.onchange=async()=>{
          const file=upload.files?.[0];
          if(!file)return;
          get('tpl-parse-status').textContent='正在解析模板目录与排版格式…';
          try{
            const parsed=/\.docx$/i.test(file.name)?await parseDocx(file):parseText(await file.text(),file.name);
            fillForm(parsed);
            get('tpl-parse-status').textContent=`已识别：高校「${parsed.university}」${parsed.college?` · 学院「${parsed.college}」`:''} · 分类「${parsed.category}」 · 提取 ${parsed.headings.length} 个章节节点`;
          }catch(err){
            get('tpl-parse-status').textContent=err?.message||'模板解析失败，请检查文件格式。';
          }
        };
      }

      const submitTemplate=async(alsoApply)=>{
        const name=get('tpl-form-name').value.trim();
        const university=get('tpl-form-university').value.trim()||'通用（不限高校）';
        const college=get('tpl-form-college').value.trim();
        const category=get('tpl-form-category').value||'其他模板';
        const desc=get('tpl-form-desc').value.trim();
        const headings=parseHeadingsText(get('tpl-form-headings').value);
        if(!name){get('tpl-parse-status').textContent='请填写模板名称。';get('tpl-form-name').focus();return;}
        if(!headings.length){get('tpl-parse-status').textContent='请至少输入一个章节标题或上传模板文件。';get('tpl-form-headings').focus();return;}
        const levels=headings.some(h=>h?.sub3)?3:headings.some(h=>h?.sub)?2:1;
        const tpl={
          id:editing?.id||`tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`,
          name,university,college,category,levels,
          desc:desc||`归属 ${university}${college?' · '+college:''}（${category}）`,
          headings,
          layoutProfile:parsedLayout,
          layoutSummary:parsedSummary||(editing?.layoutSummary||''),
          source:'custom',
          updatedAt:Date.now(),
        };
        const saved=onSave?.(tpl)||tpl;
        const idx=templates.findIndex(t=>t.id===saved.id);
        if(idx>=0)templates[idx]=saved;else templates=[saved,...templates];
        toast?.(`已收录模板「${saved.name}」（${saved.university} · ${saved.category}）`);
        if(alsoApply){onApply(saved,'full');return;}
        editing=null;tab='list';render();
      };
      get('tpl-form-save').onsubmit=undefined;
      get('tpl-collect-form').onsubmit=e=>{e.preventDefault();submitTemplate(false);};
      get('tpl-form-save-apply').onclick=()=>submitTemplate(true);
      paintList();
    }
    render();
  }

  function merge(draft, tpl) {
    const { lead, sections } = splitDraft(draft);
    const targets = templateSections(tpl);
    const mapping = matchSections(targets, sections);
    return renderDraft(lead, sections, targets, mapping, { withParagraphStubs: true });
  }

  window.WorkbenchManuscriptTemplate={open,merge};
  window.WorkbenchTemplateLibrary={open:openTemplateLibrary};
})();
