import '../tools/require-test-target.mjs';
// P2-12: permission middleware enforced — role/action matrix on real routes.
// admin bypass; CEO read/approve but no data entry; PM writes own project;
// PMO cross-project read but no schedule write; SITE stays field-scoped.
// Run: DATABASE_URL=postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo node tests/e2e/p2-authz-matrix.mjs
import { legacyFixture } from './support/legacy-fixture.mjs';


// Dọn dữ liệu thật nếu bài kiểm dừng giữa chừng — xem `lib-cleanup.mjs`.
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const { s, projectId } = await legacyFixture({ port: 3678 });
const BASE = s.base;
// B16: route `PATCH /api/projects/:id/construction-schedule/:itemId` đã nghỉ hưu;
// ma trận đo trên route v2 `PATCH /api/activities/:id` — cùng module `schedule`,
// cùng action `write` (`backend/src/lib/permission-middleware.js:144`), nên từng ô
// role × quyền giữ nguyên.
let activityId = null;
let adminToken = null;

try {
  const loginAs = async (email) => fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }) }).then(r => r.json()).then(j => j.token);
  const T = {};
  for (const e of ['admin@hbg.com', 'ceo@hbg.com', 'pm@hbg.com', 'pmo@hbg.com', 'site@hbg.com', 'technical@hbg.com']) T[e] = await loginAs(e);
  adminToken = T['admin@hbg.com'];
  const H = (t) => ({ 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) });
  const call = (t, m, p, b) => fetch(BASE + p, { method: m, headers: H(t), body: b ? JSON.stringify(b) : undefined }).then(r => r.status);

  const act = await fetch(BASE + `/api/projects/${projectId}/construction/activities`, {
    method: 'POST', headers: H(adminToken), body: JSON.stringify({ code: `AUTHZ-${Date.now()}` }),
  }).then(async (r) => ({ s: r.status, j: await r.json() }));
  activityId = act.j?.id || null;
  ok(act.s === 201 && Boolean(activityId), `tạo activity để đo ma trận (got ${act.s}${act.j?.error ? `: ${act.j.error}` : ''})`);

  // unauthenticated
  ok((await call(null, 'GET', `/api/projects/${projectId}/construction-schedule`)) === 401, 'no token → 401');

  // admin bypass
  ok((await call(T['admin@hbg.com'], 'GET', '/api/master-data/vendors')) === 200, 'admin bypasses matrix');

  // CEO has portfolio read and approval scope, but no ordinary schedule entry.
  ok((await call(T['ceo@hbg.com'], 'GET', `/api/projects/${projectId}/construction-schedule?limit=1`)) === 200,
    'CEO reads project schedule');
  ok((await call(T['ceo@hbg.com'], 'PATCH', `/api/activities/${activityId}`, { status: 'IN_PROGRESS' })) === 403,
    'CEO cannot edit schedule progress');

  // PM writes own project (member via backfill)
  const sched = await fetch(BASE + `/api/projects/${projectId}/construction-schedule?limit=1`, { headers: H(T['pm@hbg.com']) }).then(async r => ({ s: r.status, j: await r.json() }));
  ok(sched.s === 200, `PM reads own project schedule (got ${sched.s})`);
  const pw = await call(T['pm@hbg.com'], 'PATCH', `/api/activities/${activityId}`, { status: 'IN_PROGRESS' });
  ok(pw === 200, `PM writes own schedule (got ${pw})`);

  // PMO cannot write schedule (matrix write=false) but can read + write directives
  const pmoW = await call(T['pmo@hbg.com'], 'PATCH', `/api/activities/${activityId}`, { status: 'DONE' });
  ok(pmoW === 403, `PMO denied schedule write (got ${pmoW})`);
  const pmoR = await call(T['pmo@hbg.com'], 'GET', `/api/projects/${projectId}/construction-schedule?limit=1`);
  ok(pmoR === 200, 'PMO reads schedule');
  const pmoD = await fetch(BASE + '/api/directives', { method: 'POST', headers: H(T['pmo@hbg.com']), body: JSON.stringify({ project_id: projectId, body: 'matrix test directive' }) }).then(async r => ({ s: r.status, j: await r.json() }));
  ok(pmoD.s === 200, `PMO writes directive (got ${pmoD.s})`);

  // SITE cannot read master-data, cannot write payment-adjacent, can write schedule (member)
  ok((await call(T['site@hbg.com'], 'GET', '/api/master-data/vendors')) === 403, 'SITE denied master-data read');
  ok((await call(T['site@hbg.com'], 'PATCH', `/api/activities/${activityId}`, { status: 'DONE' })) === 200, 'SITE writes assigned schedule');
  // SITE cannot approve payments
  const pr = await fetch(BASE + `/api/projects/${projectId}/payment-requests?limit=1`, { headers: H(T['admin@hbg.com']) }).then(r => r.json());
  if (pr?.[0]) {
    const denied = await call(T['site@hbg.com'], 'PUT', `/api/payment-requests/${pr[0].id}`, { status: 'APPROVED' });
    ok(denied === 403, 'SITE denied payment approve');
  } else ok(false, 'no PR to test approve guard (fixture phải có PR)');

  // cleanup directive
  if (pmoD.j?.id) {
    await s.db.query("DELETE FROM notifications WHERE resource_type='directive' AND resource_id=$1", [pmoD.j.id]);
    await s.db.query('DELETE FROM directives WHERE id=$1', [pmoD.j.id]);
  }
} finally {
  if (activityId) {
    await s.db.query('DELETE FROM audit_log WHERE resource_type = $1 AND resource_id = $2', ['activity', activityId]).catch(() => {});
    await s.db.query('DELETE FROM activities WHERE id=$1', [activityId]).catch(() => {});
  }
  await s.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
