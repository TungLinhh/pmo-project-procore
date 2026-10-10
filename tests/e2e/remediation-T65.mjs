// T65 — Sync delivery docs/package guard. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T65 -- node tests/e2e/remediation-T65.mjs
// (Không cần DB: đóng gói + quét ZIP + canary fail-closed.)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS — ${name}`); }
  catch (e) { fail++; console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`); }
};
const sha = (b) => createHash('sha256').update(b).digest('hex');

await check('package fresh (manifest/hash mới, không PASS cũ)', async () => {
  const out = execFileSync('python3', ['scripts/package-handover.py'], { encoding: 'utf8', timeout: 600000 });
  const receipt = JSON.parse(out);
  assert.equal(receipt.status, 'PASS');
  assert.equal(receipt.commit, execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), 'manifest commit cũ');
  assert.equal(receipt.sha256, sha(readFileSync('delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip')), 'hash ZIP không khớp');
});

await check('3 docs SHA equal canonical', async () => {
  for (const f of ['1_API_EVENT_CONTRACT.md', '2_ARCHITECTURE_WORKFLOW.md', '3_ENVIRONMENT_SETUP.md']) {
    assert.equal(
      sha(readFileSync(`delivery/PMO_HANDOVER_2026-10-09/${f}`)),
      sha(readFileSync(`docs/delivery/${f}`)),
      `${f} không byte-identical`,
    );
  }
});

await check('ZIP: cấm entries + cấm secret + đủ source/tests/docs', async () => {
  const { default: AdmZip } = await import('adm-zip').catch(() => ({}));
  void AdmZip;
  const names = execFileSync('python3', ['-c', "import zipfile;print('\\n'.join(zipfile.ZipFile('delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip').namelist()))"], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const bad = names.filter((n) => /(^|\/)(node_modules|\.git|\.demo|uploads|pgdata|dist|backups|reference_sheets)(\/|$)|(\.env$|\.pem$|\.key$|\.dump$|\.zip$|\.log$)/.test(n.replace('pmo_project_procore/', '')) && !n.endsWith('PMO_PROJECT.zip'));
  assert.deepEqual(bad.slice(0, 5), [], `forbidden entries: ${bad.slice(0, 3).join(', ')}`);
  for (const must of ['pmo_project_procore/backend/src/index.js', 'pmo_project_procore/frontend/src/App.jsx', 'pmo_project_procore/DELIVERY_MANIFEST.json', 'pmo_project_procore/docs/delivery/1_API_EVENT_CONTRACT.md']) {
    assert.ok(names.includes(must), `thiếu ${must}`);
  }
  const tests = names.filter((n) => n.includes('remediation-T') && n.endsWith('.mjs'));
  assert.ok(tests.length >= 60, `ít test remediation (${tests.length})`);
  const scan = execFileSync('python3', ['-c', `
import zipfile, re
z = zipfile.ZipFile('delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip')
pat = re.compile(rb'(?:sk-or-v1-|sk-proj-)[A-Za-z0-9_-]{32,}')
hits = [n for n in z.namelist() if n.endswith(('.js', '.mjs', '.json', '.md')) and pat.search(z.read(n))]
print('\\n'.join(hits))`], { encoding: 'utf8' }).trim();
  assert.equal(scan, '', `secret trong ZIP: ${scan.slice(0, 120)}`);
});

await check('unknown secret fails package (không include)', async () => {
  const canary = 'canary-t65-secret-probe.txt';
  assert.ok(!existsSync(canary));
  // Canary ghép runtime (không literal secret-like trong source — guard quét cả test).
  writeFileSync(canary, 'probe ' + 'sk-or-v1-' + 'a'.repeat(20) + 'b'.repeat(20));
  try {
    let threw = false;
    try {
      execFileSync('python3', ['scripts/package-handover.py'], { encoding: 'utf8', timeout: 600000 });
    } catch (e) {
      threw = true;
      assert.match(String(e.stderr || e.message), /Secret-like material/, 'lỗi sai loại');
    }
    assert.ok(threw, 'canary secret KHÔNG làm fail package');
  } finally {
    rmSync(canary, { force: true });
  }
  // Đóng lại gói sạch sau canary.
  execFileSync('python3', ['scripts/package-handover.py'], { encoding: 'utf8', timeout: 600000 });
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
