/* 本地优化版：无状态纯函数集合，从 app.js 渐进抽离。
 * 挂载 window.ZhixuUtils；app.js 通过解构别名保留原调用方式。
 * 不依赖 state / DOM / 网络，便于独立测试。
 */
(() => {
  'use strict';
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const normalizeTitle = s => String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const isDuplicate = (records, rec) => records.some(r =>
    (rec.doi && r.doi && String(r.doi).toLowerCase() === String(rec.doi).toLowerCase()) ||
    (normalizeTitle(r.title) && normalizeTitle(r.title) === normalizeTitle(rec.title)));
  const availLabel = a => ({ citation: '仅题录', abstract: '有摘要', fulltext: '有全文', unconfirmed: '全文状态待确认' }[a] || '仅题录');
  const availClass = a => ({ citation: 'citation-only', abstract: 'abstract-state', fulltext: 'fulltext' }[a] || 'citation-only');
  const recordAvailability = r => {
    if ((r.attachments || []).some(a => /\.pdf$/i.test(a.name || '') || a.type === 'application/pdf')) return '已保存 PDF';
    if ((r.attachments || []).some(a => a.originalFormat === 'html')) return '已保存 HTML';
    if ((r.attachments || []).some(a => a.originalFormat === 'xml')) return '已保存 XML';
    if (r.medicalXml) return '开放原文可收录';
    if (r.fulltextUrl && r.pmcid) return '可查看 PMC 原文';
    if (r.hasFulltext && r.docId) return '全文待获取';
    if (r.availability === 'fulltext') return '全文状态待确认';
    return availLabel(r.availability);
  };
  const verifyLevels = { exists: '题录存在', viewed: '已查看原文', checked: '已核对该论点' };
  const verifyLabel = v => verifyLevels[v] || '题录存在';
  const verifyClass = v => ({ exists: 'verify-exists', viewed: 'verify-viewed', checked: 'verify-checked' }[v] || 'verify-exists');
  const verifyNext = v => v === 'exists' ? 'viewed' : v === 'viewed' ? 'checked' : 'exists';
  const rankVerify = { exists: 0, viewed: 1, checked: 2 };
  const formatTime = ts => { const d = new Date(ts); return isNaN(d.getTime()) ? '时间未知' : d.toLocaleString('zh-CN', { hour12: false }); };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sourceMeta = { catalog: { label: '在线检索', cls: 'source-catalog' }, personal: { label: '个人', cls: 'source-personal' }, sample: { label: '示例', cls: 'source-sample' } };
  const sourceInfo = r => {
    if (r.provider === 'wanfang') return { ...sourceMeta.catalog, label: '万方数据库' };
    if (r.provider === 'doab' && r.sourceType === 'catalog') return { ...sourceMeta.catalog, label: '本地开放书目' };
    if (r.provider === 'openlibrary' && r.sourceType === 'catalog') return { ...sourceMeta.catalog, label: 'Open Library 馆藏' };
    if (r.provider === 'pubmed') return { ...sourceMeta.catalog, label: 'PubMed' };
    if (r.provider === 'sinomed') return { ...sourceMeta.catalog, label: 'SinoMed' };
    if (r.provider === 'cnki') return { ...sourceMeta.catalog, label: '知网' };
    if (r.provider === 'cqvip') return { ...sourceMeta.catalog, label: '维普' };
    if (r.provider === 'ncpssd') return { ...sourceMeta.catalog, label: '国家哲学社会科学文献中心' };
    return sourceMeta[r.sourceType] || sourceMeta.personal;
  };
  const isRemoteOrigin = o => o === '在线检索' || o === '万方检索';
  const originLabel = o => String(o || '').replace(/万方/g, '在线检索');
  const materialTypes = { article: '期刊论文', thesis: '学位论文', book: '专著或章节', ancient: '古籍或珍稀文献', dataset: '数据资料', ownPaper: '个人论文', manuscript: '手稿或未刊稿', other: '其他资料' };
  const materialLabel = r => materialTypes[r.material] || r.material || '';
  const fileSize = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : (n || 0) + ' B';

  window.ZhixuUtils = {
    uid, normalizeTitle, isDuplicate, availLabel, availClass, recordAvailability,
    verifyLevels, verifyLabel, verifyClass, verifyNext, rankVerify,
    formatTime, escape, sourceMeta, sourceInfo, isRemoteOrigin, originLabel,
    materialTypes, materialLabel, fileSize,
  };
})();
