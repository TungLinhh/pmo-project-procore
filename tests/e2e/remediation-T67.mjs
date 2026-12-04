// T67 — Final gate once. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T67 -- node tests/e2e/remediation-T67.mjs
// Lint + build + cửa cuối (biên nhận/guard/residuals/coverage/suite/hash).
// Full suite chạy riêng MỘT lượt nền (E2E_REPORT); ở đây chỉ xác minh + gate.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS — ${name}`); }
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
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', '/tmp/opencode/t67-dist', '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: 'pipe' });
});

await check('final gate ACCEPTED (biên nhận/guard/residuals/coverage/suite/hash)', async () => {
  const env = { ...process.env };
  const explicitReport = process.argv.find(arg => arg.startsWith('--report='))?.slice(9);
  if (explicitReport) env.E2E_REPORT = explicitReport;
  if (!env.E2E_REPORT) env.E2E_REPORT = '/tmp/opencode/e2e-all.json';
  let out = '';
  try {
    out = execFileSync(process.execPath, ['tests/e2e/remediation-final-gate.mjs'], { encoding: 'utf8', timeout: 600000, env });
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '');
    assert.fail(`gate NOT_ACCEPTED: ${out.slice(-600)}`);
  }
  assert.match(out, /"verdict": "ACCEPTED"/, 'thiếu ACCEPTED');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
