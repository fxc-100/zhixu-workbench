/* 定稿预检：读取当前正文与导出配置，复用核验规则和正文定位。 */
(() => {
  'use strict';
  const headingsSelector = 'h1,h2,h3,h4,h5,h6';
  const blockSelector = headingsSelector + ',p,div,li,blockquote,pre,td,th';
  const compact = value => String(value || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  const wordLevel = heading => Math.max(1, Number(heading.tagName[1]) - 1);
  const row = (title, detail, target = null) => ({ title, detail, target });

  function textBlocks(editor) {
    const blocks = new Map();
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (text.parentElement.closest('.flow-ghost')) continue;
      const block = text.parentElement.closest(blockSelector);
      const node = editor.contains(block) ? block : editor;
      if (!blocks.has(node)) blocks.set(node, []);
      blocks.get(node).push(text.data);
    }
    return [...blocks.entries()].map(([node, parts]) => ({ node, text: parts.join('') }));
  }

  function outlineIssues(headings, start) {
    if (!headings.length) return [row('缺少章节标题', '请先添加一级标题，再按层级组织各节。', start)];
    let previous = 0;
    return headings.flatMap(heading => {
      const level = wordLevel(heading), title = compact(heading.textContent);
      const issues = [];
      if (!title) issues.push(row('空标题', '请为该章节填写标题。', heading));
      if (level > previous + 1) issues.push(row(title || '标题层级跳跃', '当前为第 ' + level + ' 级，缺少上一级标题。', heading));
      if (level > 3) issues.push(row(title || '超出三级目录', '当前超过三级标题，Word 导出时会保留为 ' + level + ' 级标题，请核对学校目录层级要求。', heading));
      previous = level;
      return issues;
    });
  }

  function layoutScan({ profile, customProfile, template }, project, headings, start) {
    const issues = [];
    let layout;
    try {
      layout = window.workbenchWordProfile(profile, customProfile);
    } catch (error) {
      layout = window.workbenchWordProfile(profile);
      issues.push(row('Word 排版配置存在无效字段', error?.message || '自定义 Word 排版配置无效，请重新检查并保存。', start));
    }
    const hnu = profile === 'hnu' || template?.layoutId === 'hnu';
    const target = hnu ? window.workbenchWordProfile('hnu') : null;
    const configured = hnu || Boolean(customProfile);
    if (!configured) issues.push(row('尚未应用学校排版', '当前使用通用 Word 排版。', start));
    if (project.templateId && project.templateId !== 'none' && !template) {
      issues.push(row('找不到原模板', '请在模板库重新选择该文稿所用的模板。', start));
    }
    if (target) {
      const compare = (keys, keysLabel, block) => {
        const differs = keys.some(key => {
          const expected = target[key], actual = layout[key];
          return typeof expected === 'object'
            ? Object.keys(expected).some(field => expected[field] !== actual?.[field])
            : expected !== actual;
        });
        if (differs) issues.push(row(keysLabel, '当前 Word 导出设置与内置湖南科技大学规格不一致。', block || start));
      };
      compare(['body', 'margins'], '正文字体、段落或页边距存在差异', start);
      compare(['title', 'h1', 'h2', 'h3'], '标题排版存在差异', headings[0]);
      compare(['reference', 'citeSuperscript', 'refEndPunct'], '引文或参考文献排版存在差异', start);
      if (project.style && project.style !== 'GB/T 7714') {
        issues.push(row('参考文献格式需确认', '当前采用 ' + project.style + '，请对照学校要求。', start));
      }
    }
    const fontSize = layout.body.size / 2;
    const profileLabel = hnu ? '湖南科技大学学位论文' : customProfile ? (project.wordProfile?.name || template?.name || '自定义排版') : '通用排版';
    return {
      issues,
      description: profileLabel +
        ' · 正文 ' + layout.body.eastAsia + ' ' + fontSize + ' pt · ' + (layout.body.line / 240).toFixed(2) +
        ' 倍行距。请在 Word 中核对封面、目录、页眉页脚和分页。' +
        (customProfile && !hnu ? (project.wordProfile ? ' 当前按自定义 Word 排版导出，请对照学校原件。' : ' 当前按所选模板导出，请对照学校原件。') : ''),
    };
  }

  function createPreSubmission(deps) {
    const {
      $, current, dialog, escape, sourceLink, manuscriptReferences, mergeWritingFollowups,
      draftGapMarker, getGlobalTerms, findLibraryRecord, getExportLayout, checkAttachments,
      findTermAliases, prepareReviewLocator, showEditor, commitEditorView,
    } = deps;
    const editor = $('editor'), modal = $('dialog');
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.id = 'menu-pre-submission';
    trigger.textContent = '定稿预检';
    trigger.setAttribute('aria-haspopup', 'dialog');
    $('menu-snapshot').before(trigger);

    async function scanCitations(project, signal) {
      const items = manuscriptReferences(project, editor).flatMap(({ number, record, citations, pending }) => {
        const saved = record && findLibraryRecord(record);
        const pendingCites = new Set(pending);
        const attachmentIds = [...(record?.attachments || []), ...(saved?.attachments || [])].map(item => item.id).filter(Boolean);
        const recordUrl = sourceLink(saved?.fulltextUrl) || sourceLink(record?.fulltextUrl) ||
          ([saved, record].some(item => item?.availability === 'fulltext') && (sourceLink(saved?.url) || sourceLink(record?.url)));
        return citations.filter(cite => !cite.closest('.flow-ghost')).map(cite => {
          const pinned = cite.dataset.evidenceAttachment;
          const evidenceUrl = cite.dataset.evidenceKind !== 'abstract' && sourceLink(cite.dataset.evidenceUrl);
          return {
            cite, record, number, pending: pendingCites.has(cite), ids: pinned ? [pinned] : attachmentIds,
            hasLink: !pinned && Boolean(evidenceUrl || recordUrl),
          };
        });
      });
      const ids = [...new Set(items.filter(item => !item.hasLink).flatMap(item => item.ids))];
      const availability = ids.length ? await checkAttachments(ids, signal) : new Map();
      return items.flatMap(({ cite, record, number, pending, ids, hasLink }) => {
        if (!record) return [row('引用 [' + number + '] 的题录缺失', '请补齐题录并核对原文。', cite)];
        const notes = [];
        if (pending) notes.push('待核验');
        if (!hasLink && !ids.some(id => availability.get(id) === true)) {
          notes.push(ids.some(id => availability.get(id) == null) ? '暂时无法确认原文附件' : ids.length ? '缺失原文附件' : '未关联原文');
        }
        return notes.length ? [row('[' + number + '] ' + record.title, notes.join(' · '), cite)] : [];
      });
    }

    function reviewIssues(project, headings, blocks) {
      const review = project.paperReview;
      const openFindings = (review?.findings || []).filter(finding => !review.completed?.[finding.id]);
      const locate = openFindings.length ? prepareReviewLocator(editor) : null;
      const findings = openFindings.map(finding => {
        const target = locate(finding.anchor) || locate(finding.related);
        const detail = finding.suggestion || finding.reason || finding.anchor?.quote || '';
        return row(finding.category || '审阅意见', detail + (target ? '' : '（原文位置已变化或无法唯一定位）'), target);
      });
      if (review?.manualFallback && review.notes) findings.push(row('人工审阅备注', review.notes));
      const sectionHeadings = new Map();
      for (const heading of headings) {
        const title = compact(heading.textContent);
        sectionHeadings.set(title, sectionHeadings.has(title) ? null : heading);
      }
      for (const item of mergeWritingFollowups(project.writingFollowups, [])) {
        const target = sectionHeadings.get(item.section) || null;
        findings.push(row('文末待办 · ' + item.label, [item.section, item.detail].filter(Boolean).join(' · '), target));
      }
      for (const { node, text } of blocks) {
        for (const [, label, description] of text.matchAll(draftGapMarker)) {
          findings.push(row('正文待办 · ' + label, description || '', node));
        }
      }
      return findings;
    }

    function open() {
      const project = current();
      if (!project || $('setup-screen').hidden === false) return;
      dialog('<h2>定稿预检</h2><div id="pre-submission-results"></div>' +
        '<p id="pre-submission-status" role="status"></p><div class="dialog-actions">' +
        '<button type="button" class="button" id="pre-submission-refresh">重新检查</button>' +
        '<button type="button" class="button primary" data-close>关闭</button></div>');
      const results = $('pre-submission-results'), status = $('pre-submission-status');
      const refresh = $('pre-submission-refresh');
      let controller;
      let targets = [];
      const cancel = () => controller?.abort();
      modal.addEventListener('close', () => {
        cancel();
        if (results.isConnected && !modal.open && document.activeElement === document.body) {
          trigger.closest('details').querySelector('summary').focus();
        }
      }, { once: true });

      function renderGroup(id, title, issues, description = '') {
        const section = document.createElement('section');
        section.className = 'detail-section';
        section.dataset.preflightGroup = id;
        section.innerHTML = '<h3>' + title + ' · ' + (issues.length ? issues.length + ' 项待核对' : '未发现问题') + '</h3>' +
          (description ? '<p class="muted">' + escape(description) + '</p>' : '');
        if (issues.length) {
          const details = document.createElement('details');
          details.innerHTML = '<summary>查看待核对项</summary><ol class="export-draft-gaps"></ol>';
          details.open = true;
          const list = details.querySelector('ol');
          for (const { title, detail, target } of issues) {
            const item = document.createElement('li');
            const action = target ? '<button type="button" class="text-button" data-preflight-jump="' +
              (targets.push(target) - 1) + '" aria-label="' + escape('定位正文：' + title) + '">定位正文</button>' : '';
            item.innerHTML = '<strong>' + escape(title) + '</strong><span>' + escape(detail) + '</span>' + action;
            list.append(item);
          }
          section.append(details);
        }
        if (id === 'layout') {
          const settings = document.createElement('button');
          settings.type = 'button';
          settings.className = 'text-button';
          settings.id = 'pre-submission-layout-settings';
          settings.textContent = '查看项目排版设置';
          settings.onclick = () => $('rename-project').click();
          section.append(settings);
        }
        results.append(section);
      }

      async function scan() {
        controller?.abort();
        controller = new AbortController();
        const { signal } = controller;
        targets = [];
        results.replaceChildren();
        status.textContent = '正在检查当前正文与原文附件…';
        const headings = [...editor.querySelectorAll(headingsSelector)].filter(node => !node.closest('.flow-ghost'));
        const blocks = textBlocks(editor);
        const start = blocks[0]?.node || editor;
        const terms = findTermAliases(blocks.map(item => item.text), getGlobalTerms() || [], project.terms || [])
          .map(({ alias, term, index }) => row(alias + ' → ' + term, '定位首次出现的段落。', blocks[index].node));
        const outline = outlineIssues(headings, start), review = reviewIssues(project, headings, blocks);
        const layout = layoutScan(getExportLayout(project), project, headings, start);
        const cites = await scanCitations(project, signal);
        if (signal.aborted || current() !== project || !modal.open || !results.isConnected) return;
        renderGroup('outline', '三级目录连续性', outline);
        renderGroup('citations', '待核验引文与缺失原文', cites);
        renderGroup('terms', '术语规范', terms, '检查全局及当前文稿登记的其他写法。');
        renderGroup('review', '审阅批注与文末待办', review);
        renderGroup('layout', '学校排版匹配度', layout.issues, layout.description);
        status.textContent = '已检查 5 项。';
      }

      const refreshResults = () => scan().catch(() => {
        if (modal.open && results.isConnected) status.textContent = '预检未完成，请重新检查。';
      });
      refresh.onclick = refreshResults;
      results.onclick = event => {
        const button = event.target.closest('[data-preflight-jump]');
        if (!button) return;
        const target = targets[Number(button.dataset.preflightJump)];
        const node = target instanceof Range ? target.startContainer.parentElement : target;
        if (current() !== project || !editor.contains(node)) {
          status.textContent = '正文已变化，请重新检查。';
          return;
        }
        cancel();
        modal.close();
        showEditor();
        editor.focus({ preventScroll: true });
        const range = target instanceof Range ? target : document.createRange();
        if (!(target instanceof Range)) range.selectNodeContents(target);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        node.scrollIntoView({ block: 'center', behavior: 'instant' });
        commitEditorView();
      };
      refreshResults();
    }

    trigger.onclick = () => {
      trigger.closest('details').open = false;
      open();
    };
  }

  window.ZhixuModules = window.ZhixuModules || {};
  window.ZhixuModules.createPreSubmission = createPreSubmission;
})();
