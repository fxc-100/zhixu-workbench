(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const historyKey = 'zhixu-review-history-v1';
  const latestKey = 'submitted-paper';
  const singleChunkLimit = 30000;
  const maxLimit = 120000;
  const chunkTargetSize = 24000;
  const ReviewStore = window.ZhixuStore?.ReviewStore;
  const labels = {
    issue:'需修改',unconfirmed:'待核实',disputed:'模型意见不同',
    clear:'未发现明显问题',not_applicable:'不适用'
  };
  const orderedItems = result => result.items.flatMap(item=>item.findings.map(finding=>({...finding,category:item.name})));
  const statusLabel = status => labels[status]||labels.unconfirmed;
  const escape = value => String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  let latest;
  let resumeSubmission=false;
  let draft = {title:'',text:'',notes:'',useNotes:true,source:null};

  if(ReviewStore){
    ReviewStore.get(latestKey).then(entry=>{
      if(entry?.id&&entry.source?.html&&Array.isArray(entry.result?.items)&&!latest)latest=entry;
    }).catch(()=>{});
  }

  function readLatest(){
    if(latest)return latest;
    try{
      const entry=JSON.parse(localStorage.getItem(historyKey)||'{}')[latestKey];
      if(entry?.id&&entry.source?.html&&Array.isArray(entry.result?.items))latest=entry;
    }catch{}
    return latest;
  }

  function remember(entry){
    latest=entry;
    if(ReviewStore)ReviewStore.put(latestKey,entry).catch(()=>{});
    try{
      const history=JSON.parse(localStorage.getItem(historyKey)||'{}');
      history[latestKey]=entry;
      const serialized=JSON.stringify(history);
      if(serialized.length>1200000&&ReviewStore){
        delete history[latestKey];
        localStorage.setItem(historyKey,JSON.stringify(history));
        return true;
      }
      localStorage.setItem(historyKey,serialized);
      return true;
    }catch{
      return Boolean(ReviewStore);
    }
  }

  function splitReviewChunks(text){
    if(text.length<=singleChunkLimit)return [text];
    const lines=text.split('\n');
    const chunks=[];
    let cur='';
    for(const line of lines){
      if(line.length>chunkTargetSize){
        if(cur){chunks.push(cur);cur='';}
        for(let off=0;off<line.length;off+=chunkTargetSize){
          chunks.push(line.slice(off,off+chunkTargetSize));
        }
        continue;
      }
      const next=cur?cur+'\n'+line:line;
      if(next.length>chunkTargetSize){
        chunks.push(cur);
        cur=line;
      }else{
        cur=next;
      }
    }
    if(cur)chunks.push(cur);
    return chunks;
  }

  function mergeChunkResults(results){
    if(results.length===1)return results[0];
    const rank={issue:5,disputed:4,unconfirmed:3,clear:2,not_applicable:1};
    const pickStatus=(a,b)=>(rank[a]||0)>=(rank[b]||0)?a:b;
    const base=results[0];
    const mergedItems=base.items.map((item,idx)=>{
      const parts=results.map(r=>r.items[idx]).filter(Boolean);
      let status=item.status;
      const reasons=[],findings=[];
      let primary=item.primary,secondary=item.secondary;
      parts.forEach((part,cIdx)=>{
        status=pickStatus(status,part.status);
        if(part.reason&&!reasons.includes(part.reason))reasons.push(part.reason);
        for(const f of part.findings||[]){
          findings.push({...f,id:`c${cIdx+1}-${f.id||'f'}`});
        }
        if(part.primary&&(!primary||(rank[part.primary.status]||0)>(rank[primary.status]||0)))primary=part.primary;
        if(part.secondary&&(!secondary||(rank[part.secondary.status]||0)>(rank[secondary.status]||0)))secondary=part.secondary;
      });
      return {
        ...item,
        status,
        reason:reasons.slice(0,3).join('；'),
        findings,
        ...(primary?{primary}:{}),
        ...(secondary?{secondary}:{}),
      };
    });
    const errors=[...new Set(results.flatMap(r=>r.errors||[]).filter(Boolean))];
    return {
      ...base,
      items:mergedItems,
      advancedSegments:results.map(result=>result.advanced).filter(Boolean),
      ...(errors.length?{errors}:{}),
    };
  }

  function cleanHtml(html){
    return window.DOMPurify.sanitize(html,{
      ALLOWED_TAGS:['p','h1','h2','h3','h4','h5','h6','br','strong','em','b','i','u','s','strike','sub','sup','span'],
      ALLOWED_ATTR:[
        'data-review-page','class','tabindex','role','contenteditable','aria-haspopup','aria-label',
        'data-cite','data-cite-number','data-cite-form','data-cite-locator','data-verify',
        'data-evidence-hash','data-evidence-quote','data-evidence-location','data-evidence-kind','data-evidence-attachment',
        'data-evidence-boxes','data-evidence-anno','data-evidence-stale','data-evidence-claim',
        'data-evidence-note','data-evidence-updated','data-evidence-url','data-ai-review','data-ai-review-stale'
      ],
      ALLOW_DATA_ATTR:false
    });
  }
  function sourceNode(html){
    const root=document.createElement('div');
    root.innerHTML=cleanHtml(html);
    return root;
  }

  // Use the same text and DOM positions for the submitted article and its editor copy.
  function projectText(root){
    let text='';
    const nodes=[];
    const blocks=/^(ADDRESS|BLOCKQUOTE|DIV|H[1-6]|LI|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL)$/;
    const line=()=>{if(text&&!text.endsWith('\n'))text+='\n';};
    function visit(node){
      if(node.nodeType===Node.TEXT_NODE){
        const start=text.length;
        text+=node.data;
        if(text.length>start)nodes.push({start,end:text.length,node});
        return;
      }
      if(node.nodeType!==Node.ELEMENT_NODE||node.matches('.flow-ghost,[hidden]'))return;
      if(node.tagName==='BR'){line();return;}
      const block=blocks.test(node.tagName);
      if(block)line();
      node.childNodes.forEach(visit);
      if(block)line();
    }
    root.childNodes.forEach(visit);
    return {text:text.trimEnd(),nodes};
  }

  function rangeFor(projection,anchor){
    if(!anchor?.quote||anchor.unique===false)return null;
    const {text,nodes}=projection;
    const start=text.indexOf(anchor.quote);
    if(start<0||text.indexOf(anchor.quote,start+1)>=0)return null;
    const end=start+anchor.quote.length;
    const first=nodes.find(entry=>entry.start<=start&&entry.end>start);
    const last=nodes.find(entry=>entry.start<end&&entry.end>=end);
    if(!first||!last)return null;
    const range=document.createRange();
    range.setStart(first.node,start-first.start);
    range.setEnd(last.node,end-last.start);
    return range;
  }

  function locate(root,anchor){
    const range=rangeFor(projectText(root),anchor);
    if(!range)return false;
    root.focus({preventScroll:true});
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    range.startContainer.parentElement.scrollIntoView({block:'center',behavior:'instant'});
    return range.startContainer.parentElement.closest('[data-review-page]')?.dataset.reviewPage||true;
  }

  function pasted(text){
    return text.replace(/\r\n?/g,'\n').split('\n').map(line=>`<p>${line?escape(line):'<br>'}</p>`).join('');
  }

  async function readSource(file){
    if(file.size>15*1024*1024)throw Error('文件超过 15 MB，可粘贴待审正文。');
    if(/\.docx$/i.test(file.name)){
      const doc=await window.ZHIXU_IMPORT.readDocx(file);
      return {name:file.name,html:doc.html,warnings:[...new Set(doc.warnings)]};
    }
    if(/\.pdf$/i.test(file.name)){
      const pages=await window.ReadingWorkbench.readArticleText(file);
      const skipped=pages.filter(page=>!page.lines.length).length;
      const html=pages.filter(page=>page.lines.length).map(page=>
        `<p data-review-page="${page.number}">${page.lines.map(escape).join('<br>')}</p>`
      ).join('');
      if(!html)throw Error('PDF 没有可提取的文字，请提交 Word 版本或粘贴正文。');
      const warnings=['PDF 按文字导入。请核对提取顺序、图表说明和公式。'];
      if(skipped)warnings.push(`有 ${skipped} 页未提取到文字，请对照原文件核对。`);
      return {name:file.name,html,warnings};
    }
    throw Error('请选择 .docx 或 .pdf 文件。');
  }

  function sourcePreview(source){
    return `<div class="review-source-text editor" tabindex="-1" aria-label="待审文章原文">${cleanHtml(source.html)}</div>`;
  }

  function findingCard(finding,{editor=false,done=false}={}){
    return `<article class="review-finding${done?' review-finding-done':''}" data-review-finding="${escape(finding.id)}">
      ${editor?`<strong>${escape(finding.category)}</strong>`:''}
      ${finding.reason?`<p>${escape(finding.reason)}</p>`:''}
      ${finding.anchor?`<blockquote>${escape(finding.anchor.quote)}</blockquote>`:''}
      ${finding.suggestion?`<p class="review-suggestion"><strong>修改建议</strong> ${escape(finding.suggestion)}</p>`:''}
      <div class="review-finding-actions">
        ${finding.anchor?`<button type="button" class="text-button" data-review-action="locate">${editor?'定位正文':'查看原文'}</button>`:''}
        ${finding.related?`<button type="button" class="text-button" data-review-action="related">查看另一处</button>`:''}
        ${editor&&(finding.suggestion||finding.anchor)?`<button type="button" class="text-button" data-review-action="ai-rewrite">AI 改写</button>`:''}
        ${editor?`<button type="button" class="text-button" data-review-action="done">${done?'标为待处理':'标为已处理'}</button>`:''}
      </div>
    </article>`;
  }

  function handleLocation(event,findings,root,status){
    const button=event.target.closest('button[data-review-action]');
    const id=button?.closest('[data-review-finding]')?.dataset.reviewFinding;
    const finding=findings.find(item=>item.id===id);
    if(!finding||button.dataset.reviewAction==='done')return;
    const anchor=button.dataset.reviewAction==='related'?finding.related:finding.anchor;
    const details=root.closest('details');
    if(details)details.open=true;
    const matched=locate(root,anchor);
    status.textContent=matched===true?'已定位原文。':matched?`已定位到 PDF 第 ${matched} 页的文字。`:'这段原文已修改、位置不唯一或无法定位，请根据引文核对。';
  }

  function open(app){
    const saved=readLatest();
    if(saved&&!resumeSubmission)showReport(app,saved);
    else showSubmission(app);
  }

  function showSubmission(app){
    resumeSubmission=true;
    const currentProj=typeof app.currentProject==='function'?app.currentProject():null;
    const hasCurrentBody=Boolean(currentProj&&projectText(sourceNode(currentProj.html||'')).text.trim());
    app.dialog(`<div class="paper-review-dialog"><h2>论文审阅</h2>
      <p>上传已有文章，或粘贴正文。审完后可把文章和意见一起导入编辑器。</p>
      <form id="paper-review-form" class="form-stack">
        <label>文章标题（可选）<input id="paper-review-title" maxlength="150" value="${escape(draft.title)}"></label>
        <label>上传 Word 或 PDF<input id="paper-review-file" type="file" accept=".docx,.pdf,application/pdf"></label>
        ${hasCurrentBody?`<div class="review-source-shortcuts"><button type="button" class="button small" id="paper-review-use-current">载入当前文稿（含引用）</button><span class="muted">保留正文中的引文标注与题录列表</span></div>`:''}
        <div id="paper-review-uploaded" hidden></div>
        <label id="paper-review-paste">待审正文<textarea id="paper-review-text" rows="7" placeholder="粘贴已有文章的正文">${escape(draft.text)}</textarea></label>
        <label>学校要求、导师意见或自己的想法<textarea id="review-notes" rows="3" maxlength="4000">${escape(draft.notes)}</textarea></label>
        <label class="paper-review-notes-option"><input id="paper-review-use-notes" type="checkbox" ${draft.useNotes?'checked':''}>本次审阅参考备注</label>
        <p class="muted">开始后，千问 Qwen4-Max 和 DeepSeek V4 Pro 会分别审阅待审正文和勾选的备注。报告会标出意见分歧。</p>
        <label class="paper-review-notes-option" id="paper-review-advanced-option" hidden><input id="paper-review-advanced" type="checkbox" disabled><span></span></label>
        <p id="paper-review-status" role="status"></p>
        <div class="dialog-actions">
          ${readLatest()?'<button type="button" class="button" id="paper-review-last">上次报告</button>':''}
          <button type="button" class="button" data-close>关闭</button>
          <button type="submit" class="button primary" id="checklist-ai-run">开始审阅</button>
        </div>
      </form></div>`);
    const form=$('paper-review-form'),title=$('paper-review-title'),file=$('paper-review-file'),body=$('paper-review-text');
    const notes=$('review-notes'),useNotes=$('paper-review-use-notes'),status=$('paper-review-status'),run=$('checklist-ai-run');
    const uploaded=$('paper-review-uploaded');
    const useCurrentBtn=$('paper-review-use-current');
    const modal=form.closest('dialog');
    const alive=()=>form.isConnected&&modal.open;
    let sequence=0,loading=false,request=null;
    const advanced=$('paper-review-advanced'),advancedOption=$('paper-review-advanced-option');
    fetch('/api/review/config').then(response=>response.ok?response.json():null).then(config=>{
      if(!alive()||!config?.advanced)return;
      advancedOption.querySelector('span').textContent=config.advanced.available
        ? '启用二期审阅（逐段最多复核两轮，正文及已勾选的备注也会发送至 LongCat-2.5 终审）'
        : '二期审阅需配置主审、复核及 LongCat-2.5 终审模型。';
      advancedOption.hidden=false;
      advanced.disabled=!config.advanced.available;
    }).catch(()=>{});
    modal.addEventListener('close',()=>{sequence++;request?.abort();},{once:true});
    if(useCurrentBtn){
      useCurrentBtn.onclick=()=>{
        const latestProj=typeof app.currentProject==='function'?app.currentProject():currentProj;
        if(!latestProj)return;
        const records=Array.isArray(latestProj.records)?JSON.parse(JSON.stringify(latestProj.records)):[];
        const cleaned=cleanHtml(latestProj.html||'');
        if(!projectText(sourceNode(cleaned)).text.trim()){status.textContent='当前文稿没有可供审阅的正文。';return;}
        draft.source={
          name:`当前文稿：${latestProj.title||'未命名项目'}`,
          html:cleaned,
          warnings:records.length?[`已附带 ${records.length} 条题录与正文引用，人工导入或报告导入均会保留。`]:[],
          records,
        };
        if(!title.value.trim()&&latestProj.title)draft.title=title.value=String(latestProj.title).slice(0,150);
        showSource();
        status.textContent='已载入当前文稿（含正文引用与题录）。';
      };
    }

    function showSource(){
      $('paper-review-paste').hidden=Boolean(draft.source);
      uploaded.hidden=!draft.source;
      if(!draft.source){uploaded.replaceChildren();return;}
      uploaded.innerHTML=`<div class="review-file-row"><strong>${escape(draft.source.name)}</strong>
        <button type="button" class="text-button" id="paper-review-reset-source">改用粘贴</button></div>
        ${draft.source.warnings.map(message=>`<p class="muted">${escape(message)}</p>`).join('')}
        <details><summary>查看提取的正文</summary>${sourcePreview(draft.source)}</details>`;
      $('paper-review-reset-source').onclick=()=>{
        sequence++;loading=false;run.disabled=false;draft.source=null;file.value='';status.textContent='';
        showSource();body.focus();
      };
    }
    showSource();
    form.oninput=()=>{
      draft={...draft,title:title.value,text:body.value,notes:notes.value,useNotes:useNotes.checked};
    };
    file.onchange=async()=>{
      const selected=file.files[0];
      if(!selected)return;
      const token=++sequence;
      loading=true;run.disabled=true;status.textContent='正在读取文章…';
      try{
        const source=await readSource(selected);
        if(!alive()||sequence!==token)return;
        if(!projectText(sourceNode(source.html)).text.trim())throw Error('文件中没有可供审阅的正文。');
        draft.source=source;
        if(!title.value.trim())draft.title=title.value=selected.name.replace(/\.[^.]+$/,'').slice(0,150);
        showSource();
        status.textContent='已读取文章，可以查看提取结果。';
      }catch(error){
        if(alive()&&sequence===token){file.value='';status.textContent=error.message||'读取文章失败。';}
      }finally{
        if(alive()&&sequence===token){loading=false;run.disabled=false;}
      }
    };
    if($('paper-review-last'))$('paper-review-last').onclick=()=>{request?.abort();showReport(app,readLatest());};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(loading||request)return;
      const source=draft.source||{name:'粘贴的正文',html:pasted(body.value),warnings:[]};
      const text=projectText(sourceNode(source.html)).text;
      if(!text.trim()){status.textContent='请上传文章或粘贴待审正文。';return;}
      if(text.length>maxLimit){status.textContent=`单次审阅最多 ${maxLimit.toLocaleString()} 字，可以拆分章节后审阅。`;return;}
      const submitted={
        id:app.id(),title:title.value.trim()||'待审文章',source,
        notes:notes.value,useNotes:useNotes.checked
      };
      request=new AbortController();
      const controller=request;
      const useAdvanced=!advanced.disabled&&advanced.checked;
      const fields=[title,file,body,notes,useNotes,run,uploaded.querySelector('button'),...(advanced.disabled?[]:[advanced])].filter(Boolean);
      fields.forEach(field=>field.disabled=true);
      const chunks=splitReviewChunks(text);
      status.textContent=useAdvanced?'正在交叉审阅，完成复核后将进行独立终审…':chunks.length>1?`文稿较长，将分 ${chunks.length} 段交叉审阅…`:'两个模型正在分别审阅文章…';
      try{
        const chunkResults=[];
        for(let c=0;c<chunks.length;c++){
          if(chunks.length>1)status.textContent=(useAdvanced?'二期审阅':'两个模型正在分段审阅文章')+'（第 '+(c+1)+' / '+chunks.length+' 段）…';
          const payloadText=!useAdvanced&&chunks.length>1?`[全文分段定位：第 ${c+1}/${chunks.length} 段]\n${chunks[c]}`:chunks[c];
          const response=await fetch('/api/review/run',{
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({text:payloadText,notes:submitted.useNotes?submitted.notes:'',...(useAdvanced?{mode:'advanced'}:{})}),signal:controller.signal
          });
          const resJson=await response.json();
          if(!response.ok)throw Error([resJson.error||'审阅失败，请重试。',...(resJson.errors||[])].join(' '));
          if(resJson.version!=='review-2.1'||!Array.isArray(resJson.items)||resJson.items.length!==5||
            !resJson.items.every(item=>Array.isArray(item.findings))){
            throw Error('审阅服务需要更新，请重新启动工作台。');
          }
          chunkResults.push(resJson);
        }
        const result=mergeChunkResults(chunkResults);
        if(!alive())return;
        const entry={...submitted,result};
        showReport(app,entry,remember(entry)?'':'报告已生成。浏览器存储空间不足，可现在导入编辑器。');
      }catch(error){
        if(alive()&&!controller.signal.aborted){
          const rawMsg=error.message||'双模型审阅失败，请重试。';
          status.textContent=`${rawMsg} 可重试，或点击「人工审阅：导入编辑器」带回原稿、引用与备注。`;
          const host=status.closest('form')||status.closest('dialog');
          const actions=host&&host.querySelector('.dialog-actions');
          if(actions){
            let manual=actions.querySelector('#paper-review-manual');
            if(!manual){
              manual=document.createElement('button');
              manual.type='button';manual.className='button';manual.id='paper-review-manual';
              manual.textContent='人工审阅：导入编辑器';
              actions.insertBefore(manual,actions.firstChild);
            }
            manual.onclick=()=>{
              const err=app.importPaper({
                title:title.value.trim()||submitted.title,
                html:cleanHtml(submitted.source.html),
                materials:Array.isArray(submitted.source.records)?JSON.parse(JSON.stringify(submitted.source.records)):[],
                paperReview:{
                  id:submitted.id,source:submitted.source.name,notes:notes.value,findings:[],summary:[],
                  manualFallback:true,failureReason:rawMsg,
                }
              });
              if(err)status.textContent=err;
            };
          }
        }
      }finally{
        request=null;
        if(alive())fields.forEach(field=>field.disabled=false);
      }
    };
  }

  function advancedDetails(segments) {
    if(!segments?.length)return '';
    const reviewState={completed:'独立终审已完成',unavailable:'终审未启用，沿用交叉审阅结论',failed:'终审未完成，沿用交叉审阅结论'};
    return '<details class="paper-review-context review-advanced-history"><summary>复核与终审记录</summary>'+segments.map((segment,index)=>{
      const title=segments.length>1?'第 '+(index+1)+' 段 · ':'';
      const rounds=Array.isArray(segment.rounds)?segment.rounds:[];
      return '<p><strong>'+escape(title+(reviewState[segment.status]||'终审状态待核实'))+'</strong> · '+escape(segment.model||'')+' · '+rounds.length+' 轮复核</p>'+
        rounds.map(round=>'<details><summary>第 '+escape(round.number)+' 轮</summary><ul>'+
          (round.after||[]).map(pair=>'<li>'+escape(pair.first.name)+' · 主审 '+escape(statusLabel(pair.first.status))+'：'+escape(pair.first.reason)+'；复核 '+escape(statusLabel(pair.second.status))+'：'+escape(pair.second.reason)+'</li>').join('')+
          '</ul>'+((round.errors||[]).length?'<p>'+escape(round.errors.join(' '))+'</p>':'')+'</details>').join('');
    }).join('')+'</details>';
  }

  function showReport(app,entry,message=''){
    resumeSubmission=false;
    const {source,result}=entry;
    const findings=orderedItems(result);
    const [primaryModel,secondaryModel]=result.models?.length===1?[null,result.models[0]]:result.models||[];
    const advanced=result.advancedSegments||[result.advanced].filter(Boolean);
    const reviewMode=advanced.length
      ? advanced.every(segment=>segment.status==='completed')?'交叉审阅与独立终审':'二期审阅，部分终审待核实'
      : result.items.every(item=>item.primary&&item.secondary)?'双模型交叉审阅':'单模型审阅，结论待核实';
    app.dialog(`<div class="paper-review-dialog" id="paper-review-report">
      <h2 tabindex="-1">论文审阅</h2><h3 class="review-article-title">${escape(entry.title)}</h3>
      <p class="muted">${escape(source.name)} · ${reviewMode} · ${findings.length} 条意见</p>
      ${result.errors?.length?`<p class="muted">部分模型未完成，相关结论待核实。 ${escape(result.errors.join(' '))}</p>`:''}
      ${advancedDetails(advanced)}
      ${entry.notes?`<details class="paper-review-context"><summary>审阅备注${entry.useNotes?'':'（本次未用于模型审阅）'}</summary><p>${escape(entry.notes)}</p></details>`:''}
      <details class="paper-review-context" id="paper-review-source"><summary>查看提交的正文</summary>
        ${source.warnings.map(warning=>`<p class="muted">${escape(warning)}</p>`).join('')}${sourcePreview(source)}
      </details>
      <div class="review-ai-results">${result.items.map(item=>`<section class="review-ai-result">
        <h4>${escape(item.name)}<span class="review-status-label">${escape(statusLabel(item.status))}</span></h4>
        <p>${escape(item.reason)}</p>
        ${item.findings.map(finding=>findingCard(finding)).join('')}
        ${item.primary||item.secondary?`<details><summary>模型依据</summary>
          ${item.primary?`<p><strong>${escape(primaryModel||'主模型')} · ${escape(statusLabel(item.primary.status))}</strong> ${escape(item.primary.reason||'尚未完成')}</p>`:''}
          ${item.secondary?`<p><strong>${escape(secondaryModel||'第二模型')} · ${escape(statusLabel(item.secondary.status))}</strong> ${escape(item.secondary.reason||'尚未完成')}</p>`:''}</details>`:''}
      </section>`).join('')}</div>
      <p id="paper-review-status" role="status">${escape(message)}</p>
      <div class="dialog-actions">
        <button type="button" class="button" id="paper-review-another">审阅另一篇</button>
        <button type="button" class="button" data-close>关闭</button>
        <button type="button" class="button primary" id="paper-review-import">导入编辑器</button>
      </div>
    </div>`);
    const root=$('paper-review-report'),preview=root.querySelector('.review-source-text'),status=$('paper-review-status');
    root.querySelector('h2').focus({preventScroll:true});
    root.onclick=event=>handleLocation(event,findings,preview,status);
    $('paper-review-another').onclick=()=>{
      draft={title:'',text:'',source:null,notes:'',useNotes:true};
      showSubmission(app);
    };
    $('paper-review-import').onclick=()=>{
      const error=app.importPaper({
        title:entry.title,html:cleanHtml(source.html),
        materials:Array.isArray(source.records)?JSON.parse(JSON.stringify(source.records)):[],
        paperReview:{
          id:entry.id,source:source.name,notes:entry.notes,findings,
          summary:result.items.map(({name,status,reason})=>({name,status,reason})),
          ...(advanced.length?{advanced}:{}),
        }
      });
      if(error)status.textContent=error;
    };
  }

  // AI 改写：按审阅意见生成改写草稿，差异预览后由用户确认再写回正文。
  // 约束：不自动覆盖、不生成 [文献N] 标记、不触碰核验状态。
  async function aiRewrite(finding,project,save,helpers,status){
    const bridge=window.ZhixuAIBridge;
    if(!bridge||!helpers.dialog){status.textContent='AI 改写不可用：缺少调用桥或对话框。';return}
    const original=finding.anchor?.quote||'';
    const prompt=[
      '你是论文润色助手。请根据审阅意见改写下面这段正文，使其更准确、清晰。',
      '要求：只输出改写后的正文段落本身；不要添加任何 [文献N]、引用标记、标题或解释；保持学术语气；不要虚构数据或文献。',
      '',
      '【审阅意见】'+(finding.reason||'（未给出原因）'),
      finding.suggestion?'【修改建议】'+finding.suggestion:'',
      '',
      '【原文】',
      original||'（无原文摘录，请仅依据审阅意见给出一段通用的改写建议供参考）',
    ].filter(Boolean).join('\n');
    status.textContent='正在生成改写草稿…';
    try{
      const rewritten=await bridge.chat([{role:'user',content:prompt}]);
      if(!rewritten||!rewritten.trim())throw new Error('AI 未返回改写内容');
      helpers.dialog(`<h2>AI 改写预览</h2>
        <p class="muted">请核对后再决定是否应用。应用只会替换正文中匹配的原文片段，不会修改引用与核验标记。</p>
        <div class="review-rewrite-compare">
          <section><h4>原文</h4><blockquote>${escape(original||'（无原文摘录）')}</blockquote></section>
          <section><h4>改写草稿</h4><blockquote id="review-rewrite-text">${escape(rewritten.trim())}</blockquote></section>
        </div>
        <p class="muted">若原文在正文中不唯一或已被修改，应用会失败，请手动处理。</p>
        <div class="dialog-actions"><button type="button" class="button" data-close>取消</button><button type="button" class="button primary" id="review-rewrite-apply">应用到正文</button></div>`);
      const apply=$('review-rewrite-apply');
      if(!apply)return;
      apply.onclick=async()=>{
        const editor=helpers.editor||$('editor');
        if(!editor||!finding.anchor){status.textContent='缺少可定位的原文，无法应用。';return}
        const range=rangeFor(projectText(editor),finding.anchor);
        if(!range){status.textContent='原文片段在正文中不唯一或已变化，未能应用，请手动修改。';$('dialog').close();return}
        if(window.workbenchActiveProject()!==project){status.textContent='文稿已切换，请重新审阅。';return}
        apply.disabled=true;
        const ok=await window.workbenchApplyAI(()=>{
          range.deleteContents();
          range.insertNode(document.createTextNode(rewritten.trim()));
        });
        apply.disabled=false;
        if(!ok){status.textContent='保存失败，改写未应用。';$('dialog').close();return}
        window.workbenchOperations?.record('审阅意见 AI 改写','成功',finding.id||'');
        $('dialog').close();
        status.textContent='改写已应用到正文，请检查引用与核验标记。';
      };
    }catch(e){
      window.workbenchOperations?.record('审阅意见 AI 改写','失败',e.message);
      status.textContent='AI 改写失败：'+e.message;
    }
  }

  function renderEditor(project,save,helpers={}){
    const content=$('paper-review-panel').querySelector('.paper-review-editor-content'),data=project?.paperReview;
    if(!data||!Array.isArray(data.findings)){content.replaceChildren();content.onclick=null;return;}
    const completed=data.completed||{};
    const done=data.findings.filter(finding=>completed[finding.id]).length;
    content.innerHTML=`<p class="paper-review-progress" role="status">已处理 ${done} / ${data.findings.length} 条</p>
      ${advancedDetails(data.advanced)}
      ${data.manualFallback?`<p class="paper-review-manual-banner" role="note">人工审阅回退模式：已完整保留原稿、正文引用与审阅备注。${data.failureReason?`（原因：${escape(data.failureReason)}）`:''}</p>`:''}
      ${data.summary?.length?`<details class="paper-review-context"><summary>五项审阅结论</summary>
        <ul class="paper-review-summary">${data.summary.map(item=>`<li><strong>${escape(item.name)} · ${escape(statusLabel(item.status))}</strong><p>${escape(item.reason)}</p></li>`).join('')}</ul>
      </details>`:''}
      ${data.notes?`<details class="paper-review-context"${data.manualFallback?' open':''}><summary>审阅备注</summary><p>${escape(data.notes)}</p></details>`:''}
      ${data.findings.length?data.findings.map(finding=>findingCard(finding,{editor:true,done:completed[finding.id]})).join(''):`<p class="muted">${data.manualFallback?'当前为人工回退审阅，可对照上方备注在编辑器中直接修改，所有引文标记均已保留。':'这份报告没有可逐条处理的修改意见。'}</p>`}
      <p class="paper-review-editor-status" role="status"></p>`;
    const status=content.querySelector('.paper-review-editor-status');
    content.onclick=event=>{
      const action=event.target.closest('[data-review-action]');
      if(action?.dataset.reviewAction==='ai-rewrite'){
        const id=action.closest('[data-review-finding]').dataset.reviewFinding;
        const finding=data.findings.find(item=>item.id===id);
        if(finding)aiRewrite(finding,project,save,helpers,status);
        return;
      }
      const button=event.target.closest('[data-review-action="done"]');
      if(!button){handleLocation(event,data.findings,$('editor'),status);return;}
      const id=button.closest('[data-review-finding]').dataset.reviewFinding;
      const next={...completed};
      if(next[id])delete next[id];
      else next[id]=true;
      const previous=data.completed;
      data.completed=next;
      if(!save()){data.completed=previous;status.textContent='处理状态未保存，请重试。';return;}
      renderEditor(project,save,helpers);
      content.querySelector(`[data-review-finding="${CSS.escape(id)}"] [data-review-action="done"]`)?.focus({preventScroll:true});
    };
  }

  window.WorkbenchPaperReview={open,renderEditor,prepareLocator(root){
    const projection=projectText(root);
    return anchor=>rangeFor(projection,anchor);
  },reset(){
    latest=undefined;resumeSubmission=false;draft={title:'',text:'',notes:'',useNotes:true,source:null};
  }};
})();
