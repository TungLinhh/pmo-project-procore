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
const targetId = (await s.db.query('SELECT id FROM construction_schedule_items WHERE project_id=$1 ORDER BY id LIMIT 1', [projectId])).rows[0].id;
let itemId = null;
let originalProgress = null;
let adminToken = null;

try {
  const loginAs = async (email) => fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }) }).then(r => r.json()).then(j => j.token);
  const T = {};
  for (const e of ['admin@hbg.com', 'ceo@hbg.com', 'pm@hbg.com', 'pmo@hbg.com', 'site@hbg.com', 'technical@hbg.com']) T[e] = await loginAs(e);
  adminToken = T['admin@hbg.com'];
  const H = (t) => ({ 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) });
  const call = (t, m, p, b) => fetch(BASE + p, { method: m, headers: H(t), body: b ? JSON.stringify(b) : undefined }).then(r => r.status);

  // unauthenticated
  ok((await call(null, 'GET', `/api/projects/${projectId}/construction-schedule`)) === 401, 'no token → 401');

  // admin bypass
  ok((await call(T['admin@hbg.com'], 'GET', '/api/master-data/vendors')) === 200, 'admin bypasses matrix');

  // CEO has portfolio read and approval scope, but no ordinary schedule entry.
  ok((await call(T['ceo@hbg.com'], 'GET', `/api/projects/${projectId}/construction-schedule?limit=1`)) === 200,
    'CEO reads project schedule');
  ok((await call(T['ceo@hbg.com'], 'PATCH', `/api/projects/${projectId}/construction-schedule/${targetId}`, { progress_pct: 0.1 })) === 403,
    'CEO cannot edit schedule progress');

  // PM writes own project (member via backfill)
  const sched = await fetch(BASE + `/api/projects/${projectId}/construction-schedule?limit=1`, { headers: H(T['pm@hbg.com']) }).then(async r => ({ s: r.status, j: await r.json() }));
  ok(sched.s === 200, `PM reads own project schedule (got ${sched.s})`);
  const item = sched.j?.[0];
  itemId = item?.id || null;
  originalProgress = item?.progress_pct ?? 0;
  const pw = await call(T['pm@hbg.com'], 'PATCH', `/api/projects/${projectId}/construction-schedule/${item.id}`, { progress_pct: item.progress_pct ?? 0 });
  ok(pw === 200, `PM writes own schedule (got ${pw})`);

  // PMO cannot write schedule (matrix write=false) but can read + write directives
  const pmoW = await call(T['pmo@hbg.com'], 'PATCH', `/api/projects/${projectId}/construction-schedule/${item.id}`, { progress_pct: 0.1 });
  ok(pmoW === 403, `PMO denied schedule write (got ${pmoW})`);
  const pmoR = await call(T['pmo@hbg.com'], 'GET', `/api/projects/${projectId}/construction-schedule?limit=1`);
  ok(pmoR === 200, 'PMO reads schedule');
  const pmoD = await fetch(BASE + '/api/directives', { method: 'POST', headers: H(T['pmo@hbg.com']), body: JSON.stringify({ project_id: projectId, body: 'matrix test directive' }) }).then(async r => ({ s: r.status, j: await r.json() }));
  ok(pmoD.s === 200, `PMO writes directive (got ${pmoD.s})`);

  // SITE cannot read master-data, cannot write payment-adjacent, can write schedule (member)
  ok((await call(T['site@hbg.com'], 'GET', '/api/master-data/vendors')) === 403, 'SITE denied master-data read');
  ok((await call(T['site@hbg.com'], 'PATCH', `/api/projects/${projectId}/construction-schedule/${item.id}`, { progress_pct: 0.2 })) === 200, 'SITE writes assigned schedule');
  // SITE cannot approve payments
  const pr = await fetch(BASE + `/api/projects/${projectId}/payment-requests?limit=1`, { headers: H(T['admin@hbg.com']) }).then(r => r.json());
  if (pr?.[0]) {
    const denied = await call(T['site@hbg.com'], 'PUT', `/api/payment-requests/${pr[0].id}`, { status: 'APPROVED' });
    ok(denied === 403, 'SITE denied payment approve');
  } else ok(true, 'no PR to test approve guard (skipped)');

  // cleanup directive
  if (pmoD.j?.id) {
    await s.db.query("DELETE FROM notifications WHERE resource_type='directive' AND resource_id=$1", [pmoD.j.id]);
    await s.db.query('DELETE FROM directives WHERE id=$1', [pmoD.j.id]);
  }
} finally {
  if (itemId) {
    await fetch(`${BASE}/api/projects/${projectId}/construction-schedule/${itemId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}) },
      body: JSON.stringify({ progress_pct: originalProgress }),
    }).catch(() => {});
  }
  await s.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
