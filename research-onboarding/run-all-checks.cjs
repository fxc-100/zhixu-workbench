/* 一键回归：依次运行全部验证脚本，汇总通过/失败 */
const { spawnSync } = require('child_process');
const path = require('path');

const scripts = [
  ['原闭环',            'verify-real-browser.cjs', /PASS|FAIL/],
  ['jsdom 闭环断言',     'verify-closed-loop.cjs',  /TOTAL=/],
  ['三项修复',          'verify-fixes.cjs',        /合计/],
  ['A 类 8 项',         'verify-a-class.cjs',      /合计/],
  ['面板返回交互',      'verify-nav-back.cjs',      /结果:/],
  ['本批新功能',        'verify-next-batch.cjs',   /合计/],
  ['视觉与无障碍',      'verify-a11y.cjs',         /合计/],
  ['学校规范合规',      'verify-school-format.cjs', /合规汇总/],
  ['reference-check',  'reference-check.cjs',     /检查项|汇总/],
];

let failed = 0;
console.log('=== 知序工作台 · 全量回归 ===\n');
for (const [name, file, pattern] of scripts) {
  // 连续启动 Chrome 需要间隔，避免临时 profile 竞争导致偶发失败
  const sleepMs = 900;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, sleepMs);
  const r = spawnSync(process.execPath, [file, ...(file === 'reference-check.cjs' ? ['--stage', 'all'] : [])], {
    cwd: __dirname, encoding: 'utf8', timeout: 300000,
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const summary = out.split('\n').filter(l => pattern.test(l)).pop() || '(无汇总行)';
  const ok = r.status === 0 && !/FAIL=\s*[1-9]|FAIL [1-9]|失败\s*[1-9]/.test(out);
  if (!ok) failed++;
  console.log((ok ? '✅' : '❌') + ' ' + name.padEnd(18) + ' ' + summary.trim());
}
console.log('\n' + (failed === 0 ? '全部回归通过' : failed + ' 项回归失败'));
process.exit(failed ? 1 : 0);
