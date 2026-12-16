// This module is loaded on first use. A preview is never inserted into the editor.
function confirmChange(range,text,title){
  const modal=document.createElement('dialog');
  modal.className='ai-write-preview';
  modal.setAttribute('aria-labelledby','ai-write-title');
  modal.innerHTML='<h2 id="ai-write-title"></h2><p class="muted"></p><div class="ai-write-diff"><section><h3>原选段</h3><del></del></section><section><h3>拟写入</h3><ins></ins></section></div><div class="dialog-actions"><button type="button" class="button" id="ai-write-cancel" autofocus>取消</button><button type="button" class="button primary" id="ai-write-confirm">确认写入</button></div>';
  const old=range.toString();
  modal.querySelector('h2').textContent=old?'替换选段':'插入正文';
  modal.querySelector('p').textContent=title;
  const block=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement;
  const context=block.closest('p,li,h1,h2,h3,h4,h5,h6');
  if(!old){
    modal.querySelector('h3').textContent='插入位置';
    let where='光标处';
    if(context){
      const prefix=range.cloneRange();prefix.selectNodeContents(context);prefix.setEnd(range.startContainer,range.startOffset);
      const offset=prefix.toString().length;
      where=context.textContent.slice(Math.max(0,offset-60),offset)+' ▏'+context.textContent.slice(offset,offset+60);
    }
    modal.querySelector('del').className='ai-write-context';
    modal.querySelector('del').textContent=where;
  }else modal.querySelector('del').textContent=old;
  modal.querySelector('ins').textContent=text;
  return new Promise(resolve=>{
    modal.onclose=()=>{modal.remove();resolve(modal.returnValue==='apply')};
    modal.querySelector('#ai-write-confirm').onclick=()=>modal.close('apply');
    modal.querySelector('#ai-write-cancel').onclick=()=>modal.close();
    document.body.append(modal);
    modal.showModal();
  });
}

export function createWriteback({editor,current,save,update,toast,after,getState,capture:takeSnapshot}){
  let busy=false;
  const history=new WeakMap();
  const undo=document.createElement('button');
  undo.type='button';undo.className='button small';undo.id='ai-write-undo';
  undo.textContent='撤销 AI 写回';undo.hidden=true;
  document.querySelector('[data-editor-command="undo"]').before(undo);
  const capture=p=>({html:editor.innerHTML,records:p.records,paperOutline:p.paperOutline,writingFollowups:p.writingFollowups});
  const signature=p=>JSON.stringify([p.records,p.paperOutline,p.writingFollowups]);
  function sync(){
    const p=current(), item=history.get(p);
    undo.hidden=!item || item.html!==editor.innerHTML || item.sig!==signature(p);
  }
  editor.addEventListener('input',()=>{undo.hidden=true});
  function restore(p,old){
    Object.assign(p,old);
    editor.innerHTML=old.html;
    update();
  }
  async function commit(p,mutate,reverting=false){
    const snapshots=getState().snapshots;
    const saved=snapshots[p.id];
    const snap=takeSnapshot(p,false);
    const before=capture(p);
    const inert=editor.inert;
    editor.inert=true;
    undo.disabled=true;
    try{
      if(!reverting && saved?.[0]?.html!==snap.html)snapshots[p.id]=[snap,...(saved||[])].slice(0,40);
      mutate(p);
      update();
      p.html=editor.innerHTML;
      if(!await save())throw Error('未能保存');
      if(reverting)history.delete(p);
      else history.set(p,{before,html:p.html,sig:signature(p)});
    }catch{
      if(saved)snapshots[p.id]=saved;else delete snapshots[p.id];
      if(current()===p)restore(p,before);
      else Object.assign(p,before);
      toast('保存失败，已还原本次操作，请重试。');
      return false;
    }finally{
      editor.inert=inert;
      undo.disabled=false;
      sync();
    }
    if(current()===p)after();
    toast(reverting?'已撤销 AI 写回':'已写入正文并保存');
    return true;
  }
  async function apply(mutate,preview){
    const p=current();
    if(!p||busy||editor.querySelector('.flow-ghost'))return false;
    busy=true;
    try{
      const html=editor.innerHTML,meta=signature(p);
      if(preview && !await confirmChange(preview.range,preview.text,p.title))return false;
      if(p!==current() || html!==editor.innerHTML || signature(p)!==meta ||
          (preview && (!editor.contains(preview.range.commonAncestorContainer)||preview.range.toString()!==preview.old))){
        toast('文稿或选段已变化，请重新选择。');return false;
      }
      return await commit(p,mutate);
    }finally{busy=false;}
  }
  async function revert(){
    const p=current(),item=history.get(p);
    if(busy||!item)return false;
    sync();
    if(undo.hidden){toast('写回后内容已变化，已保留当前修改。');return false;}
    busy=true;
    try{return await commit(p,()=>restore(p,item.before),true)}
    finally{busy=false;}
  }
  undo.onclick=revert;
  function track(p,prior){
    if(p!==current())return;
    const {html,records,paperOutline,writingFollowups}=prior;
    history.set(p,{before:{html,records,paperOutline,writingFollowups},html:editor.innerHTML,sig:signature(p)});
    sync();
  }
  return {apply,sync,revert,track};
}
