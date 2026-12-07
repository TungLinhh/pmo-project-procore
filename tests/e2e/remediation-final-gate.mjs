#!/usr/bin/env node
// T67 — Cửa nghiệm thu cuối: gom biên nhận T02–T67 + guard + residuals + coverage.
// Không chạy suite ở đây (suite chạy riêng một lượt, xem remediation-T67.mjs).
//   node tests/e2e/remediation-final-gate.mjs [--report <e2e-report.json>]
// In ACCEPTED hoặc NOT_ACCEPTED + reasons JSON; exit tương ứng.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assessSuiteEvidence } from '../../scripts/lib/release-evidence.mjs';

const reasons = [];
const findings = [];
const need = (cond, msg, kind = 'BLOCKED') => { if (!cond) { reasons.push(msg); findings.push({ kind, message: msg }); } };
const reportIndex = process.argv.indexOf('--report');
const reportArg = (reportIndex >= 0 ? process.argv[reportIndex + 1] : process.env.E2E_REPORT) || '';

const currentReport = reportArg && existsSync(reportArg) ? JSON.parse(readFileSync(reportArg, 'utf8')) : [];
const currentRows = Array.isArray(currentReport) ? currentReport : currentReport.report || [];
const currentStatus = task => currentRows.find(row => row.file === `remediation-${task}.mjs`)?.status;
// T67 is this gate's caller, so requiring its own prior PASS is circular.
// Fresh execution receipts supersede historical progress notes without editing them.
const tasks = [];
for (let n = 2; n <= 66; n++) tasks.push(`T${String(n).padStart(2, '0')}`);
let progress = '';
try { progress = readFileSync('artifacts/progress.log', 'utf8'); } catch { /* missing */ }
const missing = tasks.filter((t) => !currentStatus(t) && !new RegExp(`^\\d{4}-\\d{2}-\\d{2} ${t} (PASS|BLOCKED)`, 'm').test(progress));
need(missing.length === 0, `thiếu biên nhận: ${missing.join(', ') || 'không'}`);
const blocked = tasks.filter((t) => currentStatus(t) ? currentStatus(t) !== 'PASS' : new RegExp(`^\\d{4}-\\d{2}-\\d{2} ${t} BLOCKED`, 'm').test(progress));

// 2. Guard xanh (không attenuate).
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

// 3. Residuals/coverage: questions mở phải liệt kê tường minh (không giấu).
need(existsSync('artifacts/questions.md'), 'thiếu artifacts/questions.md');

// 4. Review ảnh 100%: mọi file trong ledger ui-audit có note.
if (existsSync('artifacts/ui-audit/ledger.json')) {
  const ledger = JSON.parse(readFileSync('artifacts/ui-audit/ledger.json', 'utf8'));
  let notes = {};
  try { notes = JSON.parse(readFileSync('artifacts/ui-audit/review-notes.json', 'utf8')); } catch { /* none */ }
  const unreviewed = ledger.filter((e) => !(typeof notes[e.file] === 'string' && notes[e.file].trim().length > 10));
  need(unreviewed.length === 0, `ảnh chưa review: ${unreviewed.map((e) => e.file).slice(0, 5).join(', ')}`);
  need(ledger.length > 0, 'ledger rỗng');
  let current=[];
  try{current=JSON.parse(readFileSync('artifacts/ui-audit/review-current.json','utf8')).records || [];}catch{}
  const stale=ledger.filter(e=>{
    const review=current.find(r=>r.file===e.file);
    return !review || review.note!==notes[e.file] || !existsSync(`artifacts/ui-audit/${e.file}`) || review.sha256!==createHash('sha256').update(readFileSync(`artifacts/ui-audit/${e.file}`)).digest('hex');
  });
  need(stale.length===0,`ảnh chưa được review theo nội dung hiện tại: ${stale.map(e=>e.file).slice(0,5).join(', ')}`);

} else {
  need(false, 'thiếu artifacts/ui-audit/ledger.json (T61 chưa chạy)');
}

// 5. Full-suite report: exec_count==1 cho executed; rerun chỉ bài lỗi.
if (reportArg && existsSync(reportArg)) {
  const rep = JSON.parse(readFileSync(reportArg, 'utf8'));
  const rows = Array.isArray(rep) ? rep : rep.report || [];
  const expected = readdirSync('tests/e2e').filter(file => file.endsWith('.mjs'));
  const { executed, failed, invalidExecutions, unverified, missing, duplicates } = assessSuiteEvidence(rows, expected);
  need(missing.length === 0, `report thiếu bài: ${missing.join(', ')}`);
  need(duplicates.length === 0, `report trùng bài: ${duplicates.join(', ')}`, 'FAIL');
  need(executed.length > 0, 'report rỗng');
  need(invalidExecutions.length === 0, 'có bài exec_count ≠ 1 (chạy lại bài xanh)', 'FAIL');
  need(failed.length === 0, `suite còn đỏ: ${failed.map((r) => r.file).slice(0, 8).join(', ')}`, 'FAIL');
  need(unverified.length === 0, `suite chưa được xác minh: ${unverified.map(row => row.file).join(', ')}`);
} else {
  need(false, `thiếu full-suite report (--report, got '${reportArg || 'trống'}')`);
}

// 6. Secrets/package hash: manifest khớp ZIP thật.
try {
  const { createHash } = await import('node:crypto');
  const v = JSON.parse(readFileSync('delivery/PMO_HANDOVER_2026-10-09/PACKAGE_VERIFICATION.json', 'utf8'));
  const sha = createHash('sha256').update(readFileSync('delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip')).digest('hex');
  need(v.zip_sha256 === sha, 'SHA manifest không khớp ZIP', 'FAIL');
  need(v.status === 'PASS' && v.verified_at && v.frontend_build === 'PASS'
    && ['freshdb-init.mjs', 'api.mjs', 'browser.mjs'].every(suite => v.suites?.includes(suite)),
  'ZIP chưa có bằng chứng clean install, build, API và browser');
} catch {
  need(false, 'thiếu PACKAGE_VERIFICATION.json/ZIP (T65/T66 chưa chạy)');
}

const verdict = reasons.length === 0 ? 'ACCEPTED' : 'NOT_ACCEPTED';
const status = reasons.length === 0 ? 'PASS' : findings.some(finding => finding.kind === 'FAIL') ? 'FAIL' : 'BLOCKED';
console.log(JSON.stringify({ verdict, status, blocked, reasons, findings }, null, 2));
process.exit(reasons.length ? 1 : 0);
