(() => {
 const editor=document.getElementById('editor'),projects=document.getElementById('projects');let pending=null,controller=null,serial=0;
 const sectionHeadings='h2,h3,h4,h5,h6',headings='h1,'+sectionHeadings;
 const questionDirection='提出需要进一步论证的问题';
 const clip=(value,size)=>String(value??'').trim().slice(0,size).toWellFormed();
 const panel=document.createElement('div');
 panel.className='flow-controls';
 panel.hidden=true;
 panel.innerHTML=`
  <p role="status"></p>
  <div class="flow-literature" hidden></div>
  <label class="flow-feedback-label" for="flow-feedback">我的想法或写作要求</label>
  <textarea id="flow-feedback" rows="2" maxlength="1200" placeholder="例如：我认为两种解释的分歧在于对同一前提的理解。"></textarea>
  <div class="flow-actions" data-flow-generation>
   <button type="button" class="button primary small" data-action="write" hidden>按文献生成</button>
   <button type="button" class="button small" data-action="draft-direct" hidden>直接无文献起草</button>
   <button type="button" class="button primary small" data-action="accept" hidden>接受 →</button>
   <button type="button" class="button small" data-action="retry" hidden>重新生成</button>
   <button type="button" class="button small" data-action="sources">重新检索文献</button>
   <button type="button" class="button small" data-action="local-sources">选用本地摘录</button>
   <button type="button" class="button small" data-action="cancel">取消</button>
  </div>
  <div class="flow-prompts" hidden>
   <span>接下来可以</span>
   <button type="button" class="button small" data-prompt="继续展开当前观点">继续展开</button>
   <button type="button" class="button small" data-prompt="解释核心概念">解释概念</button>
   <button type="button" class="button small" data-prompt="${questionDirection}">提出问题</button>
   <button type="button" class="button small" data-action="finish">暂不续写</button>
  </div>`;
 document.body.append(panel);
 const status=panel.querySelector('[role=status]'),actions=panel.querySelector('[data-flow-generation]'),prompts=panel.querySelector('.flow-prompts');
 const buttons=Object.fromEntries([...actions.querySelectorAll('button')].map(button=>[button.dataset.action,button]));
 const {write,'draft-direct':draftDirect,accept,retry,sources,'local-sources':localSources}=buttons;
 const feedbackInput=panel.querySelector('#flow-feedback'),feedbackLabel=panel.querySelector('.flow-feedback-label');
 const sourceList=panel.querySelector('.flow-literature');
 function hide(){serial++;controller?.abort();controller=null;pending?.ghost.remove();editor.querySelectorAll('.flow-ghost').forEach(node=>node.remove());pending=null;panel.hidden=true;prompts.hidden=true;actions.hidden=false;}
 function editorSurfaceActive(){
  const ws=document.getElementById('workspace'),mc=document.getElementById('manuscript-content'),setup=document.getElementById('setup-screen'),reading=document.getElementById('reading-mode'),ms=document.querySelector('.manuscript'),overlay=document.getElementById('canvas-overlay');
  if(!ws||ws.hidden||!mc||mc.hidden)return false;
  if(setup&&!setup.hidden)return false;
  if(reading&&!reading.hidden&&!ms?.classList.contains('reading-split'))return false;
  if(ms?.classList.contains('chat-workflow-open'))return false;
  if(overlay&&!overlay.hidden)return false;
  return editor.isContentEditable&&editor.getClientRects().length>0;
 }
 function position(node){
  if(!editorSurfaceActive()){hide();return;}
  const raw=node.getBoundingClientRect();
  const r=(raw.width===0&&raw.height===0&&raw.top===0&&raw.left===0)?editor.getBoundingClientRect():raw;
  const docBar=document.querySelector('.document-bar');
  const ctrlBar=document.querySelector('.editor-control-bar');
  const stickyBottom=Math.max(
   docBar?Math.max(0,docBar.getBoundingClientRect().bottom):0,
   ctrlBar?Math.max(0,ctrlBar.getBoundingClientRect().bottom):0
  );
  const panelW=Math.min(560,innerWidth-16);
  const panelH=Math.min(panel.offsetHeight||220,innerHeight-16);
  const left=Math.max(8,Math.min(r.left,innerWidth-panelW-8));
  let top=r.bottom+8;
  if(top+panelH>innerHeight-8){
   const above=r.top-panelH-8;
   top=above>=stickyBottom+4?above:Math.max(stickyBottom+4,innerHeight-panelH-8);
  }
  top=Math.max(8,Math.min(top,innerHeight-panelH-8));
  panel.style.left=left+'px';
  panel.style.top=top+'px';
 }
 function context(r){
  const node=r.startContainer.nodeType===1?r.startContainer:r.startContainer.parentElement;
  const block=node===editor?[...editor.childNodes].slice(0,r.startOffset).findLast(child=>child.nodeType===1):node.closest('#editor > *');
  let heading=block;
  while(heading&&!heading.matches(headings))heading=heading.previousElementSibling;
  const parents=[];
  let level=Number(heading?.tagName[1]);
  for(let sibling=heading?.previousElementSibling;sibling&&level>1;sibling=sibling.previousElementSibling){
   if(!sibling.matches(headings)||Number(sibling.tagName[1])>=level)continue;
   parents.unshift(sibling.textContent.trim());
   level=Number(sibling.tagName[1]);
  }
  let next=node===editor?[...editor.childNodes].slice(r.startOffset).find(child=>child.nodeType===1):block?.nextElementSibling;
  while(next&&!next.matches(headings))next=next.nextElementSibling;
  const before=r.cloneRange(),after=r.cloneRange();
  if(heading)before.setStartAfter(heading);
  else before.setStart(editor,0);
  if(next)after.setEndBefore(next);
  else after.setEnd(editor,editor.childNodes.length);
  const text=range=>[...range.cloneContents().childNodes].map(child=>child.textContent).join('\n').trim();
  const chapter=heading?.textContent?.trim()||'',previous=text(before).slice(-1000);
  let priorSection='';
  if(!previous){
   for(let sibling=heading?.previousElementSibling;sibling&&!sibling.matches(headings);sibling=sibling.previousElementSibling){
    priorSection=sibling.textContent.trim().slice(-400);
    if(priorSection)break;
   }
  }
  return {heading,parents,chapter,task:heading?.dataset.chapterPrompt,previous,priorSection,following:clip(text(after),450)};
 }
 function writingPrompt({data,project,title,proposal,direction,feedback,evidencePrompt}){
  const question=project.paperOutline?.title===title?project.paperOutline.question:'';
  const header=[`论文题目：${clip(title,200)}`,`当前章节：${clip(data.chapter,200)||'未指定'}`,`写作方向：${direction}`];
  const instructions=[
   `在光标处写一小段可直接使用的${proposal?'开题报告':'论文'}正文，直接展开本段的中心判断或写作任务。省略论文题目、章节标题和问答标签。`,
   proposal?'基本信息由作者填写。不得把预期成果写成已完成的结果。':'',
   '正文只写段落和本次材料支持的引用。需要核查时，另起一行写 <<<文末说明>>>，其后每行写一个具体条目，如【来源核对：研究所需的文献】、【事实核对：具体事实】或【信息补充：必要资料】。仅在能明确辨认文献时写【题录线索：题名及确定的 DOI 或 ISBN】。没有事项时省略分隔行和说明。',
  ].filter(Boolean);
  const requirements=[project.prompt!==title?project.prompt:'',project.writingPlan?.requirements].filter(Boolean).join('\n');
  const longCtx=(!proposal&&window.ZhixuLongContext?.forWriting)
   ?window.ZhixuLongContext.forWriting({
    editor,project,state:window.workbenchChatState?.(),
    heading:data.heading,chapter:data.chapter,task:data.task,feedback,
   })
   :{};
  const fields=[
   ['作者自己的想法或修改要求',feedback,1200],['本文研究问题',question,350],['本节写作任务',data.task,2000],
   ['上级章节',data.parents.join(' › '),300],['光标前的本节正文',proposal?'未提供（基本信息由作者填写）':data.previous,1800],
   ['光标后的本节正文',proposal?'':data.following,700],['上一小节末尾',proposal?'':data.priorSection,600],['作者的全文写作要求',requirements,600],
   ['核心术语规范',longCtx.glossary,600],['全文大纲骨架',longCtx.outlineTree,1200],
   ['全篇各章摘要',longCtx.chapterMap,1800],['跨章关联前文',longCtx.crossRecall,1400],
  ];
  let remaining=12000-[...header,evidencePrompt,...instructions].join('\n').length;
  for(const [label,value,limit] of fields){
   const content=clip(value,Math.max(0,Math.min(limit,remaining-label.length-2)));
   if(!content)continue;
   header.push(`${label}：${content}`);
   remaining-=label.length+content.length+2;
  }
  return [...header,evidencePrompt,...instructions].join('\n');
 }
 function headingKey(line){
  return String(line??'').normalize('NFKC').trim()
   .replace(/^#{1,6}\s*|\s*#+$/g,'').replace(/<\/?h[1-6]>|[*_`]/gi,'').trim()
   .replace(/^(?:论文题目|论文标题|题目|标题|当前章节|章节标题|小节标题)\s*:\s*/,'')
   .replace(/^第[一二三四五六七八九十百\d]+[章节篇部分]\s*|^(?:\([一二三四五六七八九十\d]+\)|[一二三四五六七八九十]+[、.]|\d+(?:\.\d+)*(?:[、.]|\s+))\s*/,'')
   .replace(/:\s*$/,'').replace(/^《(.+)》$/,'$1').replace(/\s+/g,'');
 }
 function cleanBody(body,knownHeadings,streaming=false){
  return body.split(/\r?\n/).filter((line,index,lines)=>{
   if(/^\s*(?:#{1,6}(?:\s|$)|<h[1-6]>|```|正文\s*[:：]\s*$)/i.test(line))return false;
   const key=headingKey(line);
   if(key&&knownHeadings.has(key))return false;
   return !streaming||index!==lines.length-1||!key||![...knownHeadings].some(title=>title.startsWith(key));
  }).join('\n').trim();
 }
 function checkBody(body,direction){
  const lines=body.split(/\r?\n/).map(line=>line.replace(/[*_]/g,'').trim()).filter(Boolean);
  const question=/^(?:问题(?:[一二三四五六七八九十\d]+)?|研究问题|提问|问|Q\d*)\s*[:：]/i;
  const answer=/^(?:回答|答案|答|解释|问题解释|A\d*)\s*[:：]/i;
  const questionOnly=line=>/^[^。！？!?]+[？?]$/.test(line);
  const explainsQuestion=/^(?:这个|这一|该|上述|此)(?:研究)?问题(?:是指|指|的含义|旨在|主要关注|涉及|意在|试图)/;
  const labeledExchange=lines.some(line=>question.test(line))&&lines.some(line=>answer.test(line));
  const stopsAtQuestion=lines.every(line=>question.test(line)||questionOnly(line))||
   (lines.length>1&&questionOnly(lines[0])&&explainsQuestion.test(lines[1]));
  if(labeledExchange||(direction!==questionDirection&&stopsAtQuestion)){
   throw Error('草稿仍停留在设问或问答，请重新生成正文。');
  }
 }
 function start(r,direction){
  hide();
  if(!projects.value||!editor.contains(r.startContainer))return;
  const project=window.workbenchActiveProject();
  if(!project){alert('无法读取当前文档，请刷新页面后重试。');return;}
  const data=context(r),pid=projects.value,title=project.title;
  const proposal=project.templateId==='proposal-general'||(/课题基本信息/.test(project.html||'')&&/研究内容与拟定论文大纲/.test(project.html||''));
  if(proposal&&[...data.parents,data.chapter].includes('课题基本信息')){alert('课题基本信息由本人填写，请将光标移至正文栏目。');return;}
  const knownHeadings=new Set([title,...[...editor.querySelectorAll(headings)].map(node=>node.textContent)].map(headingKey).filter(Boolean));
  const ghost=document.createElement('span');
  ghost.className='flow-ghost';
  ghost.contentEditable='false';
  r.insertNode(ghost);
  const session={ghost,pid,direction,data,title,project,proposal,knownHeadings};
  pending=session;
  panel.hidden=false;
  actions.hidden=false;
  prompts.hidden=true;
  feedbackLabel.hidden=false;
  feedbackInput.hidden=false;
  feedbackInput.value='';
  status.hidden=false;
  void findSources(session);
 }

 function showSources(records){
  sourceList.replaceChildren();
  sourceList.hidden=!records.length;
  for(const record of records){
   const detail=document.createElement('details'),label=document.createElement('summary'),quote=document.createElement('p');
   const evidence=record.writingEvidence;
   label.textContent=[record.title,record.year,evidence.location].filter(Boolean).join(' · ');
   quote.textContent=evidence.text;
   detail.append(label);
   if(evidence.reason){const reason=document.createElement('p');reason.textContent=evidence.reason;detail.append(reason);}
   detail.append(quote);
   const url=evidence.url||window.workbenchWritingEvidence.url(record);
   if(url){const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='打开文献来源';detail.append(link);}
   sourceList.append(detail);
  }
 }

 function sourcesReady(session,{records,errors=[]}){
  const evidence=window.workbenchLiterature.forWriting(records);
  const note=errors.length?` ${errors.map(({name,error})=>`${name} · ${error}`).join(' ')}`:'';
  session.evidence=evidence;
  session.originalsDirect=false;
  showSources(evidence?.records||[]);
  if(!evidence){
   session.fallbackReason=errors.length?`本次检索未取得可用证据。${note}`:'未找到能直接支持本节的文献。';
   void generate(session);
   return;
  }
  write.hidden=false;
  draftDirect.hidden=false;
  draftDirect.disabled=false;
  status.textContent=`已选 ${evidence.records.length} 条可用证据。你可以补充想法后「按文献生成」，或「直接无文献起草」。${note}`;
  session.ghost.textContent='';
  sources.disabled=localSources.disabled=false;
  position(session.ghost);
 }

 async function findSources(session,focus='',options={}){
  const {ghost,project,data,title}=session;
  const forceSearch=Boolean(options.forceSearch);
  controller=new AbortController();
  const {signal}=controller;
  session.parts=null;
  session.originalsDirect=false;
  showSources([]);
  accept.hidden=retry.hidden=write.hidden=draftDirect.hidden=true;
  accept.disabled=true;
  sources.disabled=localSources.disabled=draftDirect.disabled=true;
  const progress=message=>{if(pending===session&&!signal.aborted){status.textContent=message;ghost.textContent=message;position(ghost);}};
  progress('正在检查本节已关联摘录与写作上下文…');
  let originals=[],result;
  try{
   const scoped=await window.workbenchWritingPlanEvidence(data.heading);
   originals=scoped.length||!data.heading?scoped:await window.workbenchWritingPlanEvidence(null);
   signal.throwIfAborted();
   const normalizedTitle=String(title||'').trim();
   const isGenericTitle=!normalizedTitle||/^(未命名项目|未命名文稿|未命名|新文稿|新建文稿)$/.test(normalizedTitle);
   const question=project.paperOutline?.title===title?project.paperOutline.question:'';
   const hasSearchSeed=Boolean(
    focus||!isGenericTitle||String(data.chapter||'').trim()||String(data.task||'').trim()||String(question||'').trim()||String(data.previous||'').trim()||String(data.following||'').trim()
   );
   if(!forceSearch&&originals.length){
    const curated=window.workbenchLiterature.forWriting(originals);
    if(curated&&pending===session&&!signal.aborted){
     controller=null;
     session.evidence=curated;
     session.originalsDirect=true;
     showSources(curated.records||[]);
     void generate(session);
     return;
    }
   }
   if(!forceSearch&&!originals.length&&!hasSearchSeed){
    if(pending===session&&!signal.aborted){
     controller=null;
     session.evidence=null;
     session.fallbackReason='当前文稿尚未填写题目或章节，直接进行无文献起草。';
     void generate(session);
     return;
    }
   }
   progress('正在根据本节任务制定文献检索词…');
   result=await window.workbenchWritingResearch.find({
    ...data,title,question,focus,originals,signal,onProgress:progress,direction:session.direction,
    preceding:session.proposal?'':data.previous,
   });
  }catch(error){
   result={records:originals,errors:[{name:'在线检索',error:'未能完成。'}]};
  }finally{
   if(pending===session)controller=null;
  }
  if(pending===session&&!signal.aborted)sourcesReady(session,result);
 }

 async function generate(session){
  const {ghost,project,data,title,proposal,direction,knownHeadings,evidence,fallbackReason}=session;
  const feedback=feedbackInput.value.trim(),literature=window.workbenchLiterature;
  session.parts=null;
  accept.hidden=retry.hidden=false;
  write.hidden=draftDirect.hidden=true;
  accept.disabled=retry.disabled=sources.disabled=localSources.disabled=draftDirect.disabled=true;
  ghost.textContent=evidence?'正在结合已选文献和你的想法生成…':'正在生成无引用初稿…';
  status.textContent=evidence?ghost.textContent:`${fallbackReason} ${ghost.textContent}`;
  position(ghost);
  controller=new AbortController();
  const {signal}=controller;
  const id=serial;
  let value='',done=false,finishedAtLimit=false;
  try{
   const evidencePrompt=evidence?.prompt||'本次为无文献起草。用已有正文和作者提供的事实或观点推进论证，可做概念辨析、条件性推理或说明拟采用的分析路径。事实依据不足时限定判断的范围，并把需要补充的材料记入文末。正文不得写引文编号、作者年份或 DOI，也不要声称已有研究证明了某个论断。';
   const prompt=writingPrompt({data,project,title,proposal,direction,feedback,evidencePrompt});
   const response=await fetch('/api/ai/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({purpose:'body-draft',...(project?.id?{projectId:project.id}:{}),messages:[{role:'user',content:prompt}]}),signal});
   if(!response.ok){const error=await response.json();throw Error(error.error||'生成失败，请重试。');}
   const reader=response.body.getReader(),decoder=new TextDecoder();
   let buffer='';
   function handleLine(line){
    if(!line.trim())return;
    const item=JSON.parse(line);
    if(item.error)throw Error(item.error);
    if(item.text){
     value+=item.text;
     const preview=window.workbenchSplitWritingDraft(value.split('<<<',1)[0]).body;
     ghost.textContent=cleanBody(preview,knownHeadings,true);
     position(ghost);
    }
    if(item.done){done=true;finishedAtLimit=item.finish==='length';}
   }
   try{while(true){
    const part=await reader.read();
    if(part.done)break;
    if(id!==serial)return;
    buffer+=decoder.decode(part.value,{stream:true});
    const lines=buffer.split('\n');
    buffer=lines.pop();
    lines.forEach(handleLine);
   }
   if(id!==serial)return;
   handleLine(buffer+decoder.decode());
   }finally{reader.releaseLock();}
   if(!done||!value.trim())throw Error('生成中断，请重试。');
   if(finishedAtLimit)throw Error('生成达到输出上限，草稿可能不完整，请重新生成。');
   const {body:rawBody,followups}=window.workbenchSplitWritingDraft(value);
   const body=cleanBody(rawBody,knownHeadings);
   if(!body)throw Error('本次没有生成正文，请重新生成。');
   checkBody(body,direction);
   session.parts=evidence?literature.partsForWriting(body,evidence.records):literature.partsForUncitedDraft(body);
   session.followups=followups.map(item=>({...item,section:data.chapter||'正文'}));
   ghost.textContent=body;
   const result=evidence
    ?(session.originalsDirect?`已关联原文摘录（${evidence.records.length} 条）并生成带引用的正文，请核对论述后接受。`:'已生成带引用的正文，请核对论述后接受。')
    :`无引用初稿已生成。${fallbackReason} 可补充想法后重新生成。`;
   status.textContent=followups.length||session.parts.some(part=>part.record)?`${result} 接受后可在文末处理待核查事项。`:result;
   accept.disabled=false;
  }catch(error){
   if(id===serial&&error.name!=='AbortError'){ghost.textContent='';status.textContent=error.message;}
  }finally{
   if(id===serial){controller=null;retry.disabled=sources.disabled=localSources.disabled=draftDirect.disabled=false;position(ghost);}
  }
 }
 const trigger=document.createElement('button');trigger.type='button';trigger.className='button small';trigger.id='flow-start';trigger.textContent='生成正文';trigger.title='为当前章节检索文献，再生成候选正文';document.querySelector('.editor-tools').append(trigger);let savedPosition=null;
 document.addEventListener('selectionchange',()=>{const sel=getSelection();if(!sel?.rangeCount||!projects.value)return;const r=sel.getRangeAt(0);if(editor.contains(r.startContainer)&&editor.contains(r.endContainer)){const position=r.cloneRange();position.collapse(false);savedPosition={id:projects.value,range:position}}});
 function generationRange(){
  if(savedPosition?.id===projects.value&&editor.contains(savedPosition.range.startContainer)){
   const range=savedPosition.range.cloneRange();
   const container=range.startContainer;
   const node=container.nodeType===Node.ELEMENT_NODE?container:container.parentElement;
   const heading=node.closest(headings);
   if(heading&&editor.contains(heading)){
    const next=heading.nextElementSibling;
    if(next?.matches('p,div')&&!next.textContent.trim())range.selectNodeContents(next);
    else range.setStartAfter(heading);
    range.collapse(true);
   }
   return range;
  }
  const range=document.createRange();
  const blocks=[...editor.children];
  const outlineOnly=blocks.length&&blocks.every(node=>node.matches(headings)||!node.textContent.trim());
  const targetHeadings=blocks.some(node=>node.matches(sectionHeadings))?sectionHeadings:headings;
  const firstParagraph=outlineOnly&&blocks.find(node=>node.matches('p,div')&&node.previousElementSibling?.matches(targetHeadings));
  range.selectNodeContents(firstParagraph||editor);
  range.collapse(Boolean(firstParagraph));
  return range;
 }
 trigger.addEventListener('mousedown',e=>e.preventDefault());
 trigger.onclick=()=>{
  if(!projects.value||!editor.isContentEditable)return;
  start(generationRange(),'承接已有内容，展开本节当前应论证的观点');
 };
 new MutationObserver(()=>{if(pending&&(!pending.ghost?.isConnected||projects.value!==pending.pid))hide()}).observe(editor,{childList:true,subtree:true});
 async function acceptDraft(){
  if(projects.value!==pending.pid){hide();return;}
  const {ghost,parts,followups}=pending,r=document.createRange();
  if(!ghost.isConnected||!parts)return;
  r.setStartBefore(ghost);
  r.collapse(true);
  ghost.remove();
  pending=null;
  accept.disabled=true;
  const ok=await window.workbenchChatReferences.insertReply(parts,r,followups,true);
  if(!ok){
   accept.disabled=true;
   status.textContent='正文保存失败，请重新点击「生成正文」。';
   return;
  }
  actions.hidden=true;
  prompts.hidden=false;
  feedbackLabel.hidden=true;
  feedbackInput.hidden=true;
  status.hidden=true;
  sourceList.hidden=true;
 }
 panel.addEventListener('mousedown',event=>{if(event.target.closest('button'))event.preventDefault()});
 let pointerInPanel=false,repositionRaf=0;
 panel.addEventListener('pointerdown',()=>{pointerInPanel=true;});
 window.addEventListener('pointerup',()=>{pointerInPanel=false;});
 window.addEventListener('pointercancel',()=>{pointerInPanel=false;});
 panel.addEventListener('click',event=>{
  const target=event.target.closest('[data-action],[data-prompt]');
  if(!target)return;
  const {action,prompt}=target.dataset;
  if(action==='cancel'||action==='finish'){hide();trigger.focus({preventScroll:true});return;}
  if(action==='accept'&&pending?.parts){acceptDraft();return;}
  if(action&&pending&&!controller){
   const session=pending;
   if(action==='write'||action==='retry'){
    void generate(session);
   }else if(action==='draft-direct'){
    session.evidence=null;
    session.originalsDirect=false;
    session.fallbackReason='已选择直接无文献起草。';
    showSources([]);
    void generate(session);
   }else if(action==='sources'){
    void findSources(session,feedbackInput.value.trim(),{forceSearch:true});
   }else if(action==='local-sources'){
    void window.workbenchSelectWritingEvidence(session.data.heading,async()=>{
     const records=await window.workbenchWritingPlanEvidence(session.data.heading);
     if(pending!==session||controller)return;
     accept.hidden=retry.hidden=true;
     session.parts=null;
     sourcesReady(session,{records});
    },hide,()=>{
     if(pending===session&&!controller)void findSources(session,feedbackInput.value.trim(),{forceSearch:true});
    });
   }
  }else if(prompt){
   const selection=getSelection();
   if(!selection.rangeCount||!editor.contains(selection.anchorNode)){hide();return;}
   const range=selection.getRangeAt(0).cloneRange();
   range.collapse(false);
   start(range,prompt);
  }
 });
 editor.addEventListener('beforeinput',()=>{if(!panel.hidden)hide();},true);
 function repositionPreview(){if(pointerInPanel||repositionRaf)return;repositionRaf=requestAnimationFrame(()=>{repositionRaf=0;if(!pointerInPanel&&!panel.hidden&&pending?.ghost.isConnected)position(pending.ghost);});}
 document.addEventListener('scroll',repositionPreview,{capture:true,passive:true});
 window.addEventListener('resize',repositionPreview);
 function syncSurface(){if(!panel.hidden&&!editorSurfaceActive())hide();}
 const surfaceTargets=['workspace','manuscript-content','setup-screen','reading-mode','canvas-overlay'].map(id=>document.getElementById(id)).filter(Boolean);
 const manuscriptEl=document.querySelector('.manuscript');
 if(manuscriptEl)surfaceTargets.push(manuscriptEl);
 const surfaceObserver=new MutationObserver(syncSurface);
 surfaceTargets.forEach(el=>surfaceObserver.observe(el,{attributes:true,attributeFilter:['hidden','class']}));
 new MutationObserver(records=>{
  for(const r of records)for(const node of r.addedNodes)if(node.id==='canvas-overlay')surfaceObserver.observe(node,{attributes:true,attributeFilter:['hidden']});
  syncSurface();
 }).observe(document.body,{childList:true,subtree:false});
 window.addEventListener('popstate',syncSurface);
 window.addEventListener('hashchange',syncSurface);
 window.addEventListener('workbench-reading-context',syncSurface);
 document.addEventListener('pointerdown',event=>{
  if(panel.hidden)return;
  if(panel.contains(event.target)||event.target.closest('#flow-start'))return;
  if(!pending&&!prompts.hidden){hide();return;}
  if(event.target.closest('#nav-reading,#nav-review,#nav-workflow,.topbar-workflow,#nav-settings,#nav-documents,#nav-library,#nav-search,#new-project,#open-guided-tour,#open-account-profile,#open-trash,#save-document,#bar-export,#export,#review'))hide();
 },true);
 let activeProject=projects.value;
 window.addEventListener('workbench-project-change',()=>{
  const nextProject=document.getElementById('setup-screen').hidden?projects.value:'';
  if(activeProject===nextProject)return;
  activeProject=nextProject;
  savedPosition=null;hide();
 });
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!panel.hidden&&!document.getElementById('dialog').open){event.preventDefault();event.stopPropagation();hide();trigger.focus({preventScroll:true});}
 },true);
})();
