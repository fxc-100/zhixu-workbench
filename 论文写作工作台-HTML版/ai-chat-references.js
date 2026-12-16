(() => {
  'use strict';

  window.initWorkbenchChatReferences = ({editor, project, status}) => {
    const app = window.workbenchChatReferences;
    const mime = 'application/x-zhixu-editor';
    const returnReader = document.getElementById('panel-chat-reader');
    const panel = document.getElementById('workspace-assistant');
    const reader = document.createElement('section');
    reader.id = 'chat-reader';
    reader.hidden = true;
    reader.setAttribute('aria-labelledby', 'chat-reader-title');
    reader.innerHTML = `
      <div class="chat-reader-header">
        <h3 id="chat-reader-title"></h3>
        <div class="chat-reference-actions" data-reader-controls></div>
        <p role="status" data-reader-status></p>
      </div>
      <iframe title="文献 PDF 原件" hidden></iframe>
      <div class="chat-reader-pages" hidden></div>`;
    panel.append(reader);
    const heading = reader.querySelector('h3');
    const controls = reader.querySelector('[data-reader-controls]');
    const readerStatus = reader.querySelector('[data-reader-status]');
    const pages = reader.querySelector('.chat-reader-pages');
    const frame = reader.querySelector('iframe');
    const preview = document.createElement('div');
    preview.className = 'chat-reference-preview';
    preview.setAttribute('popover','manual');
    preview.setAttribute('role','dialog');
    preview.setAttribute('aria-label','文献引用');
    document.body.append(preview);
    const citationPattern=/\[文献\s*(\d+)\]|【文献\s*(\d+)】|［文献\s*(\d+)］/g;
    const webCitationPattern=/\[网页\s*(\d+)\]|【网页\s*(\d+)】|［网页\s*(\d+)］/g;
    const messageActions = new WeakMap();
    let editorPosition, drag, reading, trigger, hideTimer, selectedAction, insertMenu;
    let pinned = false, readerProject = project();

    function button(label, action) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'button small';
      el.textContent = label;
      el.onclick = action;
      return el;
    }

    function urlOf(value) {
      try {
        const url = new URL(value);
        if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
      } catch {}
      return '';
    }

    function originalLink(record) {
      return urlOf(record.url) || (/^10\.\d{4,9}\/\S+$/i.test(record.doi)
        ? 'https://doi.org/' + record.doi.split('/').map(encodeURIComponent).join('/')
        : '');
    }

    function link(url, label) {
      const anchor = document.createElement('a');
      anchor.className = 'button small';
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = label;
      return anchor;
    }

    function selectionInside(el) {
      const selection = getSelection();
      if (!selection?.rangeCount || !el.contains(selection.anchorNode) || !el.contains(selection.focusNode)) return '';
      return selection.toString().trim();
    }

    document.addEventListener('selectionchange', () => {
      const selection = getSelection();
      const anchor = selection?.anchorNode;
      const content = (anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement)
        ?.closest('.ai-message-content');
      const action = (content && replySelection(content) && messageActions.get(content)) || null;
      if (selectedAction !== action) {
        selectedAction?.showSelection(false);
        selectedAction = action;
        selectedAction?.showSelection(true);
      }
      if (!project() || !selection?.rangeCount || !editor.contains(selection.focusNode) || !editor.contains(selection.anchorNode)) return;
      const range = selection.getRangeAt(0).cloneRange();
      range.collapse(false);
      editorPosition = {project: project(), range};
    });

    function insertionRange(event) {
      let range;
      if (event) {
        const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY);
        if (caret) {
          range = document.createRange();
          range.setStart(caret.offsetNode, caret.offset);
        } else {
          range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
        }
      } else if (editorPosition?.project === project()) {
        range = editorPosition.range.cloneRange();
      }
      if (!range || !editor.contains(range.startContainer)) {
        range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
      }
      const start = range.startContainer;
      const noneditable = (start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement)
        ?.closest('[contenteditable="false"]');
      if (noneditable && editor.contains(noneditable)) range.setStartAfter(noneditable);
      range.collapse(true);
      return range;
    }

    function hasInsertionTarget() {
      if (project() && editor.isContentEditable && editor.getClientRects().length && !editor.closest('.chat-workflow-open')) return true;
      status.textContent = '请先打开文档，在正文中选择插入位置。';
      return false;
    }

    function insert(payload, event) {
      if (!hasInsertionTarget()) return false;
      if (payload.excerpt?.text.length > 5000) {
        readerStatus.textContent = '请选择 5000 字以内的原文片段。';
        return false;
      }
      const range = insertionRange(event);
      if (payload.record) {
        if(!payload.excerpt?.attachmentId){
          status.textContent=readerStatus.textContent='请下载或上传原始 PDF，并从原文选择摘录后再插入引用。';
          return false;
        }
        const ok = app.insertReference(payload.record, range, payload.excerpt);
        if (!ok) status.textContent = readerStatus.textContent = '引用保存失败，请检查浏览器存储空间。';
        return ok;
      }
      if(payload.parts?.some(part=>part.record&&!part.evidence?.attachmentId)){
        status.textContent='回复中的资料还缺原文摘录。请先在原文中取证，再插入引用。';
        return false;
      }
      app.insertReply(payload.parts || [{text:payload.text}], range).then(ok=>{
        status.textContent=ok?'已插入正文并保存。':'未写入，原文已保留。';
      });
      return true;
    }

    function beginDrag(event, payload) {
      if (!event.dataTransfer || !payload) {
        event.preventDefault();
        return;
      }
      drag = {...payload, project:project()};
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData(mime, '1');
      const text = payload.text || payload.excerpt?.text;
      if (text) event.dataTransfer.setData('text/plain', text);
    }

    function canDrop(event) {
      return drag && project() && drag.project === project() && event.dataTransfer?.types.includes(mime);
    }
    editor.addEventListener('dragover', event => {
      if (!canDrop(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      editor.classList.add('chat-drop-target');
    });
    editor.addEventListener('dragleave', event => {
      if (!editor.contains(event.relatedTarget)) editor.classList.remove('chat-drop-target');
    });
    editor.addEventListener('drop', event => {
      if (!event.dataTransfer?.types.includes(mime)) return;
      event.preventDefault();
      if (canDrop(event) && insert(drag, event)) closePreview();
      drag = null;
      editor.classList.remove('chat-drop-target');
    });
    document.addEventListener('dragend', () => {
      drag = null;
      editor.classList.remove('chat-drop-target');
    });

    function replySelection(text) {
      const selection = getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return null;
      const range = selection.getRangeAt(0);
      return text.contains(range.commonAncestorContainer) && selection.toString().trim() ? range : null;
    }

    function replyPayload(text, records, range) {
      const clone = document.createElement('div');
      clone.className = text.className;
      clone.inert = true;
      clone.style.cssText = 'position:fixed;left:-200vw;top:0;opacity:0;pointer-events:none';
      if (range) {
        const copy = range.cloneRange();
        const markerAt = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)
          ?.closest('[data-chat-citation], .chat-unresolved-citation');
        const first = markerAt(copy.startContainer), last = markerAt(copy.endContainer);
        if (first) copy.setStartBefore(first);
        if (last) copy.setEndAfter(last);
        range = copy;
      }
      const contents = range ? range.cloneContents() : text.cloneNode(true);
      clone.append(...contents.childNodes);
      const citations = [];
      let delimiter = '\uE000';
      while(clone.textContent.includes(delimiter))delimiter+='\uE000';
      clone.querySelectorAll('.chat-unresolved-citation').forEach(node => node.remove());
      for(const node of clone.querySelectorAll('[data-chat-citation]')){
        const record=records?.[Number(node.dataset.chatCitation)];
        if(!record)continue;
        citations.push(record);
        node.replaceWith(delimiter+citations.length+delimiter);
      }
      document.body.append(clone);
      const value=clone.innerText.trim();
      clone.remove();
      if(!citations.length)return value?{text:value}:null;
      const chunks=value.split(delimiter);
      const parts = chunks.map((chunk,index)=>index%2?{record:citations[Number(chunk)-1]}:{text:chunk});
      return {parts,text:chunks.map((chunk,index)=>index%2?citations[Number(chunk)-1].title:chunk).join('')};
    }

    function replySections(text) {
      const labels = /^(?:[一二三四五六七八九十\d]+[、.．]\s*)?(摘要|关键词|引言|绪论|研究背景|文献综述|研究方法|方法|研究结果|结果|讨论|结论|参考文献|Abstract|Keywords|Introduction|Background|Methods|Results|Discussion|Conclusions?|References)(?=\s*(?:[:：]|$))/i;
      const headings = [];
      for (const block of text.children) {
        if (/^H[1-6]$/.test(block.tagName)) {
          const title = block.textContent.trim();
          if (title) headings.push({start:block,title,level:Number(block.tagName[1])});
        } else if (block.tagName === 'P') {
          const lines = [block.firstChild,...[...block.querySelectorAll(':scope > br')].map(br => br.nextSibling)];
          for (const start of lines) {
            if (!start || start.nodeName === 'BR') continue;
            const line = document.createRange();
            line.setStartBefore(start);
            let end = start;
            while (end.nextSibling && end.nextSibling.nodeName !== 'BR') end = end.nextSibling;
            line.setEndAfter(end);
            const match = line.toString().trim().match(labels);
            if (match) headings.push({start,title:match[1],level:null});
          }
        }
      }
      return headings.map(({start,title,level},index) => {
        const next = headings.slice(index+1).find(heading => !level || !heading.level || heading.level <= level);
        const range = document.createRange();
        range.selectNodeContents(text);
        range.setStartBefore(start);
        if (next) range.setEndBefore(next.start);
        return {title,range};
      });
    }

    function closeInsertMenu() {
      if (!insertMenu) return;
      insertMenu.options.hidden = true;
      insertMenu.button.setAttribute('aria-expanded','false');
      insertMenu = null;
    }

    function messageAction(actions, text, records) {
      let taken;
      const options = document.createElement('div');
      options.className = 'chat-insert-options';
      options.hidden = true;
      const hint = document.createElement('p');
      hint.textContent = '可在回复里选中文字，也可以选择要插入的章节。';
      options.append(hint);
      function insertRange(range) {
        if (!text.isConnected) return;
        const payload = replyPayload(text, records, range);
        if (payload && insert(payload)) closeInsertMenu();
      }
      const el = button('插入正文', event => {
        const range = (event.detail && taken) || replySelection(text);
        taken = null;
        if (!hasInsertionTarget()) return;
        if (range) {
          insertRange(range);
          return;
        }
        const wasOpen = insertMenu?.button === el;
        closeInsertMenu();
        if (wasOpen) return;
        if (options.childElementCount === 1) {
          const sections = replySections(text);
          if (!sections.length) hint.textContent = '可在回复里选中文字，只插入选中的片段。';
          for (const {title,range} of sections) options.append(button('插入「'+title+'」', () => insertRange(range)));
          options.append(button('插入整条回复', () => insertRange()));
        }
        insertMenu = {button:el,options};
        el.setAttribute('aria-expanded','true');
        options.hidden = false;
      });
      el.classList.add('chat-insert-reply');
      el.setAttribute('aria-expanded','false');
      el.title = '选择章节，或先在回复里选中文字';
      el.draggable = true;
      el.addEventListener('pointerdown', () => { taken = replySelection(text)?.cloneRange(); });
      el.addEventListener('pointercancel', () => { taken = null; });
      el.addEventListener('dragstart', event => {
        const range = taken || replySelection(text);
        taken = null;
        beginDrag(event, replyPayload(text, records, range));
      });
      text.addEventListener('dragstart', event => {
        const range = replySelection(text);
        if (range) beginDrag(event, replyPayload(text, records, range));
      });
      messageActions.set(text, {
        showSelection(selected) {
          el.textContent = selected ? '插入所选正文' : '插入正文';
          el.title = selected ? '把所选片段插入正文光标处' : '选择章节，或先在回复里选中文字';
          if (selected) {
            closeInsertMenu();
            el.removeAttribute('aria-expanded');
          } else {
            el.setAttribute('aria-expanded',String(insertMenu?.button === el));
          }
        }
      });
      actions.append(el,options);
    }

    function closePreview(within) {
      if (within && !within.contains(trigger)) return;
      clearTimeout(hideTimer);
      if (preview.matches(':popover-open')) preview.hidePopover();
      preview.classList.remove('manuscript-citation-preview');
      if (trigger) trigger.setAttribute('aria-expanded','false');
      trigger = null;
      pinned = false;
    }

    function positionPreview() {
      if (!trigger || !preview.matches(':popover-open')) return;
      const inManuscript=editor.contains(trigger);
      const anchor = trigger.getBoundingClientRect();
      const area = (inManuscript ? editor : trigger.closest('.ai-messages') || panel).getBoundingClientRect();
      if (!anchor.width || anchor.bottom < Math.max(0,area.top) || anchor.top > Math.min(innerHeight,area.bottom)) {
        closePreview();
        return;
      }
      preview.style.removeProperty('max-height');
      const width = preview.offsetWidth, height = preview.offsetHeight;
      preview.style.left = Math.max(8, Math.min(anchor.left, area.right - width - 10, innerWidth - width - 8)) + 'px';
      const below = anchor.bottom + 5;
      const spaceBelow = innerHeight - below - 8;
      const spaceAbove = anchor.top - 13;
      const placeBelow = height <= spaceBelow || (height > spaceAbove && spaceBelow >= spaceAbove);
      const available = placeBelow ? spaceBelow : spaceAbove;
      if (height > available) preview.style.maxHeight = Math.max(0,available) + 'px';
      preview.style.top = (placeBelow ? below : Math.max(8,anchor.top - preview.offsetHeight - 5)) + 'px';
    }

    function hideOnLeave() {
      if (!pinned) hideTimer = setTimeout(() => {
        if (!preview.contains(document.activeElement)) closePreview();
      }, 180);
    }
    preview.addEventListener('pointerenter', () => clearTimeout(hideTimer));
    preview.addEventListener('pointerleave', hideOnLeave);
    editor.addEventListener('pointerover', event => {
      if(event.pointerType!=='mouse'||event.buttons)return;
      const citation=event.target.closest('[data-cite]');
      if(citation&&!citation.contains(event.relatedTarget))app.openCitation(citation,false);
    });
    editor.addEventListener('pointerout', event => {
      const citation=event.target.closest('[data-cite]');
      if(citation&&citation===trigger&&!citation.contains(event.relatedTarget))hideOnLeave();
    });
    document.addEventListener('pointerdown', event => {
      if (trigger && !trigger.contains(event.target) && !preview.contains(event.target)) closePreview();
      if (insertMenu && !insertMenu.button.contains(event.target) && !insertMenu.options.contains(event.target)) closeInsertMenu();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || (!trigger && !insertMenu)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const restore = trigger || insertMenu.button;
      if (trigger) closePreview();
      else closeInsertMenu();
      restore.focus({preventScroll:true});
    }, true);
    document.addEventListener('scroll', positionPreview, {capture:true,passive:true});
    window.addEventListener('resize', positionPreview);

    function fillSourceCard(container,record,{review,excerpt,location}={}){
      const full = {...record,...app.findLibrary(record)};
      const header = document.createElement('div');
      header.className = 'chat-reference-heading';
      const title = document.createElement('strong');
      title.textContent = full.title;
      const close = button('关闭', () => {
        const anchor = trigger;
        closePreview();
        anchor?.focus({preventScroll:true});
      });
      header.append(title,close);
      const meta = document.createElement('p');
      meta.textContent = [record.provider==='wanfang'||record.docId?'万方数据库':'',full.author,full.year,full.source].filter(Boolean).join(' · ');
      const abstract = document.createElement('p');
      if(excerpt)abstract.textContent='原文摘录'+(location?'（'+location+'）':'')+' · '+excerpt;
      else if(full.abstract)abstract.textContent=(full.type==='EB'?'检索摘要 · ':'摘要 · ')+full.abstract;
      const feedback = document.createElement('p');
      feedback.setAttribute('role','status');
      if(!hasPdf(full)&&!originalLink(full))feedback.textContent='暂无可用原文。';
      const actions=sourceActions(full,feedback,review);
      container.replaceChildren(header,meta,abstract,actions,feedback);
    }

    function sourceLabel(record) {
      if (pdfs(record).length) return '本地 PDF 原文';
      if (record.provider === 'wanfang' || record.docId) return '万方数据库';
      if (record.provider === 'openalex') return 'OpenAlex';
      if (record.provider === 'pubmed') return 'PubMed / PMC';
      if (record.provider === 'doab') return 'DOAB 开放图书';
      if (record.sourceType === 'personal') return '个人收录';
      return record.provider ? String(record.provider) : '文献题录';
    }

    function parseLocatorPage(locator) {
      const raw = String(locator || '');
      const strict = raw.match(/^\s*(?:(?:开放 )?PDF\s*)?(?:第\s*)?([1-9]\d{0,4})\s*(?:页)?\s*(?:（OCR）)?$/i)?.[1];
      if (strict) return strict;
      return raw.match(/第\s*([1-9]\d{0,4})\s*页/)?.[1] || raw.match(/\bp\.?\s*([1-9]\d{0,4})\b/i)?.[1] || '';
    }

    window.openWorkbenchManuscriptCitation=(anchor,record,{pin,review,edit,toggle,locate,lookup,readWorkbench})=>{
      if(!pin&&pinned)return;
      if(trigger===anchor){
        clearTimeout(hideTimer);
        if(!pin)return;
        if(pinned){closePreview();return;}
        pinned=true;
        preview.querySelector('button')?.focus({preventScroll:true});
        return;
      }
      closePreview();
      trigger=anchor;
      pinned=pin;
      anchor.setAttribute('aria-expanded','true');
      const library=app.findLibrary(record);
      const attachments=[...new Map([...(library?.attachments||[]),...(record.attachments||[])].map(item=>[item.id,item])).values()];
      const evidenceAttachmentId=anchor.dataset.evidenceAttachment||'';
      const evidenceFile=attachments.find(file=>file.id===evidenceAttachmentId);
      if(evidenceFile)attachments.unshift(...attachments.splice(attachments.indexOf(evidenceFile),1));
      const missingEvidenceFile=Boolean(evidenceAttachmentId&&!evidenceFile);
      const source={...library,...record,attachments,docId:record.docId||library?.docId,hasFulltext:record.hasFulltext||library?.hasFulltext};
      const header=document.createElement('div');header.className='manuscript-citation-header';
      const number=document.createElement('span');
      const level=window.ZhixuModules.isCheckedCitation(anchor)?'checked':anchor.dataset.verify==='viewed'?'viewed':'exists';
      const verification={checked:'已核对证据',viewed:'已查看原文'}[level]||'待核对论点';
      header.dataset.verifyState=level;
      number.textContent=`正文引用 [${anchor.dataset.citeNumber}] · ${verification}`;
      const close=button('关闭',()=>{closePreview();anchor.focus({preventScroll:true})});
      header.append(number,close);
      const title=document.createElement('strong');title.className='manuscript-citation-title';title.textContent=record.title;
      const meta=document.createElement('p');
      meta.className='manuscript-citation-source';
      meta.textContent=[sourceLabel(source),record.author,record.year,record.source].filter(Boolean).join(' · ');
      const details=document.createElement('p');
      const articlePages=record.pages??record.page,serial=record.sourceId||record.docId;
      function showDetails(){
        details.textContent=[source.volume&&`卷 ${source.volume}`,source.issue&&`期 ${source.issue}`,articlePages&&`页 ${articlePages}`,source.issn&&`ISSN ${source.issn}`,(source.cn||source.cnNumber)&&`CN ${source.cn||source.cnNumber}`,source.doi&&`DOI ${source.doi}`,serial&&`文献编号 ${serial}`].filter(Boolean).join(' · ');
      }
      showDetails();
      const locator=evidenceAttachmentId?(anchor.dataset.evidenceLocation||''):
        anchor.dataset.citeLocator??(!anchor.dataset.evidenceStale?anchor.dataset.evidenceLocation:'')??'';
      const page=parseLocatorPage(locator);
      const abstractEvidence=anchor.dataset.evidenceKind==='abstract';
      const position=document.createElement('p');
      if(anchor.dataset.evidenceStale){
        position.textContent=locator?`证据位置 · ${locator}（题录已变更，待重新核对）`:'题录已变更，原证据位置待重新核对';
      }else if(missingEvidenceFile){
        position.textContent=locator?`证据位置 · ${locator}（原 PDF 附件已移除）`:'原关联 PDF 附件已移除';
      }else{
        position.textContent=locator?`证据位置 · ${locator}`:'尚未记录原文位置';
      }
      const quotation=document.createElement('div');quotation.className='manuscript-citation-evidence';
      if(anchor.dataset.evidenceQuote&&(evidenceAttachmentId||!anchor.dataset.evidenceStale)){
        const label=abstractEvidence?'摘要摘录':'原文摘录';
        quotation.textContent=label+(anchor.dataset.evidenceStale?'（题录已更新，待重新核对）':'')+' · '+anchor.dataset.evidenceQuote;
      }
      else if(record.abstract)quotation.textContent='文献摘要 · '+record.abstract;
      else quotation.textContent='当前题录没有摘要或已记录的原文摘录。';
      const feedback=document.createElement('p');feedback.setAttribute('role','status');
      const actions=document.createElement('div');actions.className='chat-reference-actions manuscript-citation-actions';
      const save=button(library?'已在图书馆':'保存到图书馆',()=>{
        const result=app.saveLibrary(source);
        if(result==='failed'){feedback.textContent='保存失败，请检查浏览器存储空间。';return;}
        save.textContent='已在图书馆';feedback.textContent='题录已收录到图书馆。';
        window.dispatchEvent(new Event('workbench-chat-library-saved'));
      });
      const pencil=button('编辑',()=>{closePreview();edit()});pencil.classList.add('manuscript-citation-edit');pencil.title='编辑引用';
      const styleLabel=()=>anchor.dataset.citeForm==='narrative'?'切换为括注式':'切换为叙述式';
      const style=button(styleLabel(),()=>{
        if(!toggle()){feedback.textContent='引用格式保存失败。';return;}
        style.textContent=styleLabel();feedback.textContent='引用格式已保存。';positionPreview();
      });
      const reviewButton=button('审阅引用',()=>{closePreview();review()});
      reviewButton.classList.add('manuscript-citation-review');
      actions.append(save,pencil,style,button('定位文末条目',()=>{closePreview();locate()}),reviewButton);
      if(lookup&&(!source.issn||!(source.cn||source.cnNumber))){
        const fetchMetadata=button('补查刊号',async()=>{
          fetchMetadata.disabled=true;feedback.textContent='正在查找刊号…';
          try{
            const data=await lookup();
            Object.assign(source,data);showDetails();
            feedback.textContent=data.issn||data.cn?'已更新可用刊号。':'文献服务未返回新的刊号。';
          }catch(error){feedback.textContent=error.message;}
          finally{fetchMetadata.disabled=false;positionPreview();}
        });
        actions.append(fetchMetadata);
      }
      const original=originalLink(source);
      const evidenceUrl=!anchor.dataset.evidenceStale&&urlOf(anchor.dataset.evidenceUrl);
      if(evidenceUrl){
        const target=new URL(evidenceUrl);
        if(anchor.dataset.evidenceKind==='online-pdf'&&page)target.hash='page='+page;
        actions.append(link(target.href,abstractEvidence?'打开摘要来源':'打开开放 PDF'));
      }
      else if(hasPdf(source)){
        if(pdfs(source).length&&typeof readWorkbench==='function'){
          const locateBtn=button(page?`精读定位 · 第 ${page} 页`:'精读原文',()=>{closePreview();readWorkbench();});
          locateBtn.classList.add('manuscript-citation-reading');
          locateBtn.dataset.citationReading='1';
          actions.append(locateBtn);
        }
        actions.append(button(page?`打开引文 · 第 ${page} 页`:'打开引文',()=>{closePreview();openReader(source,page)}));
      }
      else if(original)actions.append(link(original,'打开引文来源'));
      else feedback.textContent=missingEvidenceFile?'原关联 PDF 附件已移除，请重新收录后再定位原文。':'当前题录没有可打开的原文链接或附件。';
      preview.classList.add('manuscript-citation-preview');
      preview.replaceChildren(header,title,meta,details,position,quotation,actions,feedback);
      preview.showPopover();
      positionPreview();
      if(pin&&preview.matches(':popover-open'))close.focus({preventScroll:true});
    };

    function titleButton(record, label = record.title) {
      const el = button(label, () => {
        if (trigger === el && pinned) {
          closePreview();
          return;
        }
        openPreview(true);
        preview.querySelector('button, a')?.focus({preventScroll:true});
      });
      el.className = 'chat-source-trigger';
      el.setAttribute('aria-label', label===record.title?label:label+' '+record.title);
      el.setAttribute('aria-expanded','false');
      el.setAttribute('aria-haspopup','dialog');
      if (label!==record.title) {
        el.draggable = true;
        el.addEventListener('dragstart', event => {
          event.stopPropagation();
          beginDrag(event, {record});
        });
      }
      function openPreview(lock) {
        clearTimeout(hideTimer);
        if (trigger === el) {
          pinned ||= lock;
          return;
        }
        if (pinned && !lock) return;
        closePreview();
        trigger = el;
        pinned = lock;
        el.setAttribute('aria-expanded','true');
        fillSourceCard(preview,record);
        preview.showPopover();
        positionPreview();
      }
      el.addEventListener('pointerenter', event => {
        if(event.pointerType==='mouse'&&!event.buttons&&!replySelection(el.closest('.ai-message-content') || panel))openPreview(false);
      });
      el.addEventListener('pointerleave', hideOnLeave);
      return el;
    }

    function pdfs(record) {
      return (record.attachments || []).filter(item => item.type === 'application/pdf' || /\.pdf$/i.test(item.name || ''));
    }
    function hasPdf(record) {
      return pdfs(record).length || (record.hasFulltext && record.docId);
    }

    function sourceActions(record, feedback = status, review) {
      const actions = document.createElement('div');
      actions.className = 'chat-reference-actions';
      const save = button(app.findLibrary(record) ? '已在图书馆' : '保存到图书馆', () => {
        const result = app.saveLibrary(record);
        if (result === 'failed') {
          feedback.textContent = '收录失败，请检查浏览器存储空间。';
          return;
        }
        save.textContent = '已在图书馆';
        feedback.textContent = result === 'saved' ? '已保存到图书馆。' : '图书馆中已有该资料。';
        window.dispatchEvent(new Event('workbench-chat-library-saved'));
      });
      const full = {...record,...app.findLibrary(record)};
      actions.append(save);
      if (hasPdf(full)) {
        actions.append(button('阅读原文', () => { closePreview(); openReader(full); }));
      }
      const original = originalLink(full) || originalLink(record);
      if (original) actions.append(link(original, full.doi ? '打开出版页' : '打开来源'));
      if(review)actions.append(button('审阅引用',()=>{closePreview();review();}));
      else if(!hasPdf(full))actions.append(button('如何引用',()=>{
        feedback.textContent='请先下载原始 PDF 并收录到图书馆，再从原文选取摘录。';
      }));
      return actions;
    }

    function clearReader() {
      if (reading) {
        reading.controller.abort();
        frame.removeAttribute('src');
        if (reading.url) URL.revokeObjectURL(reading.url);
      }
      reading = null;
      delete reader.dataset.ready;
      app.resetReader();
    }

    function showPdf(blob, session) {
      if (session.url) URL.revokeObjectURL(session.url);
      session.url = URL.createObjectURL(new Blob([blob],{type:'application/pdf'}));
      frame.src = session.url+(session.page?'#page='+session.page:'');
      frame.hidden = false;
    }

    function showPages(data, session) {
      const text = String(data.text || ''), matches = [...text.matchAll(/^第 (\d+) 页(（OCR）)?：\s*/gm)];
      pages.replaceChildren();
      for (const [index, match] of matches.entries()) {
        const value = text.slice(match.index + match[0].length, matches[index+1]?.index ?? text.length).trim();
        if (!value) continue;
        const section = document.createElement('section'), label = document.createElement('h4'), content = document.createElement('p');
        const location = 'PDF 第 ' + match[1] + ' 页' + (match[2] ? '（OCR）' : '');
        label.textContent = location;
        content.className = 'chat-reader-text';
        content.textContent = value;
        let selected = '';
        const take = () => {
          const excerpt = selected || selectionInside(content);
          selected = '';
          if (excerpt&&session.attachmentId) return {record:session.record, excerpt:{text:excerpt,location,attachmentId:session.attachmentId}};
          readerStatus.textContent = '先在这一页选中需要引用的原文。';
          return null;
        };
        const quote = button('插入选中摘录', () => {
          const payload = take();
          if (payload && !insert(payload) && payload.excerpt.text.length <= 5000) readerStatus.textContent = status.textContent;
        });
        quote.draggable = true;
        quote.title = '也可以把选中的原文拖到正文';
        quote.addEventListener('pointerdown', () => { selected = selectionInside(content); });
        quote.addEventListener('dragstart', event => beginDrag(event, take()));
        content.addEventListener('dragstart', event => beginDrag(event, take()));
        section.append(label,quote,content);
        pages.append(section);
      }
      if (!pages.childElementCount) throw Error('未提取出可选中的文字，请查看 PDF 原件。');
      pages.hidden = false;
      frame.hidden = true;
      readerStatus.textContent = [data.ocr?'部分文字经 OCR 识别，请对照 PDF 原件。':'选中同一页的文字，可拖入正文或点击「插入选中摘录」。',
        data.truncated?'目前仅展示部分可提取的页面。':''].filter(Boolean).join(' ');
    }

    async function openReader(record,page) {
      clearReader();
      const session = {record,page,controller:new AbortController()};
      const {signal} = session.controller;
      reading = session;
      reader.dataset.ready = 'true';
      heading.textContent = record.title;
      pages.replaceChildren();
      pages.hidden = frame.hidden = true;
      readerStatus.textContent = '';
      controls.replaceChildren();
      const pdf = button('PDF 原件', () => {
        frame.hidden = false;
        pages.hidden = true;
        pdf.setAttribute('aria-pressed','true');
        extract.setAttribute('aria-pressed','false');
        readerStatus.textContent = '';
      });
      const close = button('关闭原文', () => {
        clearReader();
        document.getElementById('assistant-draft').focus({preventScroll:true});
      });
      const extract = button('可摘录文字', async () => {
        extract.disabled = chooser.disabled = pdf.disabled = true;
        readerStatus.textContent = '正在提取 PDF 文字…';
        try {
          if (!session.data) {
            const encoded = await new Promise((resolve,reject) => {
              const file = new FileReader();
              file.onload = () => resolve(String(file.result).split(',')[1]);
              file.onerror = () => reject(Error('读取 PDF 失败。'));
              file.readAsDataURL(session.blob);
            });
            const response = await fetch('/api/ai/pdf-extract',{
              method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pdf:encoded}),signal
            });
            const data = await response.json();
            if (!response.ok) throw Error(data.error || '提取文字失败。');
            session.data = data;
          }
          if (signal.aborted) return;
          showPages(session.data, session);
          extract.setAttribute('aria-pressed','true');
          pdf.setAttribute('aria-pressed','false');
        } catch (error) {
          if (!signal.aborted) readerStatus.textContent = error.message;
        } finally { extract.disabled = chooser.disabled = pdf.disabled = false; }
      });
      pdf.setAttribute('aria-pressed','true');
      extract.setAttribute('aria-pressed','false');
      pdf.disabled = extract.disabled = true;
      const options = pdfs(record);
      const chooser = document.createElement('select');
      chooser.setAttribute('aria-label','选择 PDF 附件');
      for (const attachment of options) chooser.add(new Option(attachment.name || 'PDF 原文',attachment.id));
      if (options.length > 1) controls.append(chooser);
      controls.append(pdf,extract,close);
      app.showReader();

      async function load() {
        readerStatus.textContent = '正在打开原文…';
        if (options.length > 1) chooser.disabled = true;
        pdf.disabled = extract.disabled = true;
        pages.hidden = frame.hidden = true;
        session.attachmentId=null;
        try {
          const attachment=options.find(item=>item.id===chooser.value);
          const result = attachment
            ? {blob:await app.getPdf(attachment)}
            : await app.getFulltext(record, signal);
          if (signal.aborted) return;
          if (!result) { readerStatus.textContent = '已取消获取全文。'; return; }
          if(result.attachment?.originalFormat==='html'){
            const original=document.createElement('button');
            original.type='button';original.className='button small';original.textContent='读本地 HTML';
            original.onclick=()=>app.readArchivedHtml(result.attachment.id);
            controls.prepend(original);
            readerStatus.textContent='HTML 原文已收录到本机图书馆。';
            return;
          }
          if (!result.blob) {
            controls.prepend(link(result.url, '打开外部全文'));
            readerStatus.textContent = '原文由外部站点提供。';
            return;
          }
          if(attachment)session.attachmentId=attachment.id;
          else{
            const saved=result.attachment?result:await app.saveOriginal(record,result.blob);
            if(signal.aborted)return;
            session.attachmentId=saved.attachment.id;
            session.record=saved.record;
          }
          session.blob = result.blob;
          session.data = null;
          showPdf(result.blob, session);
          pdf.disabled = false;
          extract.disabled = result.blob.size > 5 * 1024 * 1024;
          pdf.click();
          if (extract.disabled) readerStatus.textContent = 'PDF 超过 5 MB，可查看原件。';
        } catch (error) {
          if (!signal.aborted) readerStatus.textContent = error.message || '原文暂不可用。';
        } finally { chooser.disabled = false; }
      }
      chooser.onchange = load;
      await load();
    }

    returnReader.onclick = () => { closePreview(); app.showReader(); };
    window.addEventListener('workbench-project-change', () => {
      if (readerProject===project()) return;
      readerProject = project();
      closePreview();
      closeInsertMenu();
      if (reading) clearReader();
      drag = null;
    });

    function sourceForIndex(records,index){
      const record=records?.[index];
      if(record&&(record.provider!=='wanfang'||record.abstract?.trim()||record.writingEvidence?.text))return record;
    }

    function plainParts(value,records,strict=false){
      const parts=[];
      let offset=0;
      for(const match of value.matchAll(citationPattern)){
        parts.push({text:value.slice(offset,match.index)});
        const record=sourceForIndex(records,Number(match[1]||match[2]||match[3])-1);
        if(record)parts.push({record});
        else if(strict)throw Error('草稿引用了来源清单之外的编号，已暂停插入。请重新生成。');
        offset=match.index+match[0].length;
      }
      parts.push({text:value.slice(offset)});
      return parts;
    }

    function markSources(container, records, offsetIndex) {
      const cited = new Set();
      const walker = document.createTreeWalker(container,NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const node of nodes) {
        if (node.parentElement.closest('code,pre')) continue;
        const matches = [...node.data.matchAll(offsetIndex===undefined?citationPattern:webCitationPattern)]
          .map(match=>({label:match[0],start:match.index,index:Number(match[1]||match[2]||match[3])-1}));
        if (!matches.length) continue;
        const replaced = document.createDocumentFragment();
        let offset = 0;
        for (const {index,start,label} of matches) {
          const record=sourceForIndex(records,index);
          let marker;
          if(record){
            marker=titleButton(record,label);
            marker.dataset.chatCitation=String(index+(offsetIndex||0));
            cited.add(index);
          }else{
            marker=document.createElement('span');
            marker.className='chat-unresolved-citation';
            marker.title='缺少匹配题录或可用摘要';
            marker.textContent=label;
          }
          replaced.append(node.data.slice(offset,start),marker);
          offset = start + label.length;
        }
        replaced.append(node.data.slice(offset));
        node.replaceWith(replaced);
      }
      return cited;
    }

    return {titleButton,sourceActions,markSources,plainParts,messageAction,closePreview,closeInsertMenu};
  };
})();
