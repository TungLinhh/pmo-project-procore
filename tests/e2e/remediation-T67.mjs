// T67 — Final gate once. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T67 -- node tests/e2e/remediation-T67.mjs
// Lint + build + cửa cuối (biên nhận/guard/residuals/coverage/suite/hash).
// Full suite chạy riêng MỘT lượt nền (E2E_REPORT); ở đây chỉ xác minh + gate.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { parseGateResult } from '../../scripts/lib/release-evidence.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0, blocked = 0, gateDetails;
const check = async (name, fn) => {
  try {
    const result = await fn();
    if (result?.status === 'BLOCKED') { blocked++; console.log(`BLOCKED — ${name}: ${result.reasons.join('; ')}`); }
    else { pass++; console.log(`PASS — ${name}`); }
  }
  catch (e) { fail++; console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`); }
};

await check('lint backend + frontend sạch', async () => {
  execFileSync('npm', ['run', 'lint', '--workspace=backend'], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' });
  const out = execFileSync('npm', ['run', 'lint', '--workspace=frontend'], { encoding: 'utf8', timeout: 300000 });
  // execFileSync already rejects a non-zero lint exit. Warning text can contain
  // variable names such as "error" and is not an error classification API.
  assert.equal(typeof out, 'string');
});

await check('frontend build xanh thư mục tạm', async () => {
  const dist = mkdtempSync(join(tmpdir(), 'pmo-t67-dist-'));
  try { execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', dist, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' }); }
  finally { rmSync(dist, { recursive: true, force: true }); }
});

await check('trạng thái cửa nghiệm thu theo bằng chứng hiện có', async () => {
  const env = { ...process.env };
  const explicitReport = process.argv.find(arg => arg.startsWith('--report='))?.slice(9);
  if (explicitReport) env.E2E_REPORT = explicitReport;
  if (!env.E2E_REPORT) env.E2E_REPORT = '/tmp/opencode/e2e-all.json';
  let out = '';
  try {
    out = execFileSync(process.execPath, ['tests/e2e/remediation-final-gate.mjs'], { encoding: 'utf8', timeout: 600000, env });
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '');
    gateDetails = parseGateResult(out);
    if (e.status === 1 && gateDetails?.status === 'BLOCKED'
        && gateDetails.findings?.length && gateDetails.findings.every(finding => finding.kind === 'BLOCKED')) return gateDetails;
    assert.fail(`gate NOT_ACCEPTED: ${out}`);
  }
  gateDetails = parseGateResult(out);
  assert.match(out, /"verdict": "ACCEPTED"/, 'thiếu ACCEPTED');
});

const status = fail ? 'FAIL' : blocked ? 'BLOCKED' : 'PASS';
console.log(status === 'PASS' ? '\nALL PASS' : `\n${fail} FAILURE(S), ${blocked} BLOCKED`);
console.log(`GATE_RESULT ${JSON.stringify({ ...gateDetails, status, verdict: status === 'PASS' ? 'ACCEPTED' : 'NOT_ACCEPTED' })}`);
process.exit(fail || blocked ? 1 : 0);
