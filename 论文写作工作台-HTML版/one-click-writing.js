(() => {
  'use strict';
  const editor=document.getElementById('editor');
  const button=document.createElement('button');
  button.type='button';
  button.className='button small';
  button.id='one-click-writing';
  button.textContent='一键生成';
  button.setAttribute('aria-haspopup','dialog');
  document.getElementById('bar-export').before(button);

  const dialog=document.createElement('dialog');
  dialog.className='one-click-dialog';
  dialog.setAttribute('aria-labelledby','one-click-title');
  dialog.innerHTML=`
    <h2 id="one-click-title">一键生成</h2>
    <form id="one-click-options">
      <label for="one-click-topic">论文题目</label>
      <input id="one-click-topic" type="text" required maxlength="120">
      <div class="one-click-sources">
        <button type="button" class="button small" id="one-click-evidence">选择原文证据</button>
        <p class="muted" id="one-click-evidence-status" role="status"></p>
        <label><input id="one-click-allow-uncited" type="checkbox"> 允许生成无引用初稿</label>
      </div>
      <div class="one-click-choices">
        <button type="submit" class="button" value="paper"><strong>生成论文整稿</strong><span>沿用现有大纲，逐章起草</span></button>
        <button type="submit" class="button" value="proposal"><strong>生成开题报告</strong><span>按开题模板起草，并附论文大纲</span></button>
      </div>
    </form>
    <p id="one-click-status" role="status"></p>
    <progress id="one-click-progress" aria-label="生成进度" hidden></progress>
    <div id="one-click-preview" aria-label="草稿预览" tabindex="0" hidden></div>
    <div class="dialog-actions">
      <button type="button" class="button small" data-close>关闭</button>
      <button type="button" class="button small" data-stop hidden>停止生成</button>
      <button type="button" class="button small" data-retry hidden>继续生成</button>
      <button type="button" class="button primary small" data-fill hidden>填入当前文稿</button>
      <button type="button" class="button primary small" data-save hidden>另存为新文稿</button>
    </div>`;
  document.body.append(dialog);

  const options=dialog.querySelector('form'),topic=dialog.querySelector('#one-click-topic');
  const status=dialog.querySelector('#one-click-status'),progress=dialog.querySelector('progress'),preview=dialog.querySelector('#one-click-preview');
  const close=dialog.querySelector('[data-close]'),stop=dialog.querySelector('[data-stop]'),retry=dialog.querySelector('[data-retry]'),save=dialog.querySelector('[data-save]');
  const fill=dialog.querySelector('[data-fill]');
  const evidenceButton=dialog.querySelector('#one-click-evidence'),sourceStatus=dialog.querySelector('#one-click-evidence-status');
  const allowUncited=dialog.querySelector('#one-click-allow-uncited');
  const literature=()=>window.workbenchLiterature;
  const endingHeadings=new Set(['参考文献','文末核查说明','待核验文献']);
  const clip=(text,length)=>String(text||'').trim().slice(0,length).toWellFormed();
  let job;
  let checkingSources=false;
  let dialogSession=0;

  async function resolveSources(headings){
    const [shared,...scoped]=await Promise.all([
      window.workbenchWritingPlanEvidence(null,{useProjectSources:true}),
      ...headings.map(heading=>window.workbenchWritingPlanEvidence(heading)),
    ]);
    return {
      shared,
      byTitle:new Map(headings.map((heading,index)=>[heading.textContent.trim(),scoped[index]])),
      available:shared.length||scoped.some(records=>records.length),
    };
  }

  async function refreshSources(){
    const source=window.workbenchActiveProject();
    const session=dialogSession;
    sourceStatus.textContent='正在检查项目里的原文证据…';
    const evidence=await resolveSources([...editor.querySelectorAll('h2,h3,h4,h5,h6')]);
    if(!dialog.open||session!==dialogSession||source!==window.workbenchActiveProject())return;
    sourceStatus.textContent=evidence.available
      ?'已有可用于整稿或指定章节的原文证据。引用会插入正文，保存后可点击查看。'
      :'还没有可用原文。请选择已有摘录，或先在图书馆收录 PDF 并在文献精读中保存摘录。';
  }

  async function request(prompt,signal){
    const result=await window.ZhixuAIBridge.streamChat({
      messages:[{role:'user',content:prompt}],signal,extra:{harness:undefined},
    });
    if(!result.finished||!result.text.trim())throw Error('生成中断，没有收到完整内容。');
    if(result.meta.finish==='length')throw Error('本节输出达到长度上限，请重新生成。');
    return result.text.trim();
  }

  function existingOutline(project,headings){
    const saved=project.writingPlan?.sections?.length?project.writingPlan.sections:project.paperOutline?.sections;
    const sections=saved?.length?saved:headings
      .filter(heading=>!endingHeadings.has(heading.textContent.trim()))
      .map(heading=>({title:heading.textContent.trim(),level:Number(heading.tagName[1]),task:heading.dataset.chapterPrompt||''}));
    return sections.filter(section=>section.title?.trim()).map(section=>({
      title:clip(section.title,100),level:Math.max(2,Math.min(6,Number(section.level)||2)),
      task:clip([section.question,section.task,section.dataNeeds,section.gaps].filter(Boolean).join('\n'),700),
    }));
  }

  async function plan(target,signal){
    const {title,requirements,existing}=target;
    if(target.existingQuestion&&existing.length)return {title,question:target.existingQuestion,sections:existing};
    const keepOutline=target.savedOutline||existing.length>=3;
    const direction=keepOutline
      ? '根据已有章节确定研究问题。保留所有原有章节，sections 返回空数组。'
      : '确定一个可研究的问题，并拟定 4 到 6 个章标题和每章的写作任务。已有章标题应原样收录在合适的位置，补全其余章节。按题目和要求决定文章结构。';
    const raw=await request(`请规划一篇中文论文。题目：${title}
作者和学校要求：${requirements||'未提供'}
已有章节：${clip(existing.map(section=>section.title).join('、'),750)||'未提供'}
${direction} 信息不足时把方法和材料写成拟议安排。只输出 JSON：{"question":"研究问题","sections":[{"title":"章标题","task":"本章要回答的问题和要用的材料"}]}`,signal);
    let data;
    try{data=JSON.parse(raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}
    catch{throw Error('大纲格式读取失败，请重新生成。');}
    const question=clip(data?.question,250);
    const planned=Array.isArray(data?.sections)?data.sections.slice(0,6)
      .filter(section=>typeof section?.title==='string'&&section.title.trim()&&!endingHeadings.has(section.title.trim()))
      .map(section=>({title:clip(section.title,100),level:2,task:clip(section.task,450)})):[];
    const originalByTitle=new Map(existing.map(section=>[section.title,section]));
    const plannedByTitle=new Map(planned.map(section=>[section.title,originalByTitle.get(section.title)||section]));
    const sections=keepOutline?existing:[...existing.filter(section=>!plannedByTitle.has(section.title)),...plannedByTitle.values()];
    if(!question||sections.length<(keepOutline?1:3))throw Error('未生成可用的研究问题和大纲，请重新生成。');
    return {title,question,sections};
  }

  function proposalTargets(){
    const template=window.ZHIXU_DATA.chapterTemplates.other.find(item=>item.id==='proposal-general');
    const sections=[];
    for(const item of template.headings){
      if(typeof item==='string')sections.push({title:item,level:2,topics:[]});
      else sections.at(-1).topics.push(item.sub);
    }
    return sections.slice(1).map(section=>({...section,task:section.topics.join('、')}));
  }

  async function draftSection(target,section,signal){
    const scoped=target.evidence.byTitle.get(section.title)||[];
    const requireCitation=scoped.length>0;
    const evidence=literature().forWriting(requireCitation?scoped:target.evidence.shared,{requireCitation});
    signal.throwIfAborted();
    const context=target.kind==='proposal'?'这是开题报告。用拟开展、拟采用、预期等表述描述未来工作；个人信息由作者填写。'
      :'这是论文初稿。作者没有提供研究数据、已完成方法或结果时，将相应内容写成拟议的研究与分析安排。';
    const sources=evidence?.prompt||'本节没有可用的原文摘录。用研究问题、可论证的概念或拟议安排起草。禁止在正文添加文献编号、作者年份或 DOI。';
    const raw=await request(`论文题目：${target.title}
研究问题：${target.outline.question}
论文大纲：${clip(target.outline.sections.map(item=>item.title).join('、'),600)}
当前章节：${section.title}
本节任务：${section.task||'围绕研究问题展开'}
作者和学校要求：${target.requirements||'未提供'}
作者提供的正文：${target.existingText||'未提供'}
${context}
${sources}
只输出本节的正文，约 2 到 3 个短段落，省略章节标题。用实际已提供的信息，不编造引文、数据、样本数量、页码或结果。正文不插入占位标记。
需核对时，另起一行写 <<<文末说明>>>，其后每行写一个【来源核对：待查文献或具体检索主题】、【题录线索：题名及已知的 DOI 或 ISBN】、【事实核对：具体事实】或【信息补充：具体资料】。没有事项时省略说明。`,signal);
    const {body,followups}=window.workbenchSplitWritingDraft(raw);
    if(!body)throw Error('本节未生成可用正文。');
    const parts=evidence
      ? literature().partsForWriting(body,evidence.records,{requireCitation})
      : literature().partsForUncitedDraft(body);
    return {...section,parts,followups:followups.map(item=>({...item,section:section.title}))};
  }

  function textSection(title,level,text){
    return {title,level,parts:[{text}],followups:[]};
  }

  function renderPreview(target){
    const content=document.createDocumentFragment();
    const records=new Map();
    const heading=document.createElement('h3');
    heading.textContent=target.documentTitle;
    content.append(heading);
    for(const section of target.sections){
      const title=document.createElement('h4');
      const paragraph=document.createElement('p');
      title.textContent=section.title;
      paragraph.textContent=section.parts.map(part=>{
        if(!part.record)return part.text||'';
        const key=part.record.doi||part.record.id;
        if(!records.has(key))records.set(key,{number:records.size+1,title:part.record.title});
        return `[${records.get(key).number}]`;
      }).join('');
      content.append(title,paragraph);
    }
    if(records.size){
      const title=document.createElement('h4'),list=document.createElement('ul');
      title.textContent='参考文献';
      for(const record of records.values()){
        const item=document.createElement('li');
        item.textContent=`[${record.number}] ${record.title}`;
        list.append(item);
      }
      content.append(title,list);
    }
    function appendNotes(label,items){
      if(!items.length)return;
      const title=document.createElement('h4'),list=document.createElement('ul');
      title.textContent=label;
      for(const text of new Set(items)){
        const note=document.createElement('li');
        note.textContent=text;
        list.append(note);
      }
      content.append(title,list);
    }
    const followups=target.sections.flatMap(section=>section.followups);
    const literature=[],notes=[];
    for(const item of followups){
      const group=window.workbenchIsLiteratureFollowup(item)?literature:notes;
      group.push(`${item.section} · ${item.detail||item.label}`);
    }
    appendNotes('文末核查说明',notes);
    appendNotes('待核验文献',[
      ...Array.from(records.values(),({number,title})=>`[${number}] ${title}`),
      ...literature,
    ]);
    preview.replaceChildren(content);
    preview.hidden=false;
  }

  async function run(target){
    if(target.controller)return;
    const controller=new AbortController(),{signal}=controller;
    target.controller=controller;
    options.hidden=true;
    retry.hidden=save.hidden=fill.hidden=true;
    stop.hidden=false;
    progress.hidden=false;
    try{
      if(!target.outline){
        progress.removeAttribute('value');
        status.textContent=target.existing.length?'正在核对研究问题和已有大纲…':'正在拟定研究问题和论文大纲…';
        target.outline=await plan(target,signal);
        signal.throwIfAborted();
        target.targets=target.kind==='proposal'?proposalTargets():target.outline.sections;
        if(target.kind==='proposal'){
          target.sections.push(textSection('课题基本信息',2,''),textSection('课题名称',3,target.title));
        }
      }
      progress.max=target.targets.length;
      progress.value=target.completed;
      while(target.completed<target.targets.length){
        const section=target.targets[target.completed];
        status.textContent=`正在生成 ${target.completed+1}/${target.targets.length} · ${section.title}`;
        const drafted=await draftSection(target,section,signal);
        signal.throwIfAborted();
        target.sections.push(drafted);
        if(target.kind==='proposal'&&section.topics.some(item=>item.includes('拟定论文大纲'))){
          const outline=target.outline.sections.map((item,index)=>`${index+1}. ${item.title}${item.task?' · '+item.task.replace(/\n/g,'；'):''}`).join('\n');
          target.sections.push(textSection('拟定论文大纲',3,outline));
        }
        progress.value=++target.completed;
        renderPreview(target);
      }
      const hasCitations=target.sections.some(section=>section.parts.some(part=>part.record));
      if(target.requireCitations&&!hasCitations){
        options.hidden=false;
        status.textContent='这份草稿没有找到能支撑正文的引文。请选择更相关的原文证据，再生成整稿。';
        evidenceButton.focus();
        job=null;
        stop.hidden=true;
        return;
      }
      const canFill=target.kind==='paper'&&target.title===target.source.title&&
        window.workbenchCanFillOutline(target.source,target.sections,target.snapshot);
      const result=hasCitations?'初稿已生成，正文含引用。':'无引用初稿已生成。';
      status.textContent=canFill?`${result} 可以填入当前大纲的各个章节，也可以另存为新文稿。`:`${result} 可以先预览，再另存为新文稿。`;
      fill.hidden=!canFill;
      save.classList.toggle('primary',!canFill);
      save.hidden=false;
      (canFill?fill:save).focus();
    }catch(error){
      if(job!==target||!dialog.open)return;
      const section=target.targets?.[target.completed]?.title||'论文大纲';
      status.textContent=signal.aborted?'已停止，可以从当前进度继续。':`${section} · ${error.message}`;
      retry.hidden=false;
      retry.focus();
    }finally{
      target.controller=null;
      if(job===target)stop.hidden=true;
    }
  }

  button.onclick=()=>{
    dialogSession++;
    job?.controller?.abort();
    job=null;
    const source=window.workbenchActiveProject();
    if(!source)return;
    options.hidden=false;
    status.textContent='';
    progress.hidden=preview.hidden=stop.hidden=retry.hidden=save.hidden=fill.hidden=true;
    preview.replaceChildren();
    allowUncited.checked=false;
    topic.value=source.paperOutline?.title||(source.title==='未命名项目'?'':source.title);
    dialog.showModal();
    void refreshSources();
    (topic.value?options.querySelector('button'):topic).focus();
  };
  evidenceButton.onclick=async()=>{
    evidenceButton.disabled=true;
    try{
      await window.workbenchSelectWritingEvidence(null,refreshSources,()=>dialog.close());
    }finally{evidenceButton.disabled=false;}
  };
  options.onsubmit=async event=>{
    event.preventDefault();
    if(job||checkingSources)return;
    const source=window.workbenchActiveProject(),title=topic.value.trim();
    const session=dialogSession;
    if(!source||!title){topic.focus();return;}
    const kind=event.submitter?.value||'paper';
    const proposalSource=source.templateId==='proposal-general';
    const headings=[...editor.querySelectorAll('h2,h3,h4,h5,h6')];
    const requireCitations=kind==='paper'&&!allowUncited.checked;
    let evidence;
    checkingSources=true;
    try{
      evidence=await resolveSources(headings);
    }finally{checkingSources=false;}
    if(!dialog.open||session!==dialogSession||source!==window.workbenchActiveProject())return;
    if(requireCitations&&!evidence.available){
      status.textContent='生成带引用整稿前，请先选择可用的原文证据。';
      evidenceButton.focus();
      return;
    }
    const existing=existingOutline(source,proposalSource?[]:headings);
    const manuscript=editor.cloneNode(true);
    manuscript.querySelectorAll('.flow-ghost,[data-cite]').forEach(node=>node.remove());
    job={
      source,title,kind,existing,evidence,requireCitations,snapshot:source.html,existingQuestion:source.paperOutline?.title===title?clip(source.paperOutline.question,250):'',
      savedOutline:Boolean(existing.length&&(source.writingPlan?.sections?.length||source.paperOutline?.sections?.length)),
      requirements:clip([source.writingPlan?.requirements,source.prompt,source.writingPlan?.materials].filter(Boolean).join('\n'),900),
      existingText:proposalSource?'':clip(manuscript.textContent,900),
      documentTitle:`${title} · ${kind==='proposal'?'开题报告':'论文初稿'}`,
      sections:[],completed:0,
    };
    run(job);
  };
  close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    job?.controller?.abort();
    job=null;
  });
  stop.onclick=()=>job?.controller?.abort();
  retry.onclick=()=>{if(job)run(job);};
  async function applyDraft(fillCurrent){
    if(!job||job.controller||job.completed!==job.targets.length)return;
    const {source,documentTitle:title,kind,sections,outline:paperOutline,snapshot}=job;
    try{
      await window.workbenchSaveGeneratedDraft({source,title,kind,sections,paperOutline,snapshot,fillCurrent,followups:sections.flatMap(section=>section.followups)});
      dialog.close();
    }catch(error){status.textContent=error.message;}
  }
  fill.onclick=()=>applyDraft(true);
  save.onclick=()=>applyDraft(false);
})();
