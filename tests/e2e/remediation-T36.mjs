// T36 — OTD six completed months. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T36 -- node tests/e2e/remediation-T36.mjs
import assert from 'node:assert/strict';
import { assertLocalized } from './support/localized-source.mjs';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { completedMonthsWindow } from '../../backend/src/routes/otd.js';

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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/OTDPage.jsx'), 'utf8');

await check('Jan cross-year: 6 completed months đúng', () => {
  const w = completedMonthsWindow(6, new Date(2026, 0, 15));
  assert.equal(w.window_start, '2025-07-01', `got ${w.window_start}`);
  assert.equal(w.window_end_exclusive, '2026-01-01', `got ${w.window_end_exclusive}`);
  const now = completedMonthsWindow(6, new Date(2026, 9, 9));
  assert.equal(now.window_start, '2026-04-01', `got ${now.window_start}`);
  assert.equal(now.window_end_exclusive, '2026-10-01', `got ${now.window_end_exclusive}`);
});

await check('breadcrumb Progress + null-pct lý do + tháng locale', () => {
  assert.ok(ui.includes('otd-breadcrumb'), 'thiếu breadcrumb');
  assert.ok(ui.includes('/hq/progress'), 'breadcrumb phải về Progress');
  assertLocalized(ui, 'otd.breadcrumb_otd');
  assertLocalized(ui, 'otd.subtitle');
  assert.ok(ui.includes('otd-no-data'), 'pct null phải hiện lý do');
  assert.ok(!/\.toLocaleDateString\('vi-VN'/.test(ui), 'tháng cứng vi-VN');
  assert.ok(ui.includes('otd-window') && ui.includes('window_end_exclusive'), 'thiếu window hiện rõ');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${process.env.TEST_NONCE}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T36-${process.env.TEST_NONCE.slice(0, 6)}`, 'T36 zone'])).rows[0].id;
// Six completed calendar months, two items each (one on time, one late),
// plus three items in the current/future months outside the window.
const monthEndExclusive = (await owner.query("SELECT date_trunc('month', CURRENT_DATE)::date::text AS d")).rows[0].d;
const calendarMonth = (offset) => {
  const [year, month] = monthEndExclusive.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10);
};
const expectedMonths = Array.from({ length: 6 }, (_, i) => calendarMonth(i - 6));
const rows = expectedMonths.flatMap((month) => [
  [month.slice(0, 7) + '-05', month.slice(0, 7) + '-04', 'DONE'],
  [month.slice(0, 7) + '-05', month.slice(0, 7) + '-10', 'DONE'],
]);
for (let i = 0; i < 3; i++) rows.push([calendarMonth(i).slice(0, 7) + '-05', null, 'IN_PROGRESS']);
for (const [i, [plan, actual, status]] of rows.entries()) {
  await owner.query(
    `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, actual_end_date, progress_pct, status)
     VALUES ($1,$2,'T36','I',1,0,$3,$4,$5,$6::date,$7::date,$8,$9)`,
    [pid, zone, 300 + i, `T36-${i}`, plan.slice(0, 7) + '-01', plan, actual, actual ? 1 : 0.2, status],
  );
}
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('trend đúng 6 tháng hoàn tất, counts khớp SQL oracle', async () => {
  const body = await (await fetch(`${BASE}/api/projects/${pid}/otd`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.equal(body.window_start, expectedMonths[0], `window_start sai: ${body.window_start}`);
  assert.equal(body.window_end_exclusive, monthEndExclusive, `window_end sai: ${body.window_end_exclusive}`);
  const months = body.trend.map((r) => r.month);
  assert.deepEqual(months, expectedMonths, `trend sai: ${months}`);
  assert.ok(months.every((m) => m < monthEndExclusive), 'lọt tháng hiện tại/tương lai');
  for (const row of body.trend) {
    const oracle = (await owner.query(
      `SELECT count(*)::int n, SUM(CASE WHEN actual_end_date <= plan_end_date THEN 1 ELSE 0 END)::int o
       FROM construction_schedule_items WHERE project_id = $1 AND date_trunc('month', plan_end_date)::date = $2::date`,
      [pid, row.month])).rows[0];
    assert.equal(row.total, oracle.n, `${row.month}: total ${row.total} ≠ ${oracle.n}`);
    assert.equal(row.on_time, oracle.o, `${row.month}: on_time ${row.on_time} ≠ ${oracle.o}`);
  }
  assert.equal(body.total, 12, `total phải 12, got ${body.total}`);
  assert.equal(body.on_time, 6, `on_time phải 6, got ${body.on_time}`);
});

await check('unknown finish không thành 0%: empty → null + lý do', async () => {
  const emptyPid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-EMPTY-${process.env.TEST_NONCE}`])).rows[0].id;
  const adm = await login('admin@hbg.com');
  const body = await (await fetch(`${BASE}/api/projects/${emptyPid}/otd`, { headers: { Authorization: `Bearer ${adm}` } })).json();
  assert.equal(body.total, 0);
  assert.equal(body.otd_pct, null, `empty phải null, got ${body.otd_pct}`);
  assert.ok(body.reason_vi && body.reason_en, 'thiếu lý do song ngữ');
});

await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't36-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel OTD VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
