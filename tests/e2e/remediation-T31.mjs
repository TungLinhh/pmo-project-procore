// T31 — HQ report sharedform. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T31 -- node tests/e2e/remediation-T31.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
const nonce = process.env.TEST_NONCE;
const app = readFileSync(join(ROOT, 'frontend/src/App.jsx'), 'utf8');
const form = readFileSync(join(ROOT, 'frontend/src/components/DailyReportForm.jsx'), 'utf8');
const field = readFileSync(join(ROOT, 'frontend/src/components/FieldShell.jsx'), 'utf8');

check('HQ wrapper dùng chung form dưới shell HQ; field giữ shell riêng', () => {
  assert.ok(/<Route path="daily-report" element=\{<HQDailyReport \/>\} \/>/.test(app), 'thiếu route HQ daily-report');
  const hqBlock = app.slice(app.indexOf('path="/hq"'), app.indexOf('path="/field"'));
  assert.ok(hqBlock.includes('daily-report'), 'route HQ phải trong HqShell');
  assert.ok(app.includes('DailyReportForm'), 'wrapper phải dùng chung form');
  const fieldBlock = app.slice(app.indexOf('path="/field"'));
  assert.ok(fieldBlock.includes('FieldShell') && fieldBlock.includes('daily-report'), 'field giữ shell + route riêng');
});
check('một picker ngữ cảnh mỗi shell; form không picker riêng', () => {
  assert.ok(!form.includes('ProjectPicker'), 'form không được picker thứ hai');
  assert.ok(field.includes('ProjectPicker'), 'field giữ picker');
});
check('số người trống bắt nhập tay (không im lặng 0); có labor/equipment', () => {
  assert.ok(!form.includes('prompt('), 'còn prompt()');
  assert.ok(/mpHeads.*trim\(\) === ''/.test(form), 'trống phải bắt nhập');
  assert.ok(!/parseInt\(.*\) \|\| 0/.test(form), 'còn silent 0');
  assert.ok(form.includes("mpKind === 'equipment'") && form.includes("value=\"labor\"") && form.includes("value=\"equipment\""), 'thiếu kind labor/equipment');
});

const day = '2026-10-09';
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const site = await login('site@hbg.com');

await check('submit SQL project khớp header; work/labor/equipment đúng', async () => {
  const c = await fetch(`${BASE}/api/projects/${pid}/daily-reports`, {
    method: 'POST', headers: { Authorization: `Bearer ${site}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ report_date: day, weather: 'nắng' }),
  });
  assert.equal(c.status, 200, `create report: got ${c.status}`);
  const rep = await c.json();
  const row = (await owner.query('SELECT project_id, report_date::text d FROM daily_reports WHERE id = $1', [rep.id])).rows[0];
  assert.equal(row.project_id, pid, 'SQL project phải khớp header');
  assert.equal(row.d, day);
  for (const [role, heads, kind] of [['Tho', 10, 'labor'], ['May', 5, 'equipment']]) {
    const m = await fetch(`${BASE}/api/daily-reports/${rep.id}/manpower`, {
      method: 'POST', headers: { Authorization: `Bearer ${site}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ role_code: role, headcount: heads, kind }),
    });
    assert.equal(m.status, 201, `add ${kind}: got ${m.status}`);
  }
  const rows = (await owner.query('SELECT role_code, headcount, kind FROM daily_manpower WHERE daily_report_id = $1 ORDER BY id', [rep.id])).rows;
  assert.deepEqual(rows.map((r) => [r.role_code, Number(r.headcount), r.kind]), [['Tho', 10, 'labor'], ['May', 5, 'equipment']], 'work/labor/equipment phải đúng');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't31-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel HQ/field form VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
