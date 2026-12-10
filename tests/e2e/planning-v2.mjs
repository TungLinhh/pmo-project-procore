import '../tools/require-test-target.mjs';
// Planning tren lich v2 (activities): du an CHI co activities (0 dong
// construction_schedule_items) van mo phong + ap dung CTL-01/CTL-02 duoc,
// ghi len dung activities, baseline snapshot mang item_source='v2' va
// rollback khoi phuc dung activities. Env-driven, tu don rac.
import { psqlQuery, apiBase } from '../tools/env.mjs';
import { cleanupProjectsOnExit } from './lib-cleanup.mjs';

const BASE = apiBase();
let pass = 0, fail = 0;
const ok = (name, detail) => { if (typeof name === 'boolean' && !name) return ng(detail, 'condition was false'); pass++; console.log(`  PASS — ${name}: ${detail}`); };
const ng = (name, detail) => { fail++; console.log(`  FAIL — ${name}: ${detail}`); };

cleanupProjectsOnExit(['PV2-%'], { label: 'planning-v2' });
async function api(token, path, opts = {}) {
  if (/\/(apply|rollback)$/.test(path) && !opts.body) opts = { ...opts, body: JSON.stringify({ reason: 'Reviewed v2 planning fixture' }) };
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { ...opts, headers });
  const t = await r.text();
  let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const exec = (sql) => psqlQuery(sql);

const login = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
const T = login.data?.token;
if (!T) { console.log('NO TOKEN'); process.exit(1); }
ok('login', 'admin@hbg.com');

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const code = `PV2-${Date.now()}`;
const proj = await api(T, '/api/projects', { method: 'POST', body: JSON.stringify({ code, name_vi: 'Planning v2', end_date: day(91) }) });
const PID = proj.data?.id;
if (!PID) { ng('create project', JSON.stringify(proj.data).slice(0, 160)); process.exit(1); }
ok('create project', `id=${PID}`);

const admin = JSON.parse(exec("SELECT row_to_json(u) FROM users u WHERE email='admin@hbg.com'"));
const zone = await api(T, `/api/projects/${PID}/zones`, { method: 'POST', body: JSON.stringify({ code: 'Z1', name_en: 'Zone 1' }) });
const ZID = zone.data?.id || Number(exec(`SELECT id FROM zones WHERE project_id = ${PID} AND code='Z1'`));

// Chi seed v2: boq + 3 activities (1 DONE, 2 mo). Khong dong toi
// construction_schedule_items.
exec(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, contract_qty, unit_rate, created_by)
      VALUES (${admin.tenant_id}, ${PID}, 'B1', 'BOQ v2', 100, 1000, ${admin.id})`);
exec(`INSERT INTO activities (tenant_id, project_id, zone_id, code, name_vi, planned_start, planned_end, duration_days, status, created_by) VALUES
      (${admin.tenant_id}, ${PID}, ${ZID}, 'A1', 'Viec A', '${day(-30)}', '${day(60)}', 90, 'IN_PROGRESS', ${admin.id}),
      (${admin.tenant_id}, ${PID}, ${ZID}, 'A2', 'Viec B', '${day(-30)}', '${day(14)}', 44, 'DONE', ${admin.id}),
      (${admin.tenant_id}, ${PID}, ${ZID}, 'A3', 'Viec C', '${day(-30)}', '${day(50)}', 80, 'PLANNED', ${admin.id})`);
const csiCount = () => Number(exec(`SELECT COUNT(*) FROM construction_schedule_items WHERE project_id = ${PID}`));
const actEnd = (actCode) => exec(`SELECT planned_end::text FROM activities WHERE project_id = ${PID} AND code = '${actCode}'`);
const actDur = (actCode) => Number(exec(`SELECT duration_days FROM activities WHERE project_id = ${PID} AND code = '${actCode}'`));
ok(csiCount() === 0, `du an chi co lich v2 (csi=${csiCount()})`);

try {
  // CTL-01 tren activities: completion tu planned_end lon nhat cua item mo.
  const sim1 = await api(T, `/api/projects/${PID}/pillar-scenarios/simulate`, {
    method: 'POST', body: JSON.stringify({ type: 'CTL-01', params: { extend_days: 14 } }),
  });
  const schedSrc = sim1.data?.result?.baseline?.sources?.schedule;
  (sim1.status === 201 && sim1.data?.result?.before?.completion === day(60) && schedSrc === 'v2' ? ok : ng)(
    'CTL-01 simulate tren activities', `status=${sim1.status} completion=${sim1.data?.result?.before?.completion} schedule=${schedSrc}`);

  const ap1 = await api(T, `/api/pillar-scenarios/${sim1.data?.id}/apply`, { method: 'POST' });
  (ap1.status === 200 && actEnd('A1') === day(74) && csiCount() === 0 ? ok : ng)(
    'CTL-01 apply ghi len activities', `status=${ap1.status} A1.end=${actEnd('A1')} (expect ${day(74)}) csi=${csiCount()} body=${JSON.stringify(ap1.data).slice(0, 300)}`);
  (actDur('A1') === 104 ? ok : ng)('duration A1 tang dung shift (start da qua)', `duration=${actDur('A1')}`);

  // Baseline snapshot cua du an v2 mang item_source='v2'.
  const srcRows = exec(`SELECT string_agg(DISTINCT i.item_source, ',') FROM schedule_baseline_items i
                        JOIN schedule_baselines b ON b.id = i.baseline_id WHERE b.project_id = ${PID}`);
  (srcRows === 'v2' ? ok : ng)('baseline snapshot item_source=v2', `sources=${srcRows}`);

  // Rollback khoi phuc activities ve dung diem truoc apply.
  const rb = await api(T, `/api/pillar-scenarios/${sim1.data?.id}/rollback`, { method: 'POST' });
  (rb.status === 200 && actEnd('A1') === day(60) && csiCount() === 0 ? ok : ng)(
    'rollback khoi phuc activities', `status=${rb.status} restored=${rb.data?.restored} A1.end=${actEnd('A1')}`);

  // CTL-02 (CPM khong link tren v2) van nen duoc lich va ghi len activities.
  const sim2 = await api(T, `/api/projects/${PID}/pillar-scenarios/simulate`, {
    method: 'POST', body: JSON.stringify({ type: 'CTL-02', params: { cut_days: 7 } }),
  });
  const ap2 = sim2.data?.id ? await api(T, `/api/pillar-scenarios/${sim2.data.id}/apply`, { method: 'POST' }) : { status: 0, data: {} };
  (sim2.status === 201 && ap2.status === 200 && actDur('A1') < 90 && csiCount() === 0 ? ok : ng)(
    'CTL-02 simulate+apply tren activities', `sim=${sim2.status} apply=${ap2.status} A1.end=${actEnd('A1')} A1.duration=${actDur('A1')} (CPM neo tu hom nay nen end co the lui so voi planned_end goc, duration phai giam)`);
} finally {
  exec(`DELETE FROM notifications WHERE project_id = ${PID}`);
  exec(`DELETE FROM pillar_scenarios WHERE project_id = ${PID}`);
  exec(`DELETE FROM schedule_baseline_items WHERE baseline_id IN (SELECT id FROM schedule_baselines WHERE project_id = ${PID})`);
  exec(`DELETE FROM schedule_baselines WHERE project_id = ${PID}`);
  exec(`DELETE FROM activities WHERE project_id = ${PID}`);
  exec(`DELETE FROM boq_items WHERE project_id = ${PID}`);
  exec(`DELETE FROM construction_schedule_items WHERE project_id = ${PID}`);
  exec(`DELETE FROM zones WHERE project_id = ${PID}`);
  exec(`DELETE FROM projects WHERE id = ${PID}`);
  ok('cleanup', `project ${PID} removed`);
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nALL PASS');
process.exit(fail ? 1 : 0);
