// T66 — Extract ZIP verification. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T66 -- node tests/e2e/remediation-T66.mjs
// Extract the real ZIP, npm ci, clean bootstrap, API and browser smoke.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS — ${name}`); }
  catch (e) { fail++; console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`); }
};

const startedAt = Date.now();
await check('verify-handover: unzip/npm ci/clean install/API/browser PASS', async () => {
  const out = execFileSync(process.execPath, ['scripts/verify-handover.mjs'], { encoding: 'utf8', timeout: 3600000, maxBuffer: 64 * 1024 * 1024 });
  assert.match(out, /clean install \+ API \+ browser PASS/, `thiếu smoke: ${out.slice(-300)}`);
  assert.match(out, /\/api\/ready 200/, 'thiếu ready 200');
});

await check('PACKAGE_VERIFICATION.json mới + SHA khớp ZIP thật', async () => {
  const v = JSON.parse(readFileSync('delivery/PMO_HANDOVER_2026-10-09/PACKAGE_VERIFICATION.json', 'utf8'));
  assert.equal(v.status, 'PASS');
  assert.ok(Date.parse(v.verified_at) >= startedAt, 'verification must belong to this execution');
  assert.deepEqual(v.suites, ['freshdb-init.mjs', 'api.mjs', 'browser.mjs']);
  assert.equal(v.app_superuser, false);
  assert.equal(v.frontend_build, 'PASS');
  const sha = createHash('sha256').update(readFileSync('delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip')).digest('hex');
  assert.equal(v.zip_sha256, sha, 'SHA manifest không khớp ZIP thật');
  assert.ok(new URL(v.ready_endpoint).port !== '3000' && /^pmo_(guided_)?test_/.test(v.database), 'dính target vận hành');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
