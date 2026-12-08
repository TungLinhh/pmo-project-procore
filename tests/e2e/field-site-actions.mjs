import '../tools/require-test-target.mjs';
// Field site actions as site@hbg.com: khối lượng hiện trường (tạo DRAFT → submit,
// PM verify), today's report + manpower + photo upload + material request.
// B16: PATCH construction-schedule và POST /api/materials đã nghỉ hưu (410);
// đường v2 là progress-entries + procurement/material-requests.
// Real PG + server. Run under with-test-db; owns a fresh fixture database and server.
import { scratch } from './support/scratch.mjs';
import { freePort } from './lib.mjs';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const s = await scratch({ port: await freePort(), prefix: 'field_site', fixture: true });
const BASE = s.base;


try {
  await s.start();
  const projectId = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0].id;
  await s.db.query(`INSERT INTO project_members(project_id,user_id)
    SELECT $1,id FROM users WHERE email IN ('site@hbg.com','pm@hbg.com') ON CONFLICT DO NOTHING`, [projectId]);
  const login = async (email) => {
    const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }) });
    return (await r.json()).token;
  };
  const siteToken = await login('site@hbg.com');
  ok(!!siteToken, 'site login');
  const pmToken = await login('pm@hbg.com');
  const adminToken = await login('admin@hbg.com');
  const H = (token) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });
  const get = (token, p) => fetch(BASE + p, { headers: H(token) }).then(async r => ({ s: r.status, j: await r.json() }));
  const post = (token, p, b) => fetch(BASE + p, { method: 'POST', headers: H(token), body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
  const patch = (token, p, b) => fetch(BASE + p, { method: 'PATCH', headers: H(token), body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
  const today = new Date().toISOString().slice(0, 10);

  // 1. Khối lượng hiện trường: site tạo DRAFT → submit; PM verify → VERIFIED.
  const boq = await post(adminToken, `/api/projects/${projectId}/construction/boq-items`, { code: `SITE-BOQ-${Date.now()}`, unit: 'm3', contract_qty: 10, unit_rate: 100 });
  ok(boq.s === 201, `BOQ item for site entry (got ${boq.s})`);
  const act = await post(adminToken, `/api/projects/${projectId}/construction/activities`, { code: `SITE-ACT-${Date.now()}`, boq_item_id: boq.j.id, duration_days: 5 });
  ok(act.s === 201, `activity for site entry (got ${act.s})`);

  const entry = await post(siteToken, `/api/projects/${projectId}/construction/progress-entries`, {
    boq_item_id: boq.j.id, activity_id: act.j.id, entry_date: today, qty: 5, note: 'test site update',
  });
  ok(entry.s === 201 && entry.j.status === 'DRAFT', `site creates DRAFT entry (got ${entry.s}/${entry.j.status})`);
  ok(Number(entry.j.project_id) === Number(projectId) && Number(entry.j.qty) === 5, `entry lands in the right project with qty (got project=${entry.j.project_id}/qty=${entry.j.qty})`);

  // Ghi sai bị từ chối: qty ≤ 0 và ngày sai định dạng.
  const badQty = await post(siteToken, `/api/projects/${projectId}/construction/progress-entries`, { boq_item_id: boq.j.id, entry_date: today, qty: 0 });
  ok(badQty.s === 422, `qty 0 rejected (got ${badQty.s})`);
  const badDate = await post(siteToken, `/api/projects/${projectId}/construction/progress-entries`, { boq_item_id: boq.j.id, entry_date: '07/12/2026', qty: 1 });
  ok(badDate.s === 422, `non-ISO entry_date rejected (got ${badDate.s})`);

  const submitted = await post(siteToken, `/api/progress-entries/${entry.j.id}/submit`, {});
  ok(submitted.s === 200 && submitted.j.status === 'SUBMITTED', `site submits (got ${submitted.s}/${submitted.j.status})`);
  const locked = await patch(siteToken, `/api/progress-entries/${entry.j.id}`, { qty: 6 });
  ok(locked.s === 409 && locked.j.code === 'ENTRY_LOCKED', `PATCH submitted entry rejected (got ${locked.s}/${locked.j.code})`);
  const siteVerify = await post(siteToken, `/api/progress-entries/${entry.j.id}/verify`, {});
  ok(siteVerify.s === 403, `site cannot verify (got ${siteVerify.s})`);
  const pmVerify = await post(pmToken, `/api/progress-entries/${entry.j.id}/verify`, {});
  ok(pmVerify.s === 200 && pmVerify.j.status === 'VERIFIED', `PM verifies (got ${pmVerify.s}/${pmVerify.j.status})`);

  const summary = await get(siteToken, `/api/projects/${projectId}/construction/progress-summary`);
  ok(summary.s === 200 && Number(summary.j.project_id) === Number(projectId), `progress summary is project-scoped (got ${summary.j.project_id})`);
  ok(summary.j.progress_pct === 50 && summary.j.totals?.verified_qty === 5, `verified qty reflects in progress (pct=${summary.j.progress_pct} verified=${summary.j.totals?.verified_qty})`);
  const verifiedList = await get(siteToken, `/api/projects/${projectId}/construction/progress-entries?status=VERIFIED`);
  ok(Array.isArray(verifiedList.j) && verifiedList.j.some(e => e.id === entry.j.id), 'VERIFIED entry is listed for the project');

  // B16: bỏ `status === 'IN_PROGRESS'` của schedule item — v2 không suy trạng
  // thái hạng mục từ một lần nhập khối lượng; trạng thái là dữ liệu của activity
  // (PATCH /api/activities/:id) và tiến độ chỉ đến từ dòng VERIFIED.

  // 2. ensure-today report + manpower
  const reps = await get(siteToken, `/api/projects/${projectId}/daily-reports`);
  let rep = (Array.isArray(reps.j) ? reps.j : []).find(r => (r.report_date || '').slice(0, 10) === today);
  if (!rep) rep = (await post(siteToken, `/api/projects/${projectId}/daily-reports`, { report_date: today })).j;
  ok(!!rep?.id, `today report (id=${rep?.id})`);
  const mp = await post(siteToken, `/api/daily-reports/${rep.id}/manpower`, { role_name_vi: 'SITE-TEST-TEAM', headcount: 7 });
  ok(mp.s === 201 && mp.j.headcount === 7, 'manpower added by site');

  // 3. photo upload
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData();
  fd.append('photos', new Blob([png], { type: 'image/png' }), 'site-test.png');
  const up = await fetch(BASE + `/api/daily-reports/${rep.id}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${siteToken}` }, body: fd }).then(async r => ({ s: r.status, j: await r.json() }));
  ok(up.s === 200, `photo uploaded by site (got ${up.s} ${up.j.error || 'ok'})`);

  // 4. material request (v2: MR kèm ít nhất một dòng)
  const code = `SITE-MAT-${Date.now()}`;
  const mat = await post(siteToken, `/api/projects/${projectId}/procurement/material-requests`, {
    code, note: 'Site test material', lines: [{ material_code: code, name_vi: 'Site test material', unit: 'm3', qty: 5, note: 'SL dùng: 5' }],
  });
  ok(mat.s === 201 && mat.j.code === code && mat.j.lines?.length === 1, `material request recorded by site (got ${mat.s}/${mat.j.code}/lines ${mat.j.lines?.length})`);
  ok(Number(mat.j.project_id) === Number(projectId), `material request lands in the right project (got ${mat.j.project_id})`);

} finally {
  await s.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
