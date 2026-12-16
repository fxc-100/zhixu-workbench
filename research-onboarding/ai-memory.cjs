'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_FILE = path.join(__dirname, '.local-ai-memory.json');
const MAX_ITEMS = 40;
const MAX_PROMPT_CHARS = 2400;

const STYLE_PRESETS = Object.freeze([
  {
    id: 'style-restrained',
    category: 'style',
    title: '克制严谨学术风',
    content: '行文保持客观克制、论证严密，用具体概念、变量与机制推演替代空泛形容词和情绪化感叹。',
  },
  {
    id: 'taboo-cliche',
    category: 'taboo',
    title: '禁用常见 AI 套话',
    content: '避免高频堆砌“值得注意的是”“综上所述”“毋庸置疑”“扮演着至关重要的角色”“不仅如此”等套路化衔接词。',
  },
  {
    id: 'style-gb7714',
    category: 'style',
    title: '中文论文规范口径',
    content: '优先采用中文核心期刊学术书面语体，文献引注口径遵循 GB/T 7714 规范，概念首次出现时给出明确界定。',
  },
  {
    id: 'taboo-tense',
    category: 'taboo',
    title: '严格区分拟开展与已完成',
    content: '开题报告或研究设计部分仅描述拟开展路径与预期贡献，绝不将尚未采集的数据或结果写成已完成事实。',
  },
  {
    id: 'style-claim-first',
    category: 'style',
    title: '先判断后论证',
    content: '每个自然段围绕一个明确核心论点展开，先亮出主题判断，再结合理论机制、对比差异或给定文献依据推进分析。',
  },
  {
    id: 'style-abbr',
    category: 'style',
    title: '英文缩写首次全称',
    content: '专业英文术语或缩写首次出现时规范标注中文全称与英文原文及缩写，后文保持术语拼写完全一致。',
  },
]);

const EMPTY_PROFILE = Object.freeze({
  discipline: '',
  degreeGoal: '',
  researchFocus: '',
  styleTone: '',
  avoidRules: '',
});

const PROFILE_LIMITS = Object.freeze({
  discipline: 100,
  degreeGoal: 80,
  researchFocus: 300,
  styleTone: 240,
  avoidRules: 240,
});

function cleanText(value, maxLen) {
  return String(value ?? '').replace(/\0/g, '').trim().slice(0, maxLen);
}

function normalizeProfile(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    discipline: cleanText(src.discipline, PROFILE_LIMITS.discipline),
    degreeGoal: cleanText(src.degreeGoal, PROFILE_LIMITS.degreeGoal),
    researchFocus: cleanText(src.researchFocus, PROFILE_LIMITS.researchFocus),
    styleTone: cleanText(src.styleTone, PROFILE_LIMITS.styleTone),
    avoidRules: cleanText(src.avoidRules, PROFILE_LIMITS.avoidRules),
  };
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanText(raw.title, 80);
  const content = cleanText(raw.content, 500);
  if (!title || !content) return null;
  const category = ['background', 'style', 'taboo'].includes(raw.category) ? raw.category : 'style';
  const scope = raw.scope === 'project' && cleanText(raw.projectId, 80) ? 'project' : 'global';
  const projectId = scope === 'project' ? cleanText(raw.projectId, 80) : '';
  const projectTitle = scope === 'project' ? cleanText(raw.projectTitle, 100) : '';
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 48) : `mem_${crypto.randomBytes(6).toString('hex')}`,
    category,
    scope,
    projectId,
    projectTitle,
    title,
    content,
    enabled: raw.enabled !== false,
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}

function createMemoryStore(file = DEFAULT_FILE) {
  function read() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const enabled = raw?.enabled !== false;
      const profile = normalizeProfile(raw?.profile);
      const items = Array.isArray(raw?.items)
        ? raw.items.map(normalizeItem).filter(Boolean).slice(0, MAX_ITEMS)
        : [];
      return { enabled, profile, items };
    } catch {
      return { enabled: true, profile: { ...EMPTY_PROFILE }, items: [] };
    }
  }

  function write(data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  }

  function matchingItems(data, projectId = '') {
    const pid = cleanText(projectId, 80);
    return data.items.filter(item => item.enabled !== false && (item.scope === 'global' || (pid && item.projectId === pid)));
  }

  function buildPrompt({ projectId = '' } = {}) {
    const data = read();
    if (!data.enabled) return '';

    const p = data.profile;
    const activeItems = matchingItems(data, projectId);
    const hasProfile = Boolean(p.discipline || p.degreeGoal || p.researchFocus || p.styleTone || p.avoidRules);
    if (!hasProfile && !activeItems.length) return '';

    const lines = [
      '【作者个人 AI 记忆库（研究背景与写作风格规则）】',
      '以下为作者长期设定的个人研究背景、写作风格与禁忌要求，请在对话分析与正文起草中自觉遵循；若与未提供的实证数据或文献出处冲突，严禁编造数据、文献或页码：',
    ];
    if (p.discipline) lines.push(`- 学科方向：${p.discipline}`);
    if (p.degreeGoal) lines.push(`- 学位/投稿目标：${p.degreeGoal}`);
    if (p.researchFocus) lines.push(`- 核心研究背景与方法口径：${p.researchFocus}`);
    if (p.styleTone) lines.push(`- 写作风格偏好：${p.styleTone}`);
    if (p.avoidRules) lines.push(`- 写作禁忌与规避项：${p.avoidRules}`);

    const labels = { background: '研究背景', style: '风格规则', taboo: '写作禁忌' };
    for (const item of activeItems) {
      const tag = labels[item.category] || '规则';
      const scopeTag = item.scope === 'project' ? '当前项目' : '全局';
      lines.push(`- [${tag}·${scopeTag}] ${item.title}：${item.content}`);
    }

    let result = lines.join('\n');
    if (result.length > MAX_PROMPT_CHARS) {
      result = result.slice(0, MAX_PROMPT_CHARS - 1).trimEnd() + '…';
    }
    return result;
  }

  function publicState({ projectId = '' } = {}) {
    const data = read();
    const pid = cleanText(projectId, 80);
    const previewPrompt = buildPrompt({ projectId: pid });
    const hasProfile = Boolean(
      data.profile.discipline || data.profile.degreeGoal || data.profile.researchFocus || data.profile.styleTone || data.profile.avoidRules
    );
    const activeItems = matchingItems(data, pid);
    const activeCount = data.enabled ? activeItems.length + (hasProfile ? 1 : 0) : 0;
    return {
      enabled: data.enabled,
      profile: data.profile,
      items: data.items,
      activeCount,
      previewPrompt,
      presets: STYLE_PRESETS,
    };
  }

  function setEnabled(flag, projectId = '') {
    const data = read();
    data.enabled = Boolean(flag);
    write(data);
    return publicState({ projectId });
  }

  function saveProfile(input, projectId = '') {
    const data = read();
    data.profile = normalizeProfile(input);
    write(data);
    return publicState({ projectId });
  }

  function saveItem(input, projectId = '') {
    const normalized = normalizeItem(input);
    if (!normalized) throw new Error('请填写记忆条目标题与具体规则内容。');
    const data = read();
    const existing = input?.id ? data.items.find(x => x.id === input.id) : null;
    if (existing) {
      const updated = { ...normalized, id: existing.id, updatedAt: Date.now() };
      data.items = data.items.map(x => (x.id === existing.id ? updated : x));
    } else {
      if (data.items.length >= MAX_ITEMS) throw new Error(`最多保存 ${MAX_ITEMS} 条记忆规则。`);
      data.items.unshift(normalized);
    }
    write(data);
    return publicState({ projectId: projectId || normalized.projectId });
  }

  function toggleItem(id, enabled, projectId = '') {
    const target = cleanText(id, 48);
    const data = read();
    const found = data.items.find(x => x.id === target);
    if (!found) throw new Error('未找到指定的记忆条目。');
    found.enabled = Boolean(enabled);
    found.updatedAt = Date.now();
    write(data);
    return publicState({ projectId });
  }

  function deleteItem(id, projectId = '') {
    const target = cleanText(id, 48);
    const data = read();
    data.items = data.items.filter(x => x.id !== target);
    write(data);
    return publicState({ projectId });
  }

  function replaceAll(input, projectId = '') {
    const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const data = {
      enabled: src.enabled !== false,
      profile: normalizeProfile(src.profile),
      items: Array.isArray(src.items) ? src.items.map(normalizeItem).filter(Boolean).slice(0, MAX_ITEMS) : [],
    };
    write(data);
    return publicState({ projectId });
  }

  return {
    publicState,
    buildPrompt,
    setEnabled,
    saveProfile,
    saveItem,
    toggleItem,
    deleteItem,
    replaceAll,
  };
}

module.exports = {
  STYLE_PRESETS,
  createMemoryStore,
};
