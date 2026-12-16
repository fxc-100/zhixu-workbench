/* 知序论文工作台 — 一键全量端到端回归门禁（在独立的本地端口静态托管）
 * 用法：
 *   node run-workbench-gate.cjs              # 顺序执行全部已登记的回归测试
 *   node run-workbench-gate.cjs --list       # 列出所有已登记测试
 *   node run-workbench-gate.cjs --only a,b   # 按文件名关键字筛选执行
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const appRoot = path.resolve(__dirname, '../论文写作工作台-HTML版');
const PORT = Number(process.env.WORKBENCH_GATE_PORT || 0);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
};

const SUITES = [
  'verify-fulltext-writeback.cjs',
  'verify-citation-evidence.cjs',
  'verify-risk-controls.cjs',
  'verify-library-replay.cjs',
  'verify-local-seat.cjs',
  'verify-risk-browser.cjs',
  'verify-phase5-review-advanced.cjs',
  'verify-phase5-scan.cjs',
  'verify-workflow-canvas.cjs',
  'verify-workflow-storage.cjs',
  'verify-workflow-ai.cjs',
  'verify-workflow-runner.cjs',
  'verify-workflow-inspector.cjs',
  'verify-workflow-v2.cjs',
  'verify-phase5-split.cjs',
  'verify-phase5-preflight.cjs',
  'verify-phase4-resilience.cjs',
  'verify-phase4-ux.cjs',
  'verify-phase4-memory.cjs',
  'verify-phase3-stability.cjs',
  'verify-phase2-arch.cjs',
  'verify-70k-scale-and-context.cjs',
  'verify-studio-oleafly-upgrade.cjs',
  'verify-outline-and-library-stage.cjs',
  'verify-library-batch-and-outline.cjs',
  'verify-reading-upgrade.cjs',
  'verify-antigravity-chat-ui.cjs',
  'verify-writing-planner.cjs',
  'verify-manuscript-citation-flow.cjs',
  'verify-outline-placement.cjs',
  'verify-connection-settings.cjs',
  'verify-citation-edit-delete.cjs',
  'verify-review-simplified.cjs',
  'verify-reading-mode.cjs',
  'verify-chat-workspace-context.cjs',
  'verify-school-format.cjs',
  'verify-word-export.cjs',
  'verify-a-class.cjs',
];

function startStaticServer(port) {
  const srv = http.createServer((req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(appRoot, route === '/' ? 'index.html' : '.' + route);
    if (!file.startsWith(appRoot + path.sep) && file !== appRoot) {
      res.writeHead(404);
      return res.end();
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        return res.end();
      }
      res.setHeader('Content-Type', mimeTypes[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => {
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

function runSuiteAsync(file, port) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(__dirname, file)], {
      cwd: __dirname,
      env: { ...process.env, WORKBENCH_GATE_PORT: String(port), WORKBENCH_TEST_URL: `http://127.0.0.1:${port}` },
      stdio: 'inherit',
    });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve({ status: null, timedOut: true });
    }, 180000);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ status: code, signal });
    });
    child.on('error', err => {
      clearTimeout(timer);
      console.error(err);
      resolve({ status: 1 });
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    SUITES.forEach((s, i) => console.log(`${i + 1}. ${s}`));
    return;
  }

  const onlyIdx = args.indexOf('--only');
  const filters = onlyIdx !== -1 && args[onlyIdx + 1]
    ? args[onlyIdx + 1].split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    : [];
  const selected = filters.length
    ? SUITES.filter(s => filters.some(f => s.toLowerCase().includes(f)))
    : SUITES;

  if (!selected.length) {
    console.error('没有匹配到任何测试套件，可用 --list 查看全部清单。');
    process.exitCode = 1;
    return;
  }

  const ownServer = await startStaticServer(PORT);

  const failed = [];
  try {
    console.log(`=== 知序论文工作台回归门禁（共 ${selected.length} 项）===\n`);
    for (let i = 0; i < selected.length; i++) {
      const file = selected[i];
      console.log(`--- [${i + 1}/${selected.length}] ${file} ---`);
      const res = await runSuiteAsync(file, ownServer.address().port);
      if (res.status !== 0) {
        failed.push(`${file} (exit=${res.timedOut ? 'timeout' : (res.status ?? res.signal)})`);
      }
    }
    console.log('\n=== 汇总 ===');
    if (failed.length) {
      console.error(`失败 ${failed.length} 项:\n  - ${failed.join('\n  - ')}`);
      process.exitCode = 1;
    } else {
      console.log(`ALL ${selected.length}/${selected.length} SUITES PASSED!`);
    }
  } finally {
    ownServer?.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

