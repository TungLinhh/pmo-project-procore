import '../tools/require-test-target.mjs';
// Field site actions as site@hbg.com: schedule progress PATCH, today's report +
// manpower + photo upload + material usage. Real PG + server.
// Run under with-test-db; owns a fresh fixture database and server.
import { scratch } from './support/scratch.mjs';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const s = await scratch({ port: 3107, prefix: 'field_site', fixture: true });
const BASE = s.base;


try {
  await s.start();
  const projectId = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0].id;
  await s.db.query(`INSERT INTO project_members(project_id,user_id)
    SELECT $1,id FROM users WHERE email='site@hbg.com' ON CONFLICT DO NOTHING`, [projectId]);
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'site@hbg.com', password: 'admin123' }) });
  const { token } = await login.json();
  ok(!!token, 'site login');
  const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const get = (p) => fetch(BASE + p, { headers: H }).then(async r => ({ s: r.status, j: await r.json() }));
  const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: H, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
  const today = new Date().toISOString().slice(0, 10);

  // 1. schedule progress PATCH (site updates %) — pick an item without actual_end_date
  // so the derived-status assertion is unambiguous
  const sched = await get(`/api/projects/${projectId}/construction-schedule?limit=2000`);
  const item = (sched.j || []).find(i => !i.actual_end_date);
  ok(!!item, `schedule item without actual_end found (id=${item?.id})`);
  if (!item) throw new Error('Synthetic schedule fixture is missing');
  const patched = await fetch(BASE + `/api/projects/${projectId}/construction-schedule/${item.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ progress_pct: 0.5, note: 'test site update' }) }).then(async r => ({ s: r.status, j: await r.json() }));
  ok(patched.s === 200 && Number(patched.j.progress_pct) === 0.5 && patched.j.status === 'IN_PROGRESS', `PATCH progress → IN_PROGRESS (got ${patched.s}/${patched.j.progress_pct}/${patched.j.status})`);
  const bad = await fetch(BASE + `/api/projects/${projectId}/construction-schedule/${item.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({}) }).then(r => r.status);
  ok(bad === 400, 'PATCH without progress_pct → 400');

  // 2. ensure-today report + manpower
  const reps = await get(`/api/projects/${projectId}/daily-reports`);
  let rep = (Array.isArray(reps.j) ? reps.j : []).find(r => (r.report_date || '').slice(0, 10) === today);
  if (!rep) rep = (await post(`/api/projects/${projectId}/daily-reports`, { report_date: today })).j;
  ok(!!rep?.id, `today report (id=${rep?.id})`);
  const mp = await post(`/api/daily-reports/${rep.id}/manpower`, { role_name_vi: 'SITE-TEST-TEAM', headcount: 7 });
  ok(mp.s === 201 && mp.j.headcount === 7, 'manpower added by site');

  // 3. photo upload
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData();
  fd.append('photos', new Blob([png], { type: 'image/png' }), 'site-test.png');
  const up = await fetch(BASE + `/api/daily-reports/${rep.id}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd }).then(async r => ({ s: r.status, j: await r.json() }));
  ok(up.s === 200, `photo uploaded by site (got ${up.s} ${up.j.error || 'ok'})`);

  // 4. material usage
  const code = `SITE-MAT-${Date.now()}`;
  const mat = await post('/api/materials', { project_id: projectId, code, name_vi: 'Site test material', notes: 'SL dùng: 5' });
  ok(mat.s === 201 && mat.j.material_code === code, 'material usage recorded by site');

} finally {
  await s.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
