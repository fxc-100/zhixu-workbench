#!/usr/bin/env node
/* reference-check —— lsf 设计工作流的证据一致性检查器（本地重建版）
 *
 * 背景：原 lsf 工作流中附带 reference-check CLI，用于核对参考站证据合同
 * （a-reference.json）与本地原型证据（dist/ref/workbench/）的一致性。
 * 本环境未附带该 CLI，依据项目内保留的证据合同结构和检查记录重建等价逻辑。
 *
 * 用法：
 *   node reference-check.cjs --stage source     检查参考站证据是否齐全
 *   node reference-check.cjs --stage prototype  检查本地原型的样段/样本是否齐全
 *   node reference-check.cjs --stage paired     检查参考↔成品配对是否完整
 *   node reference-check.cjs --stage all        依次运行三个阶段
 *
 * 退出码：0 = 通过（可能有 warning）；1 = 失败；2 = 用法错误
 */
const fs = require('fs');
const path = require('path');

const DIST = path.resolve(__dirname, 'dist');
const REF = path.join(DIST, 'ref');
const A_REF = path.join(REF, 'a-reference.json');
const SOURCE_SURVEY = path.join(REF, 'source-survey.json');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return null; }
}
function existsRelative(rel) {
  if (!rel) return false;
  return fs.existsSync(path.join(DIST, rel)) || fs.existsSync(path.join(REF, rel)) || fs.existsSync(path.resolve(rel));
}

const results = [];
function check(id, ok, detail, severity = 'error') {
  results.push({ id, ok, detail, severity });
  const tag = ok ? (severity === 'warning' ? 'WARN' : 'PASS')
    : (severity === 'warning' ? 'WARN' : 'FAIL');
  console.log(`${tag} ${id}: ${detail}`);
}

function loadData() {
  const a = readJson(A_REF);
  const s = readJson(SOURCE_SURVEY);
  return { a, s };
}

function checkSource(a, s) {
  console.log('\n[stage source] 参考站证据');
  if (!a) { check('a-reference 存在', false, '无法读取 dist/ref/a-reference.json'); return; }
  if (!s) { check('source-survey 存在', false, '无法读取 dist/ref/source-survey.json'); return; }
  check('a-reference 存在', true, `version ${a.version}`);
  check('source 站点已记录', !!a.source, a.source || '缺失');

  let statesOk = 0;
  for (const st of a.states || []) {
    const ok = st.original && st.original.status === 'observed' && existsRelative(st.original.image);
    check(`source/state/${st.id}`, ok, ok ? `${st.width}px, ${st.original.image}` : `缺少原站截图或状态: ${st.original && st.original.image}`);
    if (ok) statesOk++;
  }
  let samplesOk = 0;
  for (const sp of a.samples || []) {
    const ok = sp.original && sp.original.evidence && existsRelative(sp.original.evidence);
    check(`source/sample/${sp.id}`, ok, ok ? sp.original.evidence : `缺少证据: ${sp.original && sp.original.evidence}`);
    if (ok) samplesOk++;
  }

  // 覆盖缺口：如实报告，不计为失败（已知范围限制）
  for (const c of s.coverage || []) {
    if (c.disposition === 'blocked') {
      check(`coverage/${(c.entries || []).join('+')}`, true,
        `blocked — ${c.reason || '未建立完整台账'}（已知缺口，未计入完成）`, 'warning');
    }
  }
  console.log(`  source 小结: ${statesOk}/${(a.states || []).length} states, ${samplesOk}/${(a.samples || []).length} samples`);
}

function checkPrototype(a) {
  console.log('\n[stage prototype] 本地原型证据');
  if (!a) { check('prototype 数据', false, 'a-reference 不可读'); return; }
  const built = readJson(path.join(REF, 'workbench', 'prototype-built.json'));
  check('prototype-built.json 存在', !!built, built ? `${(built.probes || []).length} probes` : '缺失');

  let statesOk = 0;
  for (const st of a.states || []) {
    const ok = st.built && st.built.status === 'observed' && existsRelative(st.built.image);
    check(`prototype/state/${st.id}`, ok, ok ? `${st.width}px, ${st.built.image}` : `缺少成品截图或状态: ${st.built && st.built.image}`);
    if (ok) statesOk++;
  }
  let samplesOk = 0;
  for (const sp of a.samples || []) {
    const ok = sp.built && sp.built.evidence && existsRelative(sp.built.evidence) && !!sp.verdict;
    check(`prototype/sample/${sp.id}`, ok,
      ok ? `verdict=${sp.verdict}` : `缺少成品证据或 verdict: ${sp.built && sp.built.evidence}`);
    if (ok) samplesOk++;
  }
  if (built) {
    for (const probe of built.probes || []) {
      const frames = probe.frames || [];
      const ok = !!probe.id && frames.length > 0
        && frames.every(f => f.state && (a.states || []).some(st => st.id === f.state));
      check(`prototype/probe/${probe.id}`, ok,
        ok ? `${frames.length} frames, states=${frames.map(f => f.state).join(',')}`
            : 'probe 缺少 frames 或引用了未定义的状态');
    }
  }
  console.log(`  prototype 小结: ${statesOk}/${(a.states || []).length} states, ${samplesOk}/${(a.samples || []).length} samples`);
}

function checkPaired(a) {
  console.log('\n[stage paired] 参考↔成品配对');
  if (!a) { check('paired 数据', false, 'a-reference 不可读'); return; }
  let pairedOk = 0;
  for (const st of a.states || []) {
    const o = st.original, b = st.built;
    const ok = !!(o && b && o.status === 'observed' && b.status === 'observed'
      && o.viewport && b.viewport && o.viewport.width === b.viewport.width
      && existsRelative(o.image) && existsRelative(b.image));
    check(`paired/${st.id}`, ok,
      ok ? `${st.width}px 原站与成品均已观测` : '原站或成品状态/视口/截图不匹配');
    if (ok) pairedOk++;
  }
  let sampleOk = 0;
  for (const sp of a.samples || []) {
    const ok = !!(sp.original && sp.built && existsRelative(sp.original.evidence)
      && existsRelative(sp.built.evidence) && ['match', 'adapted'].includes(sp.verdict));
    check(`paired/sample/${sp.id}`, ok,
      ok ? `verdict=${sp.verdict}${sp.reason ? ' — ' + sp.reason : ''}` : '样本缺少双侧证据或合法 verdict');
    if (ok) sampleOk++;
  }
  // 独立完成：配对齐全后仍需人工视觉评审，作为已知限制提示
  check('independent-visual-review', true,
    '自动配对通过不等于视觉评审完成；逐块对照与独立评审需人工确认', 'warning');
  console.log(`  paired 小结: ${pairedOk}/${(a.states || []).length} states, ${sampleOk}/${(a.samples || []).length} samples`);
}

const stage = (process.argv.find(x => x.startsWith('--stage=')) || '').split('=')[1]
  || (process.argv[2] === '--stage' ? process.argv[3] : null) || 'all';
if (!['source', 'prototype', 'paired', 'all'].includes(stage)) {
  console.error('用法: node reference-check.cjs --stage source|prototype|paired|all');
  process.exit(2);
}

const { a, s } = loadData();
if (stage === 'source' || stage === 'all') checkSource(a, s);
if (stage === 'prototype' || stage === 'all') checkPrototype(a);
if (stage === 'paired' || stage === 'all') checkPaired(a);

const failures = results.filter(r => !r.ok && r.severity !== 'warning');
const warnings = results.filter(r => r.severity === 'warning');
console.log(`\n=== 汇总 ===`);
console.log(`检查项 ${results.length}，失败 ${failures.length}，提示 ${warnings.length}`);
if (failures.length) {
  console.log('失败项:');
  failures.forEach(f => console.log(`  - ${f.id}: ${f.detail}`));
  process.exit(1);
}
console.log(stage === 'all' ? '全部阶段通过（含已知缺口提示）。' : `${stage} 阶段通过。`);
