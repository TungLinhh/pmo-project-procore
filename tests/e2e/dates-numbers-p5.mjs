import '../tools/require-test-target.mjs';
// P4/P5 (BUG_FIX_PLAN đợt 5, mục 22/23/24):
//   1. ONE shared date/number helper: local calendar days, never
//      `toISOString().slice(0,10)` for a business date (+07 loses a day).
//   2. ONE progress_pct scale: stored fraction 0..1 is canonical; legacy
//      0..100 rows are normalized at every read.
//   3. RETENTION_MIN_ROWS='' means UNSET (default 10000), not 0.
//
// Every assertion is written so the old behaviour makes it FAIL: the TZ child
// prints both the UTC slice and the helper result, and the metrics fixture
// stores progress_pct=50 (percent) expecting 50 (not 5000).
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localDateStr, dateOnly, addDaysStr, parseDateOnly, toDate, toFloat } from '../../backend/src/lib/dates.js';
import { toDate as excelToDate, toFloat as excelToFloat } from '../../backend/src/lib/excel.js';
import { normalizeProgress, toProgressPct, isCompleteProgress } from '../../backend/src/lib/progress-presentation.js';
import { progressFraction, progressPercent } from '../../frontend/src/utils/progress.js';
import { retentionMinRows } from '../../backend/src/lib/retention.js';
import { calculateMetrics } from '../../backend/src/lib/metrics/calculate.js';
import { deriveStatus } from '../../backend/src/services/ingest/construction_schedule.js';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const eq = (actual, expected, msg) => ok(Object.is(actual, expected), `${msg} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const url = (rel) => pathToFileURL(`${ROOT}/${rel}`).href;

// ── 1. Local calendar day ────────────────────────────────────────────────
// A fixed instant that is 2026-12-07 00:30 in Vietnam but still 12-06 in UTC.
// TZ is set for the CHILD because Node fixes the zone at process start.
const probe = `
import { localDateStr, dateOnly } from ${JSON.stringify(url('backend/src/lib/dates.js'))};
import { dateDiffDays } from ${JSON.stringify(url('backend/src/lib/cpm.js'))};
import { csvCell } from ${JSON.stringify(url('backend/src/lib/csv.js'))};
const d = new Date('2026-12-07T00:30:00+07:00');
console.log(JSON.stringify({
  utcSlice: d.toISOString().slice(0, 10),
  localDateStr: localDateStr(d),
  dateOnly: dateOnly(new Date(2026, 11, 7)),
  diff: dateDiffDays('2026-12-01', new Date(2026, 11, 7)),
  csv: csvCell(new Date(2026, 11, 7)),
}));
`;
const child = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
  env: { ...process.env, TZ: 'Asia/Ho_Chi_Minh' }, encoding: 'utf8',
}));
eq(child.utcSlice, '2026-12-06', 'probe: toISOString().slice(0,10) is the PREVIOUS day at +07 (the bug)');
eq(child.localDateStr, '2026-12-07', 'localDateStr keeps the local calendar day at +07');
eq(child.dateOnly, '2026-12-07', 'dateOnly(Date) keeps the local calendar day at +07');
eq(child.diff, 6, 'cpm.dateDiffDays counts calendar days from a local-midnight Date');
eq(child.csv, '2026-12-07', 'csvCell(Date) writes the local calendar day');

eq(localDateStr('2026-12-07'), '2026-12-07', 'localDateStr leaves a date-only string unchanged');
eq(addDaysStr('2026-12-31', 1), '2027-01-01', 'addDaysStr crosses the year');
eq(addDaysStr('2026-03-01', -1), '2026-02-28', 'addDaysStr crosses a non-leap month');
eq(addDaysStr('2026-02-30', 0), null, 'addDaysStr refuses a non-existent day');
ok(parseDateOnly('2026-12-07')?.d === 7, 'parseDateOnly accepts a real day');
eq(parseDateOnly('2026-02-30'), null, 'parseDateOnly refuses 2026-02-30');

// ── 2. toDate/toFloat still reachable through excel.js ──────────────────
ok(excelToDate === toDate, 'excel.js re-exports the same toDate (no second copy)');
ok(excelToFloat === toFloat, 'excel.js re-exports the same toFloat (no second copy)');
eq(toDate('15/01/2026'), '2026-01-15', "toDate reads dd/mm/yyyy");
eq(toDate('2026-12-07'), '2026-12-07', 'toDate reads ISO');
eq(toDate(new Date(2026, 0, 15)), '2026-01-15', 'toDate reads a local-midnight Date');
eq(toFloat('1.234,5'), 1234.5, "toFloat reads the vi separator (1.234,5)");
eq(toFloat('1.234'), null, 'toFloat refuses the ambiguous 1.234');

// ── 3. One progress scale ────────────────────────────────────────────────
eq(normalizeProgress(50), 0.5, '50 (legacy percent) normalizes to 0.5');
eq(normalizeProgress(0.5), 0.5, '0.5 (canonical fraction) stays 0.5');
eq(toProgressPct(50), 50, 'toProgressPct(50) is 50%, not 5000%');
eq(toProgressPct(0.5), 50, 'toProgressPct(0.5) is 50%');
eq(toProgressPct(1), 100, 'toProgressPct(1) is 100% (1 is a full fraction here)');
eq(toProgressPct(null), null, 'toProgressPct(null) stays unknown');
eq(isCompleteProgress(50), false, 'a legacy 50 is 50%, so it is not complete');
eq(isCompleteProgress(100), true, 'a legacy 100 is 100%, so it is complete');
eq(isCompleteProgress(0.5), false, 'half a fraction is not complete');
eq(progressFraction(50), 0.5, 'frontend progressFraction agrees with the backend rule');
eq(progressPercent(50), 50, 'frontend progressPercent displays 50%');

// Compute path: one weighted leaf at progress_pct=50 must earn 50%, not 5000%.
const bundle = calculateMetrics({
  policy: {},
  schedule: [{ id: 1, work_item_id: 10, name_vi: 'Hạng mục đo', progress_pct: 50, plan_duration_days: 10, status: 'IN_PROGRESS', plan_start_date: '2026-01-01', plan_end_date: '2026-01-10' }],
  workItems: [], inputs: [{ id: 1, schedule_item_id: 1, is_leaf: true, weight: 1, weight_status: 'APPROVED', weight_signed_by: 7, department_id: null }],
  baselineItems: [], observations: [], links: [], baseline: null, holidays: [],
  plans: [], actuals: [], issues: [], shops: [], materials: [], contracts: [], payments: [], requests: [],
  departments: [], changes: [],
}, { projectId: 1, asOf: new Date().toISOString(), since: '2026-01-01', visibleModules: ['schedule'] });
const earned = bundle.project.metrics.find((m) => m.key === 'earned_progress_pct');
eq(earned?.value, 50, 'metrics earned_progress_pct is 50 for a stored 50 (not 5000)');

// Ingest path: the status derivation reads the same normalized value.
eq(deriveStatus(50, null), 'IN_PROGRESS', 'ingest deriveStatus(50) is 50%, not DONE');
eq(deriveStatus(100, null), 'DONE', 'ingest deriveStatus(100) is DONE');
eq(deriveStatus(0.5, null), 'IN_PROGRESS', 'ingest deriveStatus(0.5) is in progress');

// API path: a write of 50 is stored as the canonical 0.5 and read back as 0.5.
// Runs only when a harness server is available (with-test-db provides BASE_URL).
const BASE = process.env.BASE_URL;
if (BASE) {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const { token } = await login.json();
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const projects = await (await fetch(`${BASE}/api/projects`, { headers: H })).json();
  const list = Array.isArray(projects) ? projects : (projects?.items || []);
  const pid = list.find((p) => p.code === 'TEST-PROJECT')?.id ?? list[0]?.id;
  ok(pid != null, `API: có dự án để ghi (${pid})`);
  const code = `P5-SCALE-${Date.now()}`;
  const created = await fetch(`${BASE}/api/projects/${pid}/work-items`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ code, name_vi: 'P5 scale probe', progress_pct: 50 }),
  });
  const row = await created.json();
  eq(created.status, 201, 'API: tạo work item với progress_pct=50');
  eq(Number(row.progress_pct), 0.5, 'API: 50 được lưu thành 0.5 (một thang)');
  const patched = await fetch(`${BASE}/api/work-items/${row.id}`, {
    method: 'PATCH', headers: H, body: JSON.stringify({ progress_pct: 75 }),
  });
  const row2 = await patched.json();
  eq(Number(row2.progress_pct), 0.75, 'API: PATCH 75 lưu thành 0.75');
  const bad = await fetch(`${BASE}/api/work-items/${row.id}`, {
    method: 'PATCH', headers: H, body: JSON.stringify({ progress_pct: 'abc' }),
  });
  eq(bad.status, 400, 'API: progress_pct không phải số → 400, không lưu NaN');
  // Throwaway row in the harness scratch DB: delete it (the DB is dropped anyway).
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query('DELETE FROM work_items WHERE id = $1', [row.id]);
    await pool.end();
  }
} else {
  console.log('SKIP — API path (no BASE_URL; run under scripts/with-test-db.mjs)');
}

// ── 4. RETENTION_MIN_ROWS ────────────────────────────────────────────────
eq(retentionMinRows(undefined), 10000, 'unset → 10000');
eq(retentionMinRows(''), 10000, "'' → 10000 (does not disable the guard)");
eq(retentionMinRows('   '), 10000, 'whitespace → 10000');
eq(retentionMinRows('0'), 0, "explicit '0' → 0 (operator asked for it)");
eq(retentionMinRows('500'), 500, "'500' → 500");
eq(retentionMinRows('abc'), 10000, "'abc' → 10000");
const savedMinRows = process.env.RETENTION_MIN_ROWS;
process.env.RETENTION_MIN_ROWS = '';
eq(retentionMinRows(), 10000, "env RETENTION_MIN_ROWS='' → 10000 through the default argument");
if (savedMinRows === undefined) delete process.env.RETENTION_MIN_ROWS; else process.env.RETENTION_MIN_ROWS = savedMinRows;

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
