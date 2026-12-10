import '../tools/require-test-target.mjs';
// ACCEPT_DELAY = "chủ dự án chấp nhận trễ hạn", nên quyết định phải áp được cho cả
// kịch bản KHÔNG khả thi. Decision set chỉ được miễn bộ lọc FEASIBLE cho ACCEPT_DELAY;
// mọi quyết định khác giữ luật cũ. Ngày kết thúc sau khi áp là ngày do chính
// planScheduleChange tính cho targetEnd, không phải target cộng tay.
// Run: node scripts/with-test-db.mjs --task T78 -- node tests/e2e/accept-delay.mjs
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';

const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push({ name, status: 'PASS' }); }
  catch (e) { results.push({ name, status: 'FAIL', error: e.message }); }
  const r = results.at(-1);
  console.log(`${r.status} ${name}${r.error ? `: ${r.error}` : ''}`);
};

const s = await scratch({ prefix: 'accept_delay', port: 3651 });
try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const base = s.base;
  const login = await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(login.token, `login failed: ${JSON.stringify(login)}`);
  const headers = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };
  const owner = login.user.id;

  const pid = (await s.db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-ACCEPT-DELAY','Synthetic accept delay') RETURNING id")).rows[0].id;
  await s.db.query("INSERT INTO zones(project_id,code) VALUES($1,'SYNTHETIC-AD')", [pid]);
  await s.db.query("INSERT INTO project_metric_policies(project_id,tenant_id,working_weekdays,calendar_source,owner_id) VALUES($1,1,ARRAY[1,2,3,4,5,6,7],'SYNTHETIC calendar',$2)", [pid, owner]);
  const zone = (await s.db.query('SELECT min(id) AS z FROM zones WHERE project_id=$1', [pid])).rows[0].z;
  const a = (await s.db.query("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_start_date,plan_end_date,plan_duration_days,progress_pct) VALUES($1,$2,'SYNTHETIC slab','2026-01-05','2026-01-14',10,0) RETURNING id", [pid, zone])).rows[0].id;
  const b = (await s.db.query("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_start_date,plan_end_date,plan_duration_days,progress_pct) VALUES($1,$2,'SYNTHETIC finish','2026-01-05','2026-01-09',5,0) RETURNING id", [pid, zone])).rows[0].id;
  const link = (await s.db.query("INSERT INTO schedule_links(project_id,predecessor_id,successor_id,link_type,lag_days) VALUES($1,$2,$3,'FS',0) RETURNING id", [pid, a, b])).rows[0].id;
  // Overlap được chứng nhận để RESEQUENCE thật sự AVAILABLE: nhờ vậy "vẫn bị lọc"
  // đo đúng bộ lọc FEASIBLE, không phải đo một option vốn đã UNAVAILABLE.
  await s.db.query('INSERT INTO planner_recovery_certifications(tenant_id,project_id,approved_by,evidence) VALUES(1,$1,$2,$3)', [pid, owner, {
    source_tag: 'USER_ENTERED', source_id: 'SYNTHETIC-cert',
    overlaps: [{ link_id: link, link_type: 'SS', lag_days: 0 }],
  }]);

  const call = async (path = '', method = 'GET', body, key = 'set', extra = {}) => {
    const r = await fetch(`${base}/api/projects/${pid}/decision-sets${path}`, {
      method, headers: { ...headers, 'Idempotency-Key': key, ...extra },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await r.json(); } catch {}
    return { status: r.status, body: data };
  };

  const TARGET = '2026-01-10';
  const infeasibleBody = { request: { target_end_date: TARGET }, reason: 'SYNTHETIC accept delay', model_off: true };
  let set1, accept1;

  await test('infeasible target keeps ACCEPT_DELAY in the decision set', async () => {
    const r = await call('', 'POST', infeasibleBody, 'set-infeasible');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    set1 = r.body;
    accept1 = r.body.drafts.find(d => d.result.option === 'ACCEPT_DELAY');
    assert(accept1, `ACCEPT_DELAY missing from drafts; unavailable=${JSON.stringify(r.body.unavailable?.map(u => u.type))}`);
    assert.equal(accept1.result.plan.status, 'INFEASIBLE');
    assert.equal(accept1.result.plan.target.end_date, TARGET);
    assert.equal(accept1.result.plan.after.finish_date, '2026-01-20');
    // Không nới luật cho quyết định khác: RESEQUENCE tính được nhưng vẫn không đạt mục tiêu.
    assert(r.body.unavailable.some(u => u.type === 'RESEQUENCE'), `RESEQUENCE must stay filtered: ${JSON.stringify(r.body.unavailable)}`);
    assert(!r.body.drafts.some(d => d.result.option === 'RESEQUENCE'));
  });

  await test('ACCEPT_DELAY applies the computed finish and reports still_infeasible', async () => {
    assert(accept1, 'no ACCEPT_DELAY draft from the previous step');
    const expected = accept1.result.plan.after.finish_date;
    const r = await call(`/${set1.id}/approve`, 'POST', { draft_id: accept1.id, reason: 'SYNTHETIC accept delay approval' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const approved = r.body.drafts.find(d => d.id === accept1.id);
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.result.acceptance?.still_infeasible, true, `acceptance=${JSON.stringify(approved.result.acceptance)}`);
    assert.equal(approved.result.acceptance.target_end_date, TARGET);
    assert.equal(approved.result.acceptance.finish_date, expected);
    const project = (await s.db.query('SELECT end_date::text AS d FROM projects WHERE id=$1', [pid])).rows[0];
    assert.equal(project.d, expected, 'project end date must be the same computed finish, not target plus a hand-added offset');
    assert.notEqual(project.d, TARGET);
  });

  await test('repeating the decision does not shift the schedule twice', async () => {
    assert(set1 && accept1, 'previous decision missing');
    const before = (await s.db.query('SELECT end_date::text AS d FROM projects WHERE id=$1', [pid])).rows[0].d;
    const baselines = (await s.db.query('SELECT count(*)::int AS n FROM schedule_baselines WHERE project_id=$1', [pid])).rows[0].n;
    const replay = await call('', 'POST', infeasibleBody, 'set-infeasible');
    assert.equal(replay.status, 201, JSON.stringify(replay.body));
    assert.equal(replay.body.id, set1.id);
    assert.equal(replay.body.drafts.length, set1.drafts.length);
    const again = await call(`/${set1.id}/approve`, 'POST', { draft_id: accept1.id, reason: 'SYNTHETIC repeat' });
    assert.equal(again.status, 409, `second decision must be refused, got ${again.status}`);
    assert.equal((await s.db.query('SELECT end_date::text AS d FROM projects WHERE id=$1', [pid])).rows[0].d, before);
    assert.equal((await s.db.query('SELECT count(*)::int AS n FROM schedule_baselines WHERE project_id=$1', [pid])).rows[0].n, baselines);
  });

  await test('feasible ACCEPT_DELAY still applies normally', async () => {
    const body = { request: { delay_event: { activity_id: a, duration_working_days: 5, reason: 'SYNTHETIC rain' } }, reason: 'SYNTHETIC feasible accept delay', model_off: true };
    const r = await call('', 'POST', body, 'set-feasible');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const draft = r.body.drafts.find(d => d.result.option === 'ACCEPT_DELAY');
    assert(draft, `ACCEPT_DELAY missing; unavailable=${JSON.stringify(r.body.unavailable)}`);
    assert.equal(draft.result.plan.status, 'FEASIBLE');
    const expected = draft.result.plan.after.finish_date;
    const ap = await call(`/${r.body.id}/approve`, 'POST', { draft_id: draft.id, reason: 'SYNTHETIC feasible approval' });
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    const approved = ap.body.drafts.find(d => d.id === draft.id);
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.result.acceptance, undefined, 'a feasible plan is not reported as still infeasible');
    assert.equal((await s.db.query('SELECT end_date::text AS d FROM projects WHERE id=$1', [pid])).rows[0].d, expected);
  });
} finally {
  await s.close();
}
process.exitCode = results.some(r => r.status === 'FAIL') ? 1 : 0;
