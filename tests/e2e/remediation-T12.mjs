// T12 — progress definitions chung. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T12 -- node tests/e2e/remediation-T12.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { normalizeProgress, isCompleteProgress, isOverdueSchedule, classifyScheduleItem, scheduleCompletion } from '../../backend/src/lib/progress-presentation.js';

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
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const TODAY = day(0);

// Pure: 5 kinds — complete100, unknown, 0, lateactive(scale-100), futuredue.
await check('normalize: null→null (không đoán 0), scale-100 chuẩn hoá', () => {
  assert.equal(normalizeProgress(null), null);
  assert.equal(normalizeProgress(''), null);
  assert.equal(normalizeProgress(undefined), null);
  assert.equal(normalizeProgress(0), 0);
  assert.equal(normalizeProgress(1), 1);
  assert.equal(normalizeProgress(85), 0.85);
  assert.equal(normalizeProgress('abc'), null);
});
await check('complete100/unknown/0/late/future phân loại đúng', () => {
  assert.equal(isCompleteProgress(1), true);
  assert.equal(isCompleteProgress(100), true);
  assert.equal(isCompleteProgress(0.5), false);
  assert.equal(isCompleteProgress(null), false);
  const c1 = classifyScheduleItem({ progress_pct: 1, plan_end_date: day(-5), status: 'DONE' }, TODAY);
  assert.equal(c1.complete, true);
  assert.equal(c1.overdue, false);
  const c2 = classifyScheduleItem({ progress_pct: null, plan_end_date: day(-5), status: 'IN_PROGRESS' }, TODAY);
  assert.equal(c2.unknownProgress, true);
  assert.ok(c2.reasons.length > 0);
  const c3 = classifyScheduleItem({ progress_pct: 0, plan_end_date: day(-5), status: 'IN_PROGRESS' }, TODAY);
  assert.equal(c3.overdue, true);
  const c4 = classifyScheduleItem({ progress_pct: 85, plan_end_date: day(-5), status: 'IN_PROGRESS' }, TODAY);
  assert.equal(c4.overdue, true, 'scale-100 phải overdue như 0.85');
  assert.equal(c4.complete, false);
  const c5 = classifyScheduleItem({ progress_pct: 0.2, plan_end_date: day(5), status: 'IN_PROGRESS' }, TODAY);
  assert.equal(c5.overdue, false);
  assert.equal(c5.complete, false);
});
await check('due TODAY không overdue (VN midnight, date-only)', () => {
  assert.equal(isOverdueSchedule({ progress_pct: 0.3, plan_end_date: TODAY, status: 'IN_PROGRESS' }, TODAY), false);
  assert.equal(isOverdueSchedule({ progress_pct: 0.3, plan_end_date: day(-1), status: 'IN_PROGRESS' }, TODAY), true);
  assert.equal(isOverdueSchedule({ progress_pct: 1, plan_end_date: day(-9), status: 'DONE' }, TODAY), false);
});
await check('scheduleCompletion tách completed/total/missing', () => {
  const r = scheduleCompletion([
    { progress_pct: 1 }, { progress_pct: null }, { progress_pct: 0 }, { progress_pct: 85 }, { progress_pct: 0.2 },
  ], TODAY);
  assert.equal(r.completed, 1);
  assert.equal(r.total, 5);
  assert.equal(r.missing.length, 1);
});

// Fixture 6 rows trên scratch → attention + metric.
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T12-${nonce.slice(0, 6)}`, 'T12 zone'])).rows[0].id;
const tag = `T12-${nonce.slice(0, 6).toUpperCase()}`;
const rows = [
  ['C1', 1, day(-5), 'DONE'],
  ['U1', null, day(-5), 'IN_PROGRESS'],
  ['Z1', 0, day(-5), 'IN_PROGRESS'],
  ['L1', 85, day(-5), 'IN_PROGRESS'],
  ['F1', 0.2, day(5), 'IN_PROGRESS'],
  ['T1', 0.3, TODAY, 'IN_PROGRESS'],
];
for (const [i, [suffix, pct, end, status]] of rows.entries()) {
  await owner.query(
    `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status)
     VALUES ($1,$2,'T12', 'I', 1, 0, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
    [pid, zone, i + 1, `${tag}-${suffix}`, day(-30), end, pct, status],
  );
}
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('attention schedule = 3 (U1,Z1,L1) khớp SQL oracle độc lập', async () => {
  const a = await (await fetch(`${BASE}/api/jobs/attention?project_id=${pid}`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  const sched = (a.groups || []).find((g) => g.key === 'schedule');
  assert.ok(sched, 'thiếu nhóm schedule');
  const oracle = Number((await owner.query(
    `SELECT count(*)::int n FROM construction_schedule_items
     WHERE project_id = $1 AND plan_end_date < CURRENT_DATE
     AND CASE WHEN progress_pct > 1 THEN progress_pct/100 ELSE COALESCE(progress_pct, 0) END < 1
     AND COALESCE(status,'') != 'DONE'`, [pid])).rows[0].n);
  assert.equal(oracle, 3, `oracle phải 3, got ${oracle}`);
  assert.equal(sched.count, oracle, `attention ${sched.count} ≠ oracle ${oracle}`);
});
await check('metric completion tách completed/total, weighted giữ nguyên ý nghĩa', async () => {
  // section=project là hợp đồng đầy đủ (summary lọc theo primary set — việc đưa
  // completion vào summary thuộc followup dashboard, xem artifacts/questions.md).
  const m = await (await fetch(`${BASE}/api/projects/${pid}/metrics?section=project`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  const ms = m.project?.metrics || m.metrics || [];
  const done = ms.find((x) => x.key === 'schedule_completed_count');
  const total = ms.find((x) => x.key === 'schedule_total_count');
  assert.ok(done && total, 'thiếu metric completion');
  assert.equal(done.value, 1, `completed phải 1, got ${done.value}`);
  assert.equal(total.value, 6, `total phải 6, got ${total.value}`);
  assert.ok(/denominator 6/.test(done.confidence?.reasons?.join(' ') || ''), 'thiếu mẫu số rõ trong reason');
});
await owner.end();

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
