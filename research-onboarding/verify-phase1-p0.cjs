'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-p0-verify-'));

async function waitForServer(proc) {
  for (let i = 0; i < 40; i++) {
    if (proc.exitCode !== null) throw new Error(`Server exited early with code ${proc.exitCode}`);
    try {
      const r = await fetch(`${BASE}/api/wf/status`);
      if (r.ok) return;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Timed out waiting for isolated server on port ' + PORT);
}

async function main() {
  const proc = spawn(process.execPath, [path.join(__dirname, 'server.cjs')], {
    cwd: __dirname,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(PORT), ZHIXU_DATA_DIR: TMP_DATA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });

  try {
    await waitForServer(proc);
    console.log('[OK] Isolated server started on', BASE);

    // --- P0-1: 图书馆题录 + 分权原文后端持久化 + 自动切片 ---
    const sampleItem = {
      id: 'item_p0_test_1',
      title: 'Test Machine Learning Paper',
      author: 'Zhang San; Li Si',
      year: '2025',
      source: 'Journal of Testing',
      type: 'J',
      doi: '10.1038/nature12373',
      categories: ['key'],
      sourceType: 'catalog',
      origin: '在线补充检索',
    };
    const syncRes = await fetch(`${BASE}/api/library/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Zhixu-User': 'student_a' },
      body: JSON.stringify({ items: [sampleItem], categories: [{ id: 'uncategorized', name: '未分类', builtin: true }, { id: 'key', name: '核心文献' }] }),
    });
    const syncJson = await syncRes.json();
    assert.equal(syncRes.status, 200);
    assert.equal(syncJson.ok, true);
    assert.equal(syncJson.items.length, 1);

    const stateRes = await fetch(`${BASE}/api/library/state`, { headers: { 'X-Zhixu-User': 'student_a' } });
    const stateJson = await stateRes.json();
    assert.equal(stateJson.items.length, 1);
    assert.equal(stateJson.items[0].title, 'Test Machine Learning Paper');

    // User isolation on library entries
    const stateBRes = await fetch(`${BASE}/api/library/state`, { headers: { 'X-Zhixu-User': 'student_b' } });
    const stateBJson = await stateBRes.json();
    assert.equal(stateBJson.items.length, 0);

    // shared_oa JATS XML upload -> auto chunking + cross-user readability + sha256 dedup
    const jatsXml = Buffer.from('<?xml version="1.0"?><article><body><sec><title>Introduction</title><p>Retrieval practice improves delayed recall in undergraduate students.</p></sec><sec><title>Conclusion</title><p>Testing effect is robust.</p></sec></body></article>');
    const oaUp1 = await fetch(`${BASE}/api/library/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/xml',
        'X-Zhixu-User': 'student_a',
        'X-Asset-Id': 'oa_xml_1',
        'X-Work-Id': 'item_p0_test_1',
        'X-File-Name': encodeURIComponent('sample.xml'),
        'X-File-Format': 'xml',
        'X-Storage-Scope': 'shared_oa',
      },
      body: jatsXml,
    });
    const oaUp1Json = await oaUp1.json();
    assert.equal(oaUp1.status, 200);
    assert.equal(oaUp1Json.asset.storageScope, 'shared_oa');
    assert.equal(oaUp1Json.asset.parseStatus, 'parsed');
    assert.equal(oaUp1Json.asset.chunkCount, 2);

    const oaUp2 = await fetch(`${BASE}/api/library/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/xml',
        'X-Zhixu-User': 'student_b',
        'X-Asset-Id': 'oa_xml_2',
        'X-Work-Id': 'item_p0_test_1',
        'X-File-Name': encodeURIComponent('sample_copy.xml'),
        'X-File-Format': 'xml',
        'X-Storage-Scope': 'shared_oa',
      },
      body: jatsXml,
    });
    const oaUp2Json = await oaUp2.json();
    assert.equal(oaUp2Json.asset.sha256, oaUp1Json.asset.sha256);

    const chunksRes = await fetch(`${BASE}/api/library/chunks?assetId=oa_xml_1`, { headers: { 'X-Zhixu-User': 'student_b' } });
    const chunksJson = await chunksRes.json();
    assert.equal(chunksJson.chunks.length, 2);
    assert.equal(chunksJson.chunks[0].section_name, 'Introduction');

    // user_private PDF upload -> user A reads OK, user B gets 403
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF');
    const privUp = await fetch(`${BASE}/api/library/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/pdf',
        'X-Zhixu-User': 'student_a',
        'X-Asset-Id': 'priv_pdf_1',
        'X-Work-Id': 'item_p0_test_1',
        'X-File-Name': encodeURIComponent('wanfang_paper.pdf'),
        'X-File-Format': 'pdf',
        'X-Storage-Scope': 'user_private',
      },
      body: pdfBytes,
    });
    assert.equal(privUp.status, 200);

    const readA = await fetch(`${BASE}/api/library/assets/priv_pdf_1`, { headers: { 'X-Zhixu-User': 'student_a' } });
    assert.equal(readA.status, 200);
    assert.equal((await readA.arrayBuffer()).byteLength, pdfBytes.length);

    const readB = await fetch(`${BASE}/api/library/assets/priv_pdf_1`, { headers: { 'X-Zhixu-User': 'student_b' } });
    assert.equal(readB.status, 403);
    console.log('[OK] P0-1 library persistence, segregated storage, SHA-256 dedup & JATS XML chunking passed');

    // --- P0-2: Europe PMC 医学检索恢复 ---
    const medRes = await fetch(`${BASE}/api/literature/search?q=diabetes&source=medical&page=1`);
    const medJson = await medRes.json();
    assert.equal(medRes.status, 200);
    assert.equal(medJson.ok, true);
    assert.ok(medJson.records.length > 0, 'PubMed should return records');
    const epmcSrc = (medJson.sources || []).find(s => s.name === 'Europe PMC');
    assert.ok(epmcSrc, 'Europe PMC source entry must exist');
    assert.ok(!epmcSrc.error, `Europe PMC returned error: ${epmcSrc.error}`);
    console.log(`[OK] P0-2 Europe PMC live check passed (${medJson.records.length} medical records, no EPMC error)`);

    // --- P0-3: 剔除公版古籍 (410) & DOAJ 替换上线 ---
    const classRes = await fetch(`${BASE}/api/books/classical?q=${encodeURIComponent('论语')}`);
    assert.equal(classRes.status, 410);
    const classJson = await classRes.json();
    assert.equal(classJson.error?.code, 'SOURCE_REMOVED');

    const doajRes = await fetch(`${BASE}/api/literature/search?q=education&source=doaj&page=1`);
    const doajJson = await doajRes.json();
    assert.equal(doajRes.status, 200);
    assert.equal(doajJson.ok, true);
    assert.ok(doajJson.records.length > 0, 'DOAJ should return real open-access journal articles');
    assert.equal(doajJson.records[0].provider, 'doaj');
    console.log(`[OK] P0-3 classical removed (HTTP 410) and DOAJ live search passed (${doajJson.records.length} records)`);

    // --- P0-4: 前端剔除外部网页链接入口，保留 Z-Library 本地槽位 ---
    const appJs = fs.readFileSync(path.join(__dirname, '../论文写作工作台-HTML版/app.js'), 'utf8');
    const forbidden = [
      'kns.cnki.net',
      'cqvip.com',
      'ncpssd.cn',
      'sinomed.ac.cn',
      'duxiu.com',
      'cashl.edu.cn',
      'smart.calis.edu.cn',
      'z-lib.sk',
      '其他馆藏与全文入口',
      'archive-cadal',
      '/api/books/classical',
    ];
    for (const token of forbidden) {
      assert.equal(appJs.includes(token), false, `Forbidden external/removed reference still present in app.js: ${token}`);
    }
    assert.equal(appJs.includes('value="zlibrary"'), true, 'Local Z-Library supplement slot should be preserved');
    console.log('[OK] P0-4 external website links removed and local Z-Library slot preserved');

    // --- P0-5: 数据源配置与强制真实性验证 ---
    const cfgRes = await fetch(`${BASE}/api/sources/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceKey: 'crossref', enabled: true, credentials: { CROSSREF_MAILTO: 'verify@example.edu.cn' } }),
    });
    const cfgJson = await cfgRes.json();
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgJson.ok, true);

    for (const sk of ['doab', 'doaj', 'crossref', 'openalex', 'europepmc']) {
      const vRes = await fetch(`${BASE}/api/sources/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceKey: sk }),
      });
      const vJson = await vRes.json();
      assert.equal(vRes.status, 200);
      assert.equal(vJson.ok, true);
      assert.equal(vJson.report?.result?.passed, true, `Source ${sk} authenticity verify failed: ${vJson.report?.result?.summary}`);
      assert.ok((vJson.report?.result?.checks || []).length >= 4);
      console.log(`  [VERIFIED] ${sk}: ${vJson.report.result.summary}`);
    }

    const statusRes = await fetch(`${BASE}/api/sources/status`);
    const statusJson = await statusRes.json();
    const doajStatus = statusJson.sources.find(s => s.key === 'doaj');
    assert.equal(doajStatus.verificationStatus, 'verified');
    assert.ok(doajStatus.recentLogs.length >= 1);
    console.log('[OK] P0-5 source registry & authenticity verifier passed');
    console.log('\nALL PHASE 1 (P0-1 .. P0-5) VERIFICATION CHECKS PASSED!');
  } finally {
    proc.kill();
    await new Promise(r => setTimeout(r, 400));
    try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); } catch (_) {}
    if (stderr.trim()) console.error('Server stderr:', stderr);
  }
}

main().catch(err => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
