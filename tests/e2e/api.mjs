import '../tools/require-test-target.mjs';
// E2E test toàn bộ flow PMO MVP
// Chạy: BASE_URL=http://localhost:3000 node tests/e2e/api.mjs (cần backend running)
import { apiBase, psqlQuery } from '../tools/env.mjs';
import { cleanupOnExit } from './lib-cleanup.mjs';


// Dọn dữ liệu thật nếu bài kiểm dừng giữa chừng — xem `lib-cleanup.mjs`.
cleanupOnExit(['E2E test directive'], { label: 'api' });
const BASE = apiBase();
const results = [];
const log = (n, ok, detail = '') => results.push({ n, ok, detail });

async function api(token, path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data };
}

// 1. Login — tài khoản bootstrap do `npm run setup` tạo, không phải persona demo.
const adminEmail = process.env.ADMIN_EMAIL || 'admin@hbg.com';
const adminPassword = process.env.ADMIN_PASSWORD || process.env.ADMIN_INITIAL_PASSWORD || 'admin123';
const login = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email: adminEmail, password: adminPassword }) });
log('login', login.status === 200 && login.data?.token, `status=${login.status}`);
const T = login.data?.token;
if (!T) { console.log('NO TOKEN'); process.exit(1); }

// Dự án throwaway: bài này không đụng dự án thật và không giả định id=1.
const pj = await api(T, '/api/projects', { method: 'POST', body: JSON.stringify({ code: `E2E-API-${Date.now()}`, name_vi: 'Dự án kiểm thử API' }) });
const PID = pj.data?.id;
log('setup throwaway project', !!PID, `status=${pj.status} id=${PID}`);
if (!PID) process.exit(1);

// 2. List projects (active only)
const projs = await api(T, '/api/projects');
log('list projects (active only)', projs.status === 200 && projs.data.length >= 1, `${projs.data?.length} projects`);
const activeProj = projs.data?.find(p => p.id === PID);

// 3. List include_closed
const allProjs = await api(T, '/api/projects?include_closed=1');
log('list projects (include_closed=1)', allProjs.data?.length >= projs.data?.length, `total=${allProjs.data?.length}`);

// 4. Revoke close (idempotent trên dự án throwaway)
const rRevoke = await api(T, `/api/projects/${PID}/revoke-close`, { method: 'POST' });
log('revoke-close (re-activate p1)', rRevoke.status === 200 || rRevoke.status === 409, `status=${rRevoke.status}`);

// 5. Close the throwaway project
const rClose = await api(T, `/api/projects/${PID}/close`, { method: 'POST', body: JSON.stringify({ reason: 'E2E test' }) });
log('close project', rClose.status === 200 || rClose.status === 409, `status=${rClose.status} data.status=${rClose.data?.status}`);

// 6. List filter (active should not include the closed project)
const afterClose = await api(T, '/api/projects');
log('after close: project hidden', !afterClose.data?.some(p => p.id === PID), `visible=${afterClose.data?.map(p => p.id).join(',')}`);

// 7. Create issue
const issue = await api(T, `/api/projects/${PID}/issues`, { method: 'POST', body: JSON.stringify({ project_id: PID, title: 'E2E test issue', severity: 'HIGH' }) });
log('create issue', issue.status === 200 || issue.status === 201, `id=${issue.data?.id}`);
const issueId = issue.data?.id;

// 8. List issues
const issues = await api(T, `/api/issues?project_id=${PID}`);
log('list issues', issues.status === 200, `count=${issues.data?.length}`);

// 9. Audit log (filter by project)
const audit = await api(T, `/api/audit?project_id=${PID}&limit=10`);
log('audit log filter project_id', audit.status === 200, `count=${audit.data?.length}`);

// 10. Audit log export CSV
const csv = await fetch(`${BASE}/api/audit/export?format=csv&limit=5`, { headers: { Authorization: `Bearer ${T}` } });
log('audit export CSV', csv.status === 200, `len=${(await csv.text()).length}b`);

// 11. Audit log export JSON
const json = await fetch(`${BASE}/api/audit/export?format=json&limit=5`, { headers: { Authorization: `Bearer ${T}` } });
const jd = await json.json();
log('audit export JSON', json.status === 200 && jd.count >= 1, `count=${jd.count}`);

// 12. KPI target list
const kpis = await api(T, `/api/projects/${PID}/kpi-targets`);
log('KPI list active', kpis.status === 200, `count=${kpis.data?.length}`);

// 13. KPI include history
const kpiHist = await api(T, `/api/projects/${PID}/kpi-targets?include_history=1`);
log('KPI list all versions', kpiHist.status === 200, `count=${kpiHist.data?.length}`);

// 14. KPI history by code (if any)
if (kpiHist.data?.[0]) {
  const code = kpiHist.data[0].kpi_code;
  const h = await api(T, `/api/projects/${PID}/kpi-targets/${code}/history?include_history=1`);
  log(`KPI ${code} history`, h.status === 200, `versions=${h.data?.length}`);
} else {
  log('KPI history', true, 'skipped (no KPI)');
}

// 15. KPI create
const kpiNew = await api(T, `/api/projects/${PID}/kpi-targets`, { method: 'POST', body: JSON.stringify({ kpi_code: 'TEST_E2E', name_vi: 'Test E2E', target_value: 95, unit: '%' }) });
log('KPI create', kpiNew.status === 200, `id=${kpiNew.data?.id} v=${kpiNew.data?.version}`);

// KPI update = create v2
const kpiUpd = await api(T, `/api/kpi-targets/${kpiNew.data?.id}`, { method: 'PUT', body: JSON.stringify({ target_value: 99 }) });
log('KPI update v2', kpiUpd.status === 200 && kpiUpd.data?.version > (kpiNew.data?.version || 0), `v=${kpiUpd.data?.version} (was v${kpiNew.data?.version})`);

// 17. Schedule baseline create (idempotent — nếu đã có, version tăng)
const baseline = await api(T, `/api/projects/${PID}/schedule-baselines`, { method: 'POST', body: JSON.stringify({ notes: 'E2E test baseline' }) });
log('schedule baseline create', baseline.status === 200 && baseline.data?.version >= 1, `v=${baseline.data?.version}`);

// 18. Schedule baseline list
const baselines = await api(T, `/api/projects/${PID}/schedule-baselines`);
log('schedule baseline list', baselines.status === 200, `count=${baselines.data?.length}`);

// 19. Submittals v2 list (project-scoped)
const sds = await api(T, `/api/projects/${PID}/submittals?limit=50`);
log('submittals v2 list', sds.status === 200 && Array.isArray(sds.data), `count=${sds.data?.length}`);

// 20. Submittal v2 create + PATCH (DRAFT only) + thêm bản sửa
const newSub = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'SHOP_DRAWING', code: `API-SUB-${Date.now()}`, title_vi: 'Hồ sơ E2E' }),
});
log('submittal v2 create', newSub.status === 201 && !!newSub.data?.id, `id=${newSub.data?.id}`);
let createdSubId = newSub.data?.id || null;
if (createdSubId) {
  const patch = await api(T, `/api/submittals/${createdSubId}`, { method: 'PATCH', body: JSON.stringify({ title_vi: 'Hồ sơ E2E đã sửa' }) });
  log('submittal v2 PATCH (DRAFT)', patch.status === 200 && patch.data?.title_vi === 'Hồ sơ E2E đã sửa', `status=${patch.status}`);
  const rev = await api(T, `/api/submittals/${createdSubId}/revisions`, { method: 'POST', body: JSON.stringify({}) });
  log('submittal v2 revision', rev.status === 201, `rev=${rev.data?.revision_no}`);
  const detail = await api(T, `/api/submittals/${createdSubId}`);
  log('submittal v2 detail', detail.status === 200 && Array.isArray(detail.data?.revisions), `revisions=${detail.data?.revisions?.length}`);
} else {
  log('submittal v2 PATCH', false, 'no submittal id');
}

// 22. Material requests v2 list
const subs = await api(T, `/api/projects/${PID}/procurement/material-requests?limit=50`);
log('material-requests v2 list', subs.status === 200 && Array.isArray(subs.data), `count=${subs.data?.length}`);

// 23. Notification prefs
const prefs = await api(T, '/api/me/notification-prefs');
log('notification prefs GET', prefs.status === 200, `channels=${JSON.stringify(prefs.data?.channels)}`);
const prefsBefore = prefs.data;

// 24. Notification prefs PUT
const prefsPut = await api(T, '/api/me/notification-prefs', { method: 'PUT', body: JSON.stringify({ notify_email: false, notify_zalo: false }) });
log('notification prefs PUT', prefsPut.status === 200, `email=${prefsPut.data?.channels?.email} zalo=${prefsPut.data?.channels?.zalo}`);

// 25. Directive create
const dir = await api(T, '/api/directives', { method: 'POST', body: JSON.stringify({ project_id: PID, body: 'E2E test directive' }) });
log('directive create', dir.status === 200, `id=${dir.data?.id}`);

// 26. Notification list (should include directive)
const notifs = await api(T, '/api/notifications?limit=5');
log('notifications list', notifs.status === 200, `count=${notifs.data?.length}`);

// 26b. X-Total-Count = tổng thật: màn thông báo dựa vào header này để phân trang,
// thiếu nó thì trang đầu (50 dòng) trông như toàn bộ danh sách.
const notifRaw = await fetch(`${BASE}/api/notifications?limit=1`, { headers: { Authorization: `Bearer ${T}` } });
const notifHeader = notifRaw.headers.get('X-Total-Count');
await notifRaw.json();
const notifDbTotal = psqlQuery(`SELECT count(*) FROM notifications WHERE user_id = ${login.data.user.id}`);
log('notifications X-Total-Count', notifHeader === notifDbTotal, `header=${notifHeader} db=${notifDbTotal}`);

// 27. Contracts list
const contracts = await api(T, `/api/projects/${PID}/contracts`);
log('contracts list', contracts.status === 200, `count=${contracts.data?.length}`);

// 28. Daily reports list
const drs = await api(T, `/api/projects/${PID}/daily-reports`);
log('daily-reports list', drs.status === 200, `count=${drs.data?.length}`);

// 29. Manpower list
const mp = await api(T, `/api/projects/${PID}/manpower`);
log('manpower list', mp.status === 200, `count=${mp.data?.length}`);

// 30. /api/health (final)
const health = await api(null, '/api/health');
log('final health', health.status === 200, 'OK');

// 31. Cleanup: this suite runs against the live dev DB — restore everything
// it mutated (project 1 close, created issue/directive/KPI, shop patch, prefs).
const rRevokeEnd = await api(T, `/api/projects/${PID}/revoke-close`, { method: 'POST' });
log('cleanup: revoke-close project', rRevokeEnd.status === 200, `status=${rRevokeEnd.status}`);
if (issueId) {
  try {
    psqlQuery(`UPDATE directives SET issue_id = NULL WHERE issue_id = ${issueId}; DELETE FROM issues WHERE id = ${issueId};`);
    log('cleanup: delete E2E issue', true, `id=${issueId}`);
  } catch { log('cleanup: delete E2E issue', false, 'psql failed'); }
}
if (dir.data?.id) {
  try {
    psqlQuery(`DELETE FROM directives WHERE id = ${dir.data.id};`);
    log('cleanup: delete E2E directive', true, `id=${dir.data.id}`);
  } catch { log('cleanup: delete E2E directive', false, 'psql failed'); }
}
if (kpiNew.data?.id) {
  try {
    psqlQuery(`DELETE FROM kpi_targets WHERE kpi_code = 'TEST_E2E';`);
    log('cleanup: delete E2E KPI', true, 'kpi_code=TEST_E2E');
  } catch { log('cleanup: delete E2E KPI', false, 'psql failed'); }
}
if (createdSubId) {
  try {
    psqlQuery(`DELETE FROM submittal_reviews WHERE revision_id IN (SELECT id FROM submittal_revisions WHERE submittal_id = ${createdSubId});`);
    psqlQuery(`DELETE FROM submittal_revisions WHERE submittal_id = ${createdSubId};`);
    psqlQuery(`DELETE FROM submittals WHERE id = ${createdSubId};`);
    log('cleanup: delete E2E submittal', true, `id=${createdSubId}`);
  } catch { log('cleanup: delete E2E submittal', false, 'psql failed'); }
}
if (prefsBefore?.channels) {
  const rPrefs = await api(T, '/api/me/notification-prefs', { method: 'PUT', body: JSON.stringify({
    notify_email: prefsBefore.channels.email, notify_zalo: prefsBefore.channels.zalo, zalo_user_id: prefsBefore.zalo_user_id,
  }) });
  log('cleanup: restore notification prefs', rPrefs.status === 200, `status=${rPrefs.status}`);
}
try {
  psqlQuery(`DELETE FROM notifications WHERE project_id = ${PID};`);
  psqlQuery(`DELETE FROM notifications WHERE resource_type = 'directive' AND resource_id IN (SELECT id FROM directives WHERE project_id = ${PID});`);
  psqlQuery(`DELETE FROM directives WHERE project_id = ${PID};`);
  psqlQuery(`DELETE FROM issues WHERE project_id = ${PID};`);
  psqlQuery(`DELETE FROM kpi_targets WHERE project_id = ${PID};`);
  psqlQuery(`DELETE FROM schedule_baselines WHERE project_id = ${PID};`);
  psqlQuery(`DELETE FROM project_members WHERE project_id = ${PID};`);
  psqlQuery(`DELETE FROM zones WHERE project_id = ${PID};`);
  psqlQuery(`DELETE FROM audit_log WHERE resource_type = 'projects' AND resource_id = ${PID};`);
  psqlQuery(`DELETE FROM projects WHERE id = ${PID};`);
  log('cleanup: throwaway project removed', true, `id=${PID}`);
} catch (e) { log('cleanup: throwaway project', false, e.message.slice(0, 120)); }

// Summary
const pass = results.filter(r => r.ok).length;
const fail = results.filter(r => !r.ok);
console.log(`\n=== E2E Results: ${pass}/${results.length} PASS ===\n`);
results.forEach(r => {
  console.log(`  ${r.ok ? '✅' : '❌'} ${r.n}: ${r.detail}`);
});
if (fail.length) {
  console.log(`\n=== FAILED: ${fail.length} ===`);
  fail.forEach(r => console.log(`  ❌ ${r.n}: ${r.detail}`));
  process.exit(1);
}
