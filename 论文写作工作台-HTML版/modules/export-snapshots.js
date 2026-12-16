/* 模板注册/适配、Word 导出、Docx/PDF 导入、历史快照与回收站模块。
 * 通过 window.ZhixuModules.createExportSnapshots(deps) 注入依赖。
 */
(() => {
  'use strict';

  window.ZhixuModules = window.ZhixuModules || {};

  function createExportSnapshots(deps) {
    const {
      $,
      getState,
      current,
      save,
      toast,
      dialog,
      escape,
      formatTime,
      activeDraft,
      savedWorkspace,
      setBlankDraft,
      flushEditorHtml,
      flushPendingEditorSave,
      getSaveFailed,
      maxDocuments,
      isSettingUp,
      workspace,
      projectSetup,
      storageEngine,
      SnapshotStore,
      AutoBackup,
      getManuscriptEditor,
      headingSelector = 'h1,h2,h3,h4,h5,h6',
      updateDocument,
      updateOutlineSelection,
      manuscriptReferences,
      manuscriptChecks,
      reference,
      mergeWritingFollowups,
      extractLegacyWritingFollowups,
      renderDocuments,
    } = deps;

    const { persistedColdSnaps, ensureSnapshotColdId } = storageEngine;

    const normalizeTpl = t => !t ? null : ({
      ...t,
      university: String(t.university || '通用（不限高校）').trim() || '通用（不限高校）',
      college: String(t.college || '').trim(),
      category: String(t.category || '其他模板').trim() || '其他模板',
      source: t.source || 'builtin',
      levels: t.levels || (t.headings?.some(h => h?.sub3) ? 3 : t.headings?.some(h => h?.sub) ? 2 : 1),
    });
    const builtinTemplatesOf = role => {
      const D = window.ZHIXU_DATA || {}, T = D.chapterTemplates || {};
      return /本科/.test(role || '') ? (T.undergraduate || []) : /研究生|硕士|博士/.test(role || '') ? (T.graduate || []) : (T.other || []);
    };
    const allBuiltinTemplates = () => {
      const groups = Object.values(window.ZHIXU_DATA?.chapterTemplates || {});
      return [...new Map(groups.flat().filter(t => t?.headings?.length).map(t => [t.id, normalizeTpl(t)])).values()];
    };
    const templatesOf = role => {
      const state = getState();
      const custom = state.customTemplates.filter(t => t?.headings?.length).map(normalizeTpl);
      const builtin = builtinTemplatesOf(role).map(normalizeTpl);
      return [...new Map([...custom, ...builtin].map(t => [t.id, t])).values()];
    };
    const allRegisteredTemplates = (role = getState().profile.role) => {
      const state = getState();
      const custom = state.customTemplates.filter(t => t?.headings?.length).map(normalizeTpl);
      const roleBuiltins = builtinTemplatesOf(role).filter(t => t?.headings?.length).map(normalizeTpl);
      const restBuiltins = allBuiltinTemplates();
      return [...new Map([...custom, ...roleBuiltins, ...restBuiltins].map(t => [t.id, t])).values()];
    };
    const findRegisteredTemplate = id => id ? allRegisteredTemplates().find(t => t.id === id) || null : null;

    window.workbenchTemplates = {
      list: role => allRegisteredTemplates(role),
      find: findRegisteredTemplate,
      categories: () => window.ZHIXU_DATA?.TEMPLATE_CATEGORIES || ['本科毕业论文', '硕士学位论文', '博士学位论文', '开题报告', '课程论文', '文献综述', '期刊投稿', '其他模板'],
      universities: () => {
        const state = getState();
        return [...new Set([...state.customTemplates.map(t => t.university), ...allRegisteredTemplates().map(t => t.university), ...(window.ZHIXU_DATA?.COMMON_UNIVERSITIES || [])].filter(Boolean))];
      },
      save(tpl) {
        const state = getState();
        const clean = normalizeTpl({ ...tpl, source: 'custom' });
        const idx = state.customTemplates.findIndex(item => item.id === clean.id);
        if (idx >= 0) state.customTemplates[idx] = clean;
        else state.customTemplates.unshift(clean);
        save();
        return clean;
      },
      remove(id) {
        const state = getState();
        state.customTemplates = state.customTemplates.filter(item => item.id !== id);
        save();
      },
    };

    function templateToHtml(template) {
      if (!template?.headings?.length) return '';
      return template.headings.map(item => {
        const tag = typeof item === 'string' ? 'h2' : item?.sub ? 'h3' : item?.sub3 ? 'h4' : '';
        const text = typeof item === 'string' ? item : item?.sub || item?.sub3 || '';
        return tag && text ? `<${tag}>${escape(text)}</${tag}><p><br></p>` : '';
      }).join('');
    }
    window.workbenchTemplateHtml = templateToHtml;

    // 把编辑器内的行内节点解析成带格式的文本片段，供 Word 导出保留加粗/斜体等
    function inlineRuns(node, citeSuperscript = false) {
      const out = [];
      const walk = n => {
        if (n.nodeType === 3) { const t = n.nodeValue || ''; if (t) out.push({ text: t }); return; }
        if (n.nodeType !== 1) return;
        const tag = n.tagName;
        if (tag === 'BR') { out.push({ text: '', br: true }); return; }
        // 引用标记：学校规范模式下置于右上角（上标）
        if (n.hasAttribute('data-cite')) {
          const value = n.textContent || '', numeric = citeSuperscript && value.match(/^(.*?)(\[\d+\])$/);
          if (numeric) { if (numeric[1]) out.push({ text: numeric[1] }); out.push({ text: numeric[2], superscript: true }); }
          else out.push({ text: value });
          return;
        }
        const format = {};
        if (tag === 'B' || tag === 'STRONG') format.bold = true;
        else if (tag === 'I' || tag === 'EM') format.italic = true;
        else if (tag === 'U') format.underline = true;
        else if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') format.strike = true;
        else if (tag === 'SUP') format.superscript = true;
        else if (tag === 'SUB') format.subscript = true;
        const st = n.style;
        if (st) {
          if (st.fontWeight === 'bold' || st.fontWeight === '700' || st.fontWeight === '600') format.bold = true;
          if (st.fontStyle === 'italic') format.italic = true;
          if (st.textDecoration && st.textDecoration.indexOf('underline') !== -1) format.underline = true;
          if (st.textDecoration && st.textDecoration.indexOf('line-through') !== -1) format.strike = true;
          if (st.verticalAlign === 'super') format.superscript = true;
          if (st.verticalAlign === 'sub') format.subscript = true;
        }
        if (n.childNodes.length === 0) { out.push({ text: '', ...format }); return; }
        [...n.childNodes].forEach(child => {
          const before = out.length;
          walk(child);
          for (let i = before; i < out.length; i++) Object.assign(out[i], format);
        });
      };
      [...node.childNodes].forEach(walk);
      return out.length ? out : [{ text: node.textContent || '' }];
    }

    function getExportLayout(project, explicitTpl = null) {
      const tpl = explicitTpl || findRegisteredTemplate(project.templateId);
      const profile = project.layout || tpl?.layoutId || 'generic';
      return { profile, customProfile: project.wordProfile?.overrides ?? tpl?.layoutProfile ?? null, template: tpl };
    }

    let exportingManuscript = false;
    async function downloadManuscript(project, content, suffix, entries, referenceNotes, pendingReferences, explicitTpl = null) {
      if (exportingManuscript) return;
      exportingManuscript = true;
      const buttons = [$('export'), $('bar-export')].filter(button => button && !button.disabled);
      for (const button of buttons) {
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
      }
      try {
        await saveWordExport(project, content, suffix, entries, referenceNotes, pendingReferences, explicitTpl);
      } catch (error) {
        toast(error?.message || 'Word 导出失败，请重试。');
      } finally {
        exportingManuscript = false;
        for (const button of buttons) {
          button.disabled = false;
          button.removeAttribute('aria-busy');
        }
      }
    }

    async function saveWordExport(project, content, suffix, entries, referenceNotes, pendingReferences, explicitTpl) {
      const { profile, customProfile } = getExportLayout(project, explicitTpl);
      for (const { number, citations } of entries) {
        for (const cite of citations) {
          cite.textContent = cite.textContent.replace(/\[\d+\]$/, `[${number}]`);
        }
      }
      const htmlOf = node => {
        if (node.nodeType === Node.ELEMENT_NODE) return node.outerHTML;
        return node.nodeType === Node.TEXT_NODE && node.textContent.trim() ? `<p>${escape(node.textContent)}</p>` : '';
      };
      const blocks = [...content.childNodes].map(node => ({
        type: node.tagName || 'P', runs: inlineRuns(node, profile === 'hnu'), html: htmlOf(node),
      })).filter(block => block.html);
      const refs = entries.filter(entry => entry.record).map(({ number, record }) => `[${number}] ${reference(record, project.style)}`);
      const noteText = rows => rows.map(({ heading, detail }) => [heading, detail].filter(Boolean).join(' · '));
      const warnings = new Set();
      const blob = await window.makeWordDocument(project.title, blocks, refs, false, {
        profile, customProfile, referenceNotes: noteText(referenceNotes), pendingReferences: noteText(pendingReferences),
        onWarning: warning => warnings.add(warning.code),
      });
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url;
      link.download = (project.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '文稿') + suffix + '.docx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      if (warnings.has('missing-image') || warnings.has('unsupported-image')) {
        toast('Word 已导出。部分图片无法读取或格式不受支持，请改用本地 PNG 或 JPG 后重试。');
      } else if (warnings.has('invalid-math')) {
        toast('Word 已导出。部分公式保留为原文，请检查 LaTeX 写法。');
      }
    }

    function draftForExport() {
      const draft = $('editor').cloneNode(true);
      draft.querySelectorAll('.flow-ghost').forEach(ghost => ghost.remove());
      return draft;
    }

    function requestManuscriptDownload(project, content, suffix = '', explicitTpl = null) {
      const gaps = mergeWritingFollowups(project.writingFollowups, extractLegacyWritingFollowups(content));
      const entries = manuscriptReferences(project, content);
      const { notes, literature, cited } = manuscriptChecks(project, entries, gaps);
      const pending = [...cited, ...literature];
      const download = () => downloadManuscript(project, content, suffix, entries, notes, pending, explicitTpl);
      if (!pending.length && !notes.length) {
        download();
        return;
      }
      const section = (title, rows) => rows.length ? `<h3>${title}</h3><ol class="export-draft-gaps" aria-label="${title}">${rows.map(({ heading, detail }) => `<li><strong>${escape(heading)}</strong>${detail ? `<span>${escape(detail)}</span>` : ''}</li>`).join('')}</ol>` : '';
      dialog(`<h2>导出前查看待核查事项</h2>
        <p>正文和参考文献将导出到同一份 Word 文档。${pending.length ? '待核验文献列在文档最下方。' : '核查说明附在文末。'}</p>
        ${section('文末核查说明', notes)}
        ${section('待核验文献', pending)}
        <div class="dialog-actions">
          <button type="button" class="button" id="export-gap-return" data-close>返回正文</button>
          <button type="button" class="button primary" id="export-gap-confirm">继续导出 Word</button>
        </div>`);
      $('export-gap-return').focus();
      $('export-gap-confirm').onclick = () => {
        $('dialog').close();
        download();
      };
    }

    const tplLibBtn = (() => {
      const compareBtn = $('open-manuscript-template');
      if (!compareBtn) return null;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'open-template-library';
      btn.className = 'format-button';
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.textContent = '模板库';
      btn.title = '收录用户高校模板、按高校与分类管理并适配编辑器排版';
      compareBtn.before(btn);
      return btn;
    })();

    function applyTemplateVisuals(project) {
      const editor = $('editor');
      if (!editor) return;
      const tpl = findRegisteredTemplate(project?.templateId);
      const layout = project?.layout || tpl?.layoutId || 'generic';
      const custom = project?.wordProfile?.overrides ?? tpl?.layoutProfile ?? null;
      let lp = null;
      if (custom || layout === 'hnu') {
        try {
          lp = window.workbenchWordProfile(layout, custom);
        } catch {
          lp = custom || (layout === 'hnu' ? window.workbenchWordProfile('hnu') : null);
        }
      }
      const clampPt = (raw, min, max) => raw ? `${Math.min(max, Math.max(min, raw / 2)).toFixed(1)}pt` : '';
      const fontFamily = face => face ? `"${String(face).replace(/"/g, '')}", "Microsoft YaHei", "PingFang SC", sans-serif` : '';
      const adapted = Boolean(lp || (tpl && tpl.id !== 'none'));
      if (adapted) editor.dataset.templateAdapted = 'true';
      else delete editor.dataset.templateAdapted;
      editor.style.setProperty('--tpl-body-font', fontFamily(lp?.body?.eastAsia));
      editor.style.setProperty('--tpl-body-size', clampPt(lp?.body?.size, 11, 15));
      editor.style.setProperty('--tpl-body-line', lp?.body?.line ? String(Math.min(2.2, Math.max(1.15, lp.body.line / 240)).toFixed(2)) : '');
      editor.style.setProperty('--tpl-heading-font', fontFamily(lp?.h1?.face || lp?.h1?.eastAsia || lp?.body?.eastAsia));
      editor.style.setProperty('--tpl-h1-size', clampPt(lp?.h1?.size, 15, 24));
      editor.style.setProperty('--tpl-h2-size', clampPt(lp?.h2?.size, 13, 20));
      editor.style.setProperty('--tpl-h3-size', clampPt(lp?.h3?.size, 11.5, 17));
      if (tplLibBtn) {
        tplLibBtn.textContent = tpl && tpl.id !== 'none'
          ? `模板库 · ${tpl.university && tpl.university !== '通用（不限高校）' ? tpl.university : tpl.name}`
          : '模板库';
      }
    }

    function applyTemplateToManuscript(tpl, mode = 'full') {
      const p = current();
      if (!p || isSettingUp()) return;
      const editor = $('editor');
      $('dialog').close();
      if (mode === 'full') {
        const draft = draftForExport();
        const empty = !draft.textContent.replace(/[\u200B-\u200D\uFEFF]/g, '').trim() && !draft.querySelector('img,table') && !draft.querySelector(headingSelector);
        const nextEl = empty ? null : window.WorkbenchManuscriptTemplate.merge(draft, tpl);
        editor.innerHTML = empty ? templateToHtml(tpl) : nextEl.innerHTML;
        updateDocument();
      }
      p.templateId = tpl.id;
      if (tpl.layoutId) p.layout = tpl.layoutId;
      p.html = editor.innerHTML;
      save();
      applyTemplateVisuals(p);
      updateOutlineSelection();
      toast(`已适配「${tpl.university} · ${tpl.name}」${mode === 'style' ? '排版规格' : '目录与排版'}`);
    }

    function openTemplateLibrary() {
      const p = current();
      const editor = $('editor');
      const state = getState();
      const hasDraft = Boolean(p && !isSettingUp() && editor && editor.textContent.trim().length > 0);
      window.WorkbenchTemplateLibrary.open({
        templates: allRegisteredTemplates(p?.role || state.profile.role),
        categories: window.workbenchTemplates.categories(),
        universities: window.workbenchTemplates.universities(),
        activeTemplateId: p?.templateId || '',
        hasDraft,
        escape, dialog, toast,
        parseDocx: window.ZHIXU_IMPORT.parseDocxTemplate,
        parseText: window.ZHIXU_IMPORT.parseTextTemplate,
        onSave: tpl => window.workbenchTemplates.save(tpl),
        onDelete: id => {
          window.workbenchTemplates.remove(id);
          if (p && p.templateId === id) { p.templateId = 'none'; save(); applyTemplateVisuals(p); }
        },
        onApply: (tpl, mode) => applyTemplateToManuscript(tpl, mode),
      });
    }
    window.workbenchOpenTemplateLibrary = openTemplateLibrary;
    if (tplLibBtn) tplLibBtn.onclick = openTemplateLibrary;

    function openManuscriptTemplate(templateId) {
      const project = current();
      const state = getState();
      if (!project || isSettingUp() || !$('reading-mode').hidden) return '请打开需要对照的正文初稿。';
      const draft = draftForExport(), body = draft.cloneNode(true);
      body.querySelectorAll(headingSelector + ',[data-cite]').forEach(node => node.remove());
      if (!body.textContent.trim() && !body.querySelector('img,table')) return '请先在正文编辑器写入初稿，再选择模板。';
      const templates = allRegisteredTemplates(project.role || state.profile.role);
      if (!templates.length) return '当前没有可用的论文模板。';
      window.WorkbenchManuscriptTemplate.open({
        draft, templates, templateId: templateId || project.templateId,
        categories: window.workbenchTemplates.categories(),
        universities: window.workbenchTemplates.universities(),
        escape, dialog,
        openLibrary: () => { $('dialog').close(); openTemplateLibrary(); },
        generate(content, tpl) {
          if (current() !== project || draftForExport().innerHTML !== draft.innerHTML) return '初稿已更新，请关闭后重新对照。';
          const checkBody = content.cloneNode(true);
          checkBody.querySelectorAll(headingSelector + ',[data-cite]').forEach(node => node.remove());
          if (!checkBody.textContent.trim() && !checkBody.querySelector('img,table')) return '当前正文为空，请先写入内容再导出 Word。';
          requestManuscriptDownload(project, content, '-模板版', tpl || null);
        },
        applyToEditor(content, template) {
          if (current() !== project || draftForExport().innerHTML !== draft.innerHTML) return '初稿已更新，请关闭后重新对照。';
          const editor = $('editor');
          $('dialog').close();
          editor.innerHTML = content.innerHTML;
          updateDocument();
          editor.focus({ preventScroll: true });
          if (template?.id) project.templateId = template.id;
          if (template?.layoutId) project.layout = template.layoutId;
          project.html = editor.innerHTML;
          save();
          applyTemplateVisuals(project);
          updateOutlineSelection();
          toast(`已按「${template?.university ? `${template.university} · ` : ''}${template?.name || '论文模板'}」补全一/二/三级章节目录`);
        },
      });
    }

    $('open-manuscript-template').onclick = () => {
      const error = openManuscriptTemplate();
      if (error) toast(error);
    };
    $('export').onclick = () => {
      const project = current();
      if (!project) return;
      flushPendingEditorSave();
      saveSnapshot(false);
      requestManuscriptDownload(project, draftForExport());
    };

    function importDocx(opts) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.docx,.pdf,application/pdf';
      input.onchange = async () => {
        const file = input.files[0];
        if (!file) return;
        try {
          const imp = window.ZHIXU_IMPORT || {};
          if (!imp.readDocx) throw new Error('导入模块未加载');
          if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
            if (file.size > 5 * 1024 * 1024) throw Error('PDF 不能超过 5 MB');
            const encoded = await new Promise((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(String(r.result).split(',')[1]);
              r.onerror = () => reject(Error('文件读取失败'));
              r.readAsDataURL(file);
            });
            const response = await fetch('/api/ai/pdf-extract', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pdf: encoded }),
            });
            const data = await response.json();
            if (!response.ok) throw Error(data.error || 'PDF 读取失败');
            const extracted = String(data.text || '').replace(/第\s*\d+\s*页(?:（OCR）)?：\s*/g, '').trim();
            if (!extracted) throw Error('未提取出可用文字');
            dialog(`<h2>核对 PDF 大纲</h2><p class="muted">每行按一个标题导入，可在下方编辑。PDF 提取可能丢失层级或顺序${data.ocr ? '；本次使用了 OCR，请对照原件核对' : ''}${data.truncated ? '；文件只处理了部分页面或内容' : ''}。</p><label class="form-stack">提取结果<textarea id="pdf-outline-preview" rows="12">${escape(extracted)}</textarea></label><p id="pdf-outline-status" role="status"></p><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button primary" id="pdf-outline-confirm">确认使用大纲</button></div>`);
            $('pdf-outline-confirm').onclick = () => {
              const lines = $('pdf-outline-preview').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
              if (!lines.length) { $('pdf-outline-status').textContent = '请填写至少一行大纲。'; return; }
              const html = lines.map(x => `<h2>${escape(x)}</h2><p><br></p>`).join('');
              $('dialog').close();
              if (opts?.onDone) opts.onDone(html, file.name);
              else {
                const p = current();
                if (!p) return;
                p.html = (p.html || '') + '<p><br></p>' + html;
                save();
                $('editor').innerHTML = p.html;
                updateDocument();
                toast('已导入 PDF 大纲');
              }
            };
            return;
          }
          const res = await imp.readDocx(file);
          if (!res.paragraphCount) throw new Error('文档中没有可导入的正文段落');
          if (opts && opts.onDone) { opts.onDone(res.html, file.name); return; }
          const p = current();
          if (!p) return;
          p.html = (p.html || '') + `<p><br></p>${res.html}`;
          save();
          $('editor').innerHTML = p.html;
          updateDocument();
          toast(`已导入 ${res.paragraphCount} 段 Word 正文`);
          if (res.warnings.length) dialog(`<h2>导入提示</h2><p>${escape(res.warnings.join(' '))}</p><div class="dialog-actions"><button class="button primary" data-close>知道了</button></div>`);
        } catch (e) {
          toast('导入失败：' + (e.message || '未知错误'));
          if (opts && opts.onError) opts.onError(e);
        }
      };
      input.click();
    }

    const pendingSnapshots = new Map();
    function clearPendingSnapshots() {
      for (const pending of pendingSnapshots.values()) clearTimeout(pending.timer);
      pendingSnapshots.clear();
    }
    function captureEditorSnapshot(project, manual) {
      flushEditorHtml();
      const editorEl = getManuscriptEditor();
      return {
        ts: Date.now(),
        html: editorEl.innerHTML,
        title: project.title,
        chars: (editorEl.textContent || '').replace(/\s/g, '').length,
        manual: !!manual,
      };
    }
    function storeSnapshot(id, snapshot) {
      const state = getState();
      const manualDraft = snapshot.manual && activeDraft()?.project.id === id;
      if (!manualDraft && !state.projects.some(p => p.id === id) && !state.trash.some(item => item.project?.id === id)) return true;
      return storageEngine.storeSnapshot(id, snapshot, state, save, manualDraft);
    }
    function flushEditorSnapshot(id) {
      const pending = pendingSnapshots.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      const project = pending.project;
      let snapshot = pending.snapshot;
      if (!snapshot) {
        if (current()?.id === id) snapshot = captureEditorSnapshot(project, false);
        else {
          const html = project.html || '';
          snapshot = { ts: Date.now(), html, title: project.title, chars: html.replace(/<[^>]+>/g, '').replace(/\s/g, '').length, manual: false };
        }
      }
      if (storeSnapshot(id, snapshot)) pendingSnapshots.delete(id);
    }
    function flushEditorSnapshots() {
      for (const id of pendingSnapshots.keys()) flushEditorSnapshot(id);
    }
    function queueEditorSnapshot() {
      const project = current();
      if (!project) return;
      clearTimeout(pendingSnapshots.get(project.id)?.timer);
      const timer = setTimeout(() => flushEditorSnapshot(project.id), 2500);
      pendingSnapshots.set(project.id, { timer, project });
    }
    function saveSnapshot(manual) {
      const project = current();
      if (!project) return false;
      const saved = storeSnapshot(project.id, captureEditorSnapshot(project, manual));
      if (manual && saved) storageEngine.flushIdbWrites().then(() => toast('已保存当前版本'), () => toast('版本保存失败，请重试'));
      else if (manual) toast('保存失败，版本未创建');
      return saved;
    }

    function openHistory() {
      const state = getState();
      const p = current();
      if (!p) return;
      const list = state.snapshots[p.id] || [];
      if (!list.length) {
        dialog('<h2>版本历史</h2><p>这份文稿还没有历史版本。可以随时保存当前版本。</p><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button><button type="button" class="button primary" id="history-save-first">保存当前版本</button></div>');
        $('history-save-first').onclick = () => { if (saveSnapshot(true)) openHistory(); };
        return;
      }
      dialog(`<h2>版本历史</h2><p class="muted">本地快照保留最近 40 版；冷数据自动分层存至本地 IndexedDB，恢复前会自动保存当前版本。</p><div class="history-list">${list.map((s, i) => {
        const snippet = s.summary || ((s.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 150));
        return `<div class="history-item"><header><strong>版本 ${i + 1}${s.manual ? ' · 手动' : ''}</strong><time>${formatTime(s.ts)}</time></header><p class="meta">${s.chars || 0} 字</p><blockquote>${escape(snippet || '已归档至本地扩展快照库')}</blockquote><div class="dialog-actions"><button class="button small" data-history-delete="${i}">删除</button><button class="button small primary" data-history-restore="${i}">恢复此版本</button></div></div>`;
      }).join('')}</div><div class="dialog-actions"><button class="button" data-close>关闭</button></div>`);
      $('dialog-content').querySelectorAll('[data-history-restore]').forEach(b => b.onclick = async () => {
        const snapshot = list[+b.dataset.historyRestore], previousHtml = p.html;
        let restoreHtml = snapshot.html;
        if (typeof restoreHtml !== 'string' && snapshot.coldId && SnapshotStore) {
          try {
            const rec = await SnapshotStore.get(snapshot.coldId);
            if (rec && typeof rec.html === 'string') { restoreHtml = rec.html; snapshot.html = rec.html; persistedColdSnaps.add(snapshot); }
          } catch (_) {}
        }
        if (typeof restoreHtml !== 'string') { toast('未找到该历史版本的正文数据'); return; }
        const curSnap = captureEditorSnapshot(p, true);
        ensureSnapshotColdId(p.id, curSnap);
        state.snapshots[p.id] = [curSnap, ...list].slice(0, 40);
        p.html = restoreHtml;
        if (!save()) {
          p.html = previousHtml;
          state.snapshots[p.id] = list;
          window.workbenchOperations.record('恢复文稿版本', '失败', '浏览器未能写入文稿版本');
          toast('保存失败，未恢复所选版本');
          return;
        }
        window.workbenchOperations.record('恢复文稿版本', '成功');
        $('dialog').close();
        workspace();
        toast('已恢复到所选版本');
      });
      $('dialog-content').querySelectorAll('[data-history-delete]').forEach(b => b.onclick = async () => {
        b.disabled = true;
        const index = +b.dataset.historyDelete;
        const removed = list.splice(index, 1)[0];
        if (!save() || !await storageEngine.flushIdbWrites().then(() => true, () => false)) {
          list.splice(index, 0, removed);
          b.disabled = false;
          toast('删除版本失败，请重试');
          return;
        }
        if (removed?.coldId && SnapshotStore) SnapshotStore.del(removed.coldId).catch(() => {});
        $('dialog').close();
        openHistory();
      });
    }

    function updateTrashCount() {
      const state = getState();
      const n = state.trash.length;
      $('trash-count').textContent = n ? `(${n})` : '';
    }
    function openTrash() {
      const state = getState();
      if (!state.trash.length) {
        dialog('<h2>回收站</h2><p>没有已删除的文稿。</p><div class="dialog-actions"><button type="button" class="button" data-close>关闭</button></div>');
        return;
      }
      dialog(`<h2>回收站</h2><p class="muted">删除的项目保留在此，可恢复。永久删除不可撤销。</p><div class="trash-list">${state.trash.map((t, i) => `<div class="trash-item"><div><strong>${escape(t.project.title)}</strong><small>删除于 ${formatTime(t.deletedAt)} · ${t.project.records?.length || 0} 条题录</small></div><div><button class="button small" data-trash-delete="${i}">永久删除</button> <button class="button small primary" data-trash-restore="${i}">恢复</button></div></div>`).join('')}</div><div class="dialog-actions"><button class="button" data-close>关闭</button></div>`);
      $('dialog-content').querySelectorAll('[data-trash-restore]').forEach(b => b.onclick = async () => {
        if (state.projects.length >= maxDocuments()) { toast(`我的文档已达 ${maxDocuments()} 份，请先将一份文档移入回收站再恢复`); return; }
        const idx = +b.dataset.trashRestore;
        const t = state.trash[idx];
        if (!await storageEngine.ensureTrashHydrated(t?.project?.id, state)) { toast('回收站文稿读取失败，已停止恢复'); return; }
        state.projects.push(t.project);
        state.trash.splice(idx, 1);
        state.current = t.project.id;
        save();
        $('dialog').close();
        workspace();
        toast('项目已恢复');
      });
      $('dialog-content').querySelectorAll('[data-trash-delete]').forEach(b => b.onclick = async () => {
        if (!confirm('永久删除不可恢复。删除前将自动创建一份本机备份，确定继续？')) return;
        try { await AutoBackup.create('before-delete'); }
        catch (e) { if (!confirm('删除前备份失败：' + e.message + '。仍要永久删除吗？')) return; }
        state.trash.splice(+b.dataset.trashDelete, 1);
        save();
        $('dialog').close();
        openTrash();
      });
    }

    function deleteProject(id) {
      const state = getState();
      if (getSaveFailed() && !save()) { toast('保存失败，请先导出 Word，重试保存后再删除'); return; }
      if (activeDraft() && (typeof id !== 'string' || id === state.current)) {
        state.current = savedWorkspace().current;
        setBlankDraft(null);
        if (current()) workspace();
        else projectSetup();
        toast('空白草稿已关闭');
        return;
      }
      const p = state.projects.find(x => x.id === (typeof id === 'string' ? id : state.current));
      if (!p) return;
      if (!confirm(`确定删除项目「${p.title}」？可在回收站恢复。`)) return;
      const previousCurrent = state.current, previousIndex = state.projects.indexOf(p);
      state.projects = state.projects.filter(x => x.id !== p.id);
      state.trash.unshift({ project: p, deletedAt: Date.now() });
      if (state.current === p.id) state.current = state.projects[0]?.id || '';
      if (!save()) {
        state.projects.splice(previousIndex, 0, p);
        state.trash.shift();
        state.current = previousCurrent;
        toast('保存失败，文档未移入回收站');
        return;
      }
      if ($('dialog').open) $('dialog').close();
      if (current()) {
        workspace();
        if (!$('documents-panel').hidden) renderDocuments();
      } else {
        projectSetup();
      }
      toast('文档已移入回收站');
    }

    $('menu-import-docx').onclick = () => importDocx();
    $('menu-snapshot').onclick = () => saveSnapshot(true);
    $('menu-history').onclick = openHistory;
    $('menu-delete-project').onclick = deleteProject;
    $('open-trash').onclick = openTrash;
    $('settings-note-tool').onclick = () => {
      const project = current();
      if (!project) return;
      dialog(`<h2>研究笔记</h2><form id="research-note-form" class="form-stack"><label>当前文稿的笔记<textarea id="research-note" maxlength="12000" rows="9">${escape(project.researchNote || '')}</textarea></label><p id="research-note-status" role="status"></p><div class="dialog-actions"><button type="button" class="button" data-close>取消</button><button class="button primary">保存笔记</button></div></form>`);
      $('research-note-form').onsubmit = event => {
        event.preventDefault();
        const previous = project.researchNote;
        project.researchNote = $('research-note').value;
        if (!save()) { project.researchNote = previous; $('research-note-status').textContent = '保存失败，请重试。'; return; }
        $('dialog').close();
        toast('研究笔记已保存');
      };
    };

    return {
      normalizeTpl,
      templatesOf,
      allRegisteredTemplates,
      findRegisteredTemplate,
      getExportLayout,
      templateToHtml,
      inlineRuns,
      downloadManuscript,
      draftForExport,
      requestManuscriptDownload,
      applyTemplateVisuals,
      applyTemplateToManuscript,
      openTemplateLibrary,
      openManuscriptTemplate,
      importDocx,
      clearPendingSnapshots,
      queueEditorSnapshot,
      flushEditorSnapshot,
      flushEditorSnapshots,
      captureEditorSnapshot,
      saveSnapshot,
      storeSnapshot,
      openHistory,
      updateTrashCount,
      openTrash,
      deleteProject,
    };
  }

  window.ZhixuModules.createExportSnapshots = createExportSnapshots;
})();
