import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { normalizeGaps } from '../../backend/src/lib/cpm.js';

const s = await scratch({ port: 3597, prefix: 'calendar_budget' });
const checks = [];
const check = (name, condition, detail) => {
  checks.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
};
const add = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
try {
  await s.start({ AI_JOB_WORKER_DISABLED: '1' });
  const session = await (await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert.ok(session.token);
  const project = (await s.db.query(
    "INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,'CALENDAR-BUDGET','Synthetic calendar') RETURNING id", [session.user.tenant_id],
  )).rows[0].id;
  const zone = (await s.db.query("INSERT INTO zones(project_id,code) VALUES($1,'SYN') RETURNING id", [project])).rows[0].id;
  const anchor = new Date().toISOString().slice(0, 10);
  const target = add(anchor, 60);
  await s.db.query(
    `INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_duration_days,plan_start_date,plan_end_date,progress_pct)
     VALUES($1,$2,'Synthetic activity',80,$3,$4,0)`, [project, zone, anchor, add(anchor, 80)],
  );
  const holidays = Array.from({ length: 20 }, (_, i) => add(anchor, i + 1));
  for (const date of holidays) await s.db.query(
    "INSERT INTO site_holidays(tenant_id,holiday_date,name) VALUES($1,$2,'Synthetic closure') ON CONFLICT DO NOTHING", [session.user.tenant_id, date],
  );
  const normalized = normalizeGaps(holidays.map((date) => ({ from: date, to: date })));
  check('internal calendar retains more than ten holidays', normalized.length === 20, `got ${normalized.length}`);
  const response = await fetch(`${s.base}/api/projects/${project}/schedule-compress/preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ target_end_date: target, policy: { min_pct: 0.25 } }),
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  const daysOff = new Set((await s.db.query(
    'SELECT holiday_date::text AS d FROM site_holidays WHERE (tenant_id IS NULL OR tenant_id=$1) AND holiday_date BETWEEN $2 AND $3',
    [session.user.tenant_id, anchor, target],
  )).rows.map((row) => row.d));
  check('compression fits the actual working calendar', result.feasible && result.calendar_end <= target,
    JSON.stringify({ feasible: result.feasible, calendar_end: result.calendar_end, target }));
  check('duration budget excludes each holiday once', result.after_days === 60 - daysOff.size,
    `after=${result.after_days}, expected=${60 - daysOff.size}`);
  check('holiday evidence retains all applied days', [...daysOff].every((d) => result.holidays_applied.includes(d)), JSON.stringify(result.holidays_applied));
  assert.equal(checks.filter((c) => !c.ok).length, 0, JSON.stringify(checks.filter((c) => !c.ok)));
} finally { await s.close(); }
