// T35 — Field context/forms. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T35 -- node tests/e2e/remediation-T35.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import viDict from '../../frontend/src/i18n/vi.js';
import enDict from '../../frontend/src/i18n/en.js';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const stubs = readFileSync(join(ROOT, 'frontend/src/field/FieldStubs.jsx'), 'utf8');
const shell = readFileSync(join(ROOT, 'frontend/src/components/FieldShell.jsx'), 'utf8');
// B16: `/field/daily-progress` đã nghỉ hưu ở Pha 9 (chuyển hướng sang
// `/field/daily-report`). Màn v2 là `components/DailyReportForm.jsx`; bất biến
// giữ nguyên: form KHÔNG có picker dự án riêng, chỉ đọc context chung.
const prog = readFileSync(join(ROOT, 'frontend/src/components/DailyReportForm.jsx'), 'utf8');

await check('một picker shell, không select thứ hai trong form', () => {
  assert.ok(shell.includes('ProjectPicker'), 'shell phải có picker duy nhất');
  const dupes = (stubs.match(/setProjectId\(Number\(e\.target\.value\)\)/g) || []).length;
  assert.equal(dupes, 0, `còn ${dupes} select dự án thứ hai trong form`);
  assert.ok(!/const \[projectList, setProjectList\]/.test(stubs), 'form còn projectList riêng');
  assert.ok(/const \[projectId\] = useProjectSelection\(\)/.test(prog), 'DailyReport phải dùng context chung');
  assert.ok(!prog.includes('ProjectPicker') && !prog.includes('setSelectedProject'), 'DailyReport không picker riêng');
});

await check('review chặn lẫn context: banner + mã dự án nguồn', () => {
  assert.ok(stubs.includes('field-review-mismatch'), 'thiếu banner mismatch');
  assert.ok(stubs.includes('report.project_id') && stubs.includes('contextProject'), 'phải so nguồn vs context');
  // Câu báo lệch dự án phải đi qua i18n: khoá có ở CẢ hai từ điển, source gọi
  // `t()`, và không còn câu VI/EN cứng nằm thẳng trong component.
  assert.ok(Object.hasOwn(viDict, 'fld.record_mismatch') && Object.hasOwn(enDict, 'fld.record_mismatch'), 'thiếu khoá fld.record_mismatch ở vi.js/en.js');
  assert.ok(stubs.includes("t('fld.record_mismatch'"), 'banner mismatch không gọi t(fld.record_mismatch)');
  assert.ok(!stubs.includes('khác dự án đang chọn') && !stubs.includes('different from selected project'), 'còn câu báo lệch dự án cứng trong FieldStubs');
});

await check('NULL headcount hiện lý do, không gộp 0', () => {
  assert.ok(stubs.includes('row.headcount == null'), 'thiếu tách NULL');
  assert.ok(stubs.includes("t('mp.unavailable')"), 'thiếu nhãn lý do có sẵn');
});

const day = '2026-10-09';
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${process.env.TEST_NONCE}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const site = await login('site@hbg.com');

await check('site ghi report + manpower đúng project SQL', async () => {
  const c = await fetch(`${BASE}/api/projects/${pid}/daily-reports`, {
    method: 'POST', headers: { Authorization: `Bearer ${site}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ report_date: day, weather: 'nắng' }),
  });
  assert.equal(c.status, 200, `create report: got ${c.status}`);
  const rep = await c.json();
  const row = (await owner.query('SELECT project_id FROM daily_reports WHERE id = $1', [rep.id])).rows[0];
  assert.equal(row.project_id, pid, 'SQL project phải khớp header');
  const m = await fetch(`${BASE}/api/daily-reports/${rep.id}/manpower`, {
    method: 'POST', headers: { Authorization: `Bearer ${site}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role_code: 'Tho', headcount: 10, kind: 'labor' }),
  });
  assert.equal(m.status, 201, `add manpower: got ${m.status}`);
  const mr = (await owner.query('SELECT headcount, kind FROM daily_manpower WHERE daily_report_id = $1', [rep.id])).rows[0];
  assert.equal(Number(mr.headcount), 10);
  assert.equal(mr.kind, 'labor');
  globalThis.__t35rep = rep.id;
});

await check('report mở theo id trả đúng project (không lẫn)', async () => {
  const r = await fetch(`${BASE}/api/daily-reports/${globalThis.__t35rep}/full`, { headers: { Authorization: `Bearer ${site}` } });
  assert.equal(r.status, 200, `full: got ${r.status}`);
  assert.equal((await r.json()).project_id, pid, 'full phải đúng project');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't35-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel field VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
