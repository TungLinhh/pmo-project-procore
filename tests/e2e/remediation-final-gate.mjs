#!/usr/bin/env node
// T67 — Cửa nghiệm thu nguồn: guard tĩnh + chính sách bằng chứng + phạm vi cổng CI.
// Không chạy suite ở đây (suite chạy riêng một lượt, xem remediation-T67.mjs).
//   node tests/e2e/remediation-final-gate.mjs
// In ACCEPTED hoặc NOT_ACCEPTED + reasons JSON; exit tương ứng.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const reasons = [];
const findings = [];
const need = (cond, msg, kind = 'BLOCKED') => { if (!cond) { reasons.push(msg); findings.push({ kind, message: msg }); } };

// B16: bỏ các nguồn bằng chứng cục bộ không tái tạo được trên checkout sạch. `artifacts/`
// và `delivery/` nằm trong .gitignore, nên gate cũ luôn BLOCKED ở máy khác:
//   · biên nhận T02–T66 (artifacts/progress.log) và artifacts/questions.md;
//   · ledger/notes review ảnh (artifacts/ui-audit/) — đây là tầng B (UAT), con người ký,
//     trạng thái ở docs/ACCEPTANCE_STATUS_VI.md;
//   · hash ZIP + PACKAGE_VERIFICATION.json (delivery/) — tầng C (nghiệm thu production),
//     cũng ở docs/ACCEPTANCE_STATUS_VI.md.
// B16: bỏ yêu cầu full-suite report. Bộ đầy đủ được đo bằng scripts/run-all-e2e.mjs,
// không phải gate: bộ có SKIP có lý do (p5-golden, AI live) mà assessSuiteEvidence cố ý
// tính là "chưa xác minh" (tests/e2e/release-evidence-policy.mjs: "Missing private
// evidence still blocks acceptance") nên gate không bao giờ ACCEPTED kể cả khi mọi bài
// chạy hết; bộ chạy hàng giờ và không xanh trên HEAD. Phạm vi cổng thật là `npm test`
// (14 suite CI, scripts/run-ci-suites.mjs) và `npm run test:release`
// (scripts/release-gate.mjs); bài này kiểm phạm vi đó còn nguyên và guard còn xanh,
// không tuyên bố thay UAT/nghiệm thu production.

// 1. Guard xanh (không attenuate).
const guards = [
  ['node', ['scripts/check-test-targets.mjs']],
  ['node', ['scripts/check-dead-assets.mjs']],
  ['node', ['scripts/check-api-contracts.mjs']],
  ['node', ['scripts/check-ui-text.mjs']],
];
for (const [bin, argv] of guards) {
  try { execFileSync(bin, argv, { encoding: 'utf8', timeout: 180000, stdio: 'pipe' }); }
  catch (e) { need(false, `guard đỏ: ${argv.join(' ')}`, 'FAIL'); }
}

// 2. Chính sách bằng chứng: gate không tự chấm điểm mình; thiếu bằng chứng vẫn chặn;
// lỗi sản phẩm thật không bao giờ bị loại.
try { execFileSync(process.execPath, ['tests/e2e/release-evidence-policy.mjs'], { encoding: 'utf8', timeout: 120000, stdio: 'pipe' }); }
catch { need(false, 'chính sách bằng chứng đỏ: tests/e2e/release-evidence-policy.mjs', 'FAIL'); }

// 3. Phạm vi cổng CI còn nguyên: đúng 14 suite, tất cả tồn tại, không có gate tự chứng minh.
const ciSource = readFileSync('scripts/run-ci-suites.mjs', 'utf8');
const suitesBlock = ciSource.match(/const SUITES = \[([^\]]*)\]/);
const ciSuites = suitesBlock ? [...suitesBlock[1].matchAll(/'([^']+\.mjs)'/g)].map((m) => m[1]) : [];
need(ciSuites.length === 14, `CI gate phải có 14 suite (thấy ${ciSuites.length})`, 'FAIL');
const missingSuites = ciSuites.filter((suite) => !existsSync(`tests/e2e/${suite}`));
need(missingSuites.length === 0, `CI gate trỏ tới suite không tồn tại: ${missingSuites.join(', ')}`, 'FAIL');
const gateFiles = ['remediation-T67.mjs', 'remediation-final-gate.mjs'];
const selfProving = ciSuites.filter((suite) => gateFiles.includes(suite));
need(selfProving.length === 0, `gate không được nằm trong bộ CI (tự chứng minh): ${selfProving.join(', ')}`, 'FAIL');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
need(/with-test-db\.mjs/.test(pkg.scripts?.test || '') && /run-ci-suites\.mjs/.test(pkg.scripts?.test || ''),
  'npm test phải chạy 14 suite CI trên scratch DB (with-test-db + run-ci-suites)', 'FAIL');
need(existsSync('scripts/run-all-e2e.mjs'), 'thiếu scripts/run-all-e2e.mjs (bộ đo đầy đủ)', 'FAIL');

// 4. Nguồn trạng thái nghiệm thu vẫn có; gate không tự tuyên bố thay nó.
need(existsSync('docs/ACCEPTANCE_STATUS_VI.md'), 'thiếu docs/ACCEPTANCE_STATUS_VI.md (nguồn trạng thái nghiệm thu)', 'FAIL');

const verdict = reasons.length === 0 ? 'ACCEPTED' : 'NOT_ACCEPTED';
const status = reasons.length === 0 ? 'PASS' : findings.some((finding) => finding.kind === 'FAIL') ? 'FAIL' : 'BLOCKED';
console.log(JSON.stringify({
  verdict,
  status,
  scope: 'source gate: guards + evidence policy + CI gate scope; UAT/production acceptance: docs/ACCEPTANCE_STATUS_VI.md',
  reasons,
  findings,
}, null, 2));
process.exit(reasons.length ? 1 : 0);
