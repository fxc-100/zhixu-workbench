// Derived page indexes stay in this origin. Only the citation and its source digest travel in backups.
const {FileStore,WorkspaceStore}=window.ZhixuStore;
const normalized=value=>String(value||'').normalize('NFKC').replace(/\s+/gu,'');
const inflight=new Map();
const originals=record=>(record?.attachments||[]).filter(a=>a.id && (['application/pdf','application/xml','text/xml','text/plain','text/html'].includes(a.type)||/\.(pdf|html?|xml|txt)$/i.test(a.name||'')));
const keyFor=id=>'fulltext:'+id;
const label=(number,format)=>format==='PDF'?'PDF 第 '+number+' 页':format+' 第 '+number+' 段';
function sections(format,text){
  if(format==='XML'){
    const doc=new DOMParser().parseFromString(text,'application/xml');
    const body=doc.querySelector('article > body');
    if(doc.querySelector('parsererror')||!body)throw Error('无法解析原文 XML。');
    return [...body.querySelectorAll('p')].filter(p=>!p.matches('p p')).map(p=>p.textContent);
  }
  if(format==='HTML'){
    const template=document.createElement('template');
    template.innerHTML=text;
    template.content.querySelectorAll('script,style,noscript,template,iframe,object').forEach(el=>el.remove());
    template.content.querySelectorAll('p,div,br,li,h1,h2,h3,tr').forEach(el=>el.after('\n'));
    text=template.content.textContent;
  }
  return text.split(/\r?\n/);
}
const version=1;
async function load(id){
  const entry=await FileStore.get(id);
  if(!entry?.blob)throw Error('原件不可用，请重新关联附件。');
  const bytes=await entry.blob.arrayBuffer();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  const key=keyFor(id);
  const cached=await WorkspaceStore.get('meta',key);
  if(cached?.digest===digest && cached.version===version)return cached;
  const ext=/\.(pdf|html?|xml|txt)$/i.exec(entry.name||'')?.[1].toLowerCase();
  const format=ext==='pdf'?'PDF':ext==='htm'||ext==='html'?'HTML':ext==='xml'?'XML':ext==='txt'?'TXT':
    entry.type==='text/html'?'HTML':/^(application|text)\/xml$/.test(entry.type)?'XML':entry.type==='text/plain'?'TXT':'PDF';
  let rows;
  if(format==='PDF'){
    const pages=await window.ReadingWorkbench.readArticleText(entry.blob).catch(()=>{throw Error('无法解析 PDF，请检查文件是否损坏或加密。')});
    rows=pages.map(({number,lines})=>({number,text:lines.join('\n')}));
  }else{
    rows=sections(format,await entry.blob.text()).map(s=>s.trim()).filter(Boolean).map((text,i)=>({number:i+1,text}));
  }
  if(!rows.some(p=>normalized(p.text)))throw Error('没有可提取文字，请换用带文字层的原件。');
  const index={key,digest,version,format,pages:rows};
  await WorkspaceStore.put('meta',index);
  window.dispatchEvent(new CustomEvent('zhixu-indexed',{detail:id}));
  return index;
}
function indexFor(id){
  if(!inflight.has(id))inflight.set(id,load(id).finally(()=>inflight.delete(id)));
  return inflight.get(id);
}
export async function verify(record,id,location,quote,hash){
  if(!originals(record).some(a=>a.id===id))throw Error('请先关联并选择原文附件。');
  const index=await indexFor(id);
  const isPdf=index.format==='PDF';
  const number=Number((isPdf?/^\s*(?:PDF\s*)?第?\s*(\d+)\s*页?\s*$/i:/^\s*(?:(?:TXT|HTML|XML)\s*)?第?\s*(\d+)\s*段\s*$/i).exec(location)?.[1]);
  if(!number)throw Error(isPdf?'请填写准确页码，例如 PDF 第 2 页。':'请从检索结果选择原文段落。');
  if(hash && hash!==index.digest)throw Error('原件已更换，请重新核对。');
  const page=index.pages.find(p=>p.number===number);
  if(!page || !normalized(quote) || !normalized(page.text).includes(normalized(quote)))throw Error('在指定位置未找到完整摘录，请从原文重新取证。');
  return {hash:index.digest,location:label(number,index.format)};
}

function button(text,action){
  const el=document.createElement('button');
  el.type='button';el.className='button small';el.textContent=text;el.onclick=action;
  return el;
}
export function mount(root,records,{cite,read,checked}){
  const sources=records.flatMap(record=>originals(record).map(file=>({file,record})));
  const single=records.length===1;
  root.innerHTML='<div class="evidence-head"><strong data-stage></strong><span role="status"></span></div>';
  const stage=root.querySelector('strong'),status=root.querySelector('[role=status]');
  stage.textContent=single?'已收录':'全文检索';
  if(!sources.length){status.textContent='请关联 PDF、HTML、XML 或 TXT 原件';return;}
  const select=document.createElement('select');
  select.setAttribute('aria-label','证据来源');
  select.id='evidence-source';
  sources.forEach(({file})=>select.add(new Option(file.name||'PDF 原文',file.id)));
  if(cite?.dataset.evidenceAttachment)select.value=cite.dataset.evidenceAttachment;
  if(single)root.append(select);
  const controls=document.createElement('div');
  controls.className='evidence-controls';
  const query=document.createElement('input');
  query.type='search';query.placeholder='关键词、页码或段号';query.setAttribute('aria-label','全文关键词或页码');
  const hits=document.createElement('div');
  hits.className='evidence-hits';
  const active=()=>single?sources.filter(x=>x.file.id===select.value):sources;
  const alive=()=>root.isConnected && root.closest('dialog')?.open;
  let generation=0;
  async function refresh(){
    const fileId=select.value;
    const row=single && fileId && await WorkspaceStore.get('meta',keyFor(fileId));
    if(!alive() || fileId!==select.value)return;
    if(single)stage.textContent=checked?.(fileId)?'已核对证据':row?.version===version?'已提取全文':'已收录';
    status.textContent=single && row?.pages?row.pages.length+(row.format==='PDF'?' 页':' 段'):'';
  }
  const stop=button('停止',()=>{generation++;busy(false);status.textContent='已停止检索';});
  const find=button('检索全文',search);
  function busy(on){stop.hidden=!on;find.disabled=on;select.disabled=on;query.disabled=on;}
  busy(false);
  function showPage(record,id,page,q,format){
    const row=document.createElement('section');
    const text=page.text.trim(),excerpt=document.createElement('p');
    const pos=/^\d+$/.test(q)?0:text.toLowerCase().indexOf(q);
    const start=Math.max(0,pos-55);
    excerpt.textContent=(start?'…':'')+text.slice(start,start+180)+(text.length>start+180?'…':'');
    const location=label(page.number,format);
    const jump=button((single?'':record.title+' · ')+location,()=>read(record,{attachmentId:id,location,quote:q&&!/^\d+$/.test(q)&&pos>=0?text.slice(pos,pos+q.length):text.slice(0,40)}));
    jump.classList.add('evidence-jump');
    row.append(jump,excerpt);
    if(cite)row.append(button('使用这段原文',()=>{
      const selection=window.getSelection();
      const selected=selection?.rangeCount && excerpt.contains(selection.getRangeAt(0).commonAncestorContainer)?selection.toString().trim():'';
      document.getElementById('cite-quote').value=selected && text.includes(selected)?selected:text.slice(start,start+180);
      document.getElementById('cite-location').value=location;
      document.getElementById('cite-evidence-status').textContent='';
      status.textContent='请核对摘录与正文论点';
    }));
    hits.append(row);
  }
  async function search(){
    if(find.disabled)return;
    const list=active(),q=query.value.trim().toLowerCase(),run=++generation;
    if(!list.length){status.textContent='请选择原件';return;}
    if(!single && !q){query.focus();status.textContent='请输入关键词或页码';return;}
    busy(true);hits.replaceChildren();
    let failures=0,error='',shown=0;
    const matches=[];
    function more(){
      if(run!==generation)return;
      hits.querySelector('.evidence-more')?.remove();
      const end=Math.min(shown+30,matches.length);
      while(shown<end)showPage(...matches[shown++]);
      if(shown<matches.length){
        const next=button('显示更多（剩余 '+(matches.length-shown)+' 处）',more);
        next.classList.add('evidence-more');
        hits.append(next);
      }
    }
    try{
      for(const [i,{record,file}] of list.entries()){
        if(!alive()||run!==generation)return;
        status.textContent='读取原文 '+(i+1)+' / '+list.length;
        try{
          const index=await indexFor(file.id);
          if(!alive()||run!==generation)return;
          if(single)stage.textContent=checked?.(file.id)?'已核对证据':'已提取全文';
          for(const page of index.pages){
            if(!page.text.trim())continue;
            if(q && (/^\d+$/.test(q)?page.number!==Number(q):!normalized(page.text).toLowerCase().includes(normalized(q))))continue;
            matches.push([record,file.id,page,q,index.format]);
          }
        }catch(e){failures++;error=e.message;}
      }
      if(run!==generation)return;
      more();
      status.textContent=single && failures?error:(matches.length?'命中 '+matches.length+' 处':'未找到匹配内容')+(failures?'，'+failures+' 份原件不可用':'');
    }finally{if(run===generation)busy(false)}
  }
  select.onchange=()=>{hits.replaceChildren();refresh().catch(()=>{status.textContent='读取索引失败，请重新检索'});};
  query.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();search()}};
  controls.append(query,find,stop);
  root.append(controls,hits);
  select.onchange();
}
