import '../tools/require-test-target.mjs';
// Biên tham số ở các route kế hoạch/điều khiển (BUG_REPORT_ROUND3_VI mục 7.5):
// id/tham số/ngày rác phải là 4xx có `code`, không bao giờ 500, và không được
// tạo dòng nào. `?limit=-1` là lớp lỗi `readPage` đã sửa nên chỉ cần không 500.
//
//   node scripts/with-test-db.mjs --task T69 -- node tests/e2e/planner-boundary-4xx.mjs
import { auth, ok, summary, psql, BASE } from './lib.mjs';

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  signal: AbortSignal.timeout(15_000),
});
const token = (await login.json())?.token;
if (!token) { console.log('FAIL — không đăng nhập được admin'); process.exit(1); }
const H = auth(token);

const n = (sql) => Number(psql(sql));
// Dự án do fixture tạo là dự án có hạng mục (có thể không phải id nhỏ nhất: bài
// khác trong cùng DB scratch có thể đã tạo dự án trước).
const projectId = n('SELECT project_id FROM work_items ORDER BY id LIMIT 1');
const workItemId = n(`SELECT id FROM work_items WHERE project_id = ${projectId} ORDER BY id LIMIT 1`);
if (!projectId || !workItemId) { console.log(`FAIL — fixture thiếu dự án/hạng mục (projectId=${projectId}, workItemId=${workItemId})`); process.exit(1); }

// Dòng KPI tạm để PUT vào; xoá trước khi kết thúc.
const kpiCode = `BOUND-${Date.now()}`;
const kpiId = n(`INSERT INTO kpi_targets
  (project_id, kpi_code, name_vi, target_value, unit, period_start, period_end, version, effective_from)
  VALUES (${projectId}, '${kpiCode}', 'Boundary', 10, '%', '2026-01-01', '2026-12-31', 1, '2026-01-01')
  RETURNING id`);

async function hit(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: H,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON is itself a finding */ }
  return { status: res.status, data };
}

// 400 do lớp validate ở biên tự đặt `code`; 404 "không tồn tại" cố ý không có mã.
function expect4xx(label, r, code = 'INVALID_PARAM') {
  ok(r.status >= 400 && r.status < 500, `${label}: 4xx (got ${r.status} ${JSON.stringify(r.data)})`);
  if (code) ok(r.data?.code === code, `${label}: code=${code} (got ${JSON.stringify(r.data?.code)})`);
  else ok(typeof r.data?.error === 'string', `${label}: body có error`);
}

const expectNot500 = (label, r) => ok(r.status < 500, `${label}: không 500 (got ${r.status})`);

function unchanged(label, table, before, where = '') {
  const after = n(`SELECT count(*) FROM ${table} ${where}`);
  ok(after === before, `${label}: ${table} không đổi (${before} → ${after})`);
}

console.log(`# planner boundary: project ${projectId}, work item ${workItemId}`);

// --- projects.js: :userId của DELETE member, owner_user_id, effective_date ---
const members = n(`SELECT count(*) FROM project_members WHERE project_id = ${projectId}`);
expect4xx('DELETE /projects/:id/members/:userId ← userId=abc',
  await hit('DELETE', `/api/projects/${projectId}/members/abc`));
expect4xx('DELETE /projects/abc/members/1 ← id=abc',
  await hit('DELETE', '/api/projects/abc/members/1'), null);
unchanged('member delete rác', 'project_members', members, `WHERE project_id = ${projectId}`);

const issues = n('SELECT count(*) FROM issues');
expect4xx('GET /projects/:id/issues ← owner_user_id=abc',
  await hit('GET', `/api/projects/${projectId}/issues?owner_user_id=abc`));
expectNot500('GET /projects/:id/issues ← limit=-1',
  await hit('GET', `/api/projects/${projectId}/issues?limit=-1`));
expectNot500('GET /projects/:id/issues ← offset=abc',
  await hit('GET', `/api/projects/${projectId}/issues?offset=abc`));
unchanged('issues đọc rác', 'issues', issues);

const baselines = n(`SELECT count(*) FROM schedule_baselines WHERE project_id = ${projectId}`);
expect4xx('POST /projects/:id/schedule-baselines ← effective_date=2026-02-31',
  await hit('POST', `/api/projects/${projectId}/schedule-baselines`, { effective_date: '2026-02-31' }));
expect4xx('POST /projects/:id/schedule-baselines ← effective_date=abc',
  await hit('POST', `/api/projects/${projectId}/schedule-baselines`, { effective_date: 'abc' }));
unchanged('baseline tạo rác', 'schedule_baselines', baselines, `WHERE project_id = ${projectId}`);
expect4xx('GET /projects/:id/schedule-baselines/:version ← version=abc',
  await hit('GET', `/api/projects/${projectId}/schedule-baselines/abc`));

// --- schedule-links.js: DELETE /schedule-links/:id ---
const links = n('SELECT count(*) FROM schedule_links');
expect4xx('DELETE /schedule-links/abc', await hit('DELETE', '/api/schedule-links/abc'));
unchanged('schedule link xoá rác', 'schedule_links', links);

// --- planner-resources.js: POST /:resourceId/approve ---
const resources = n('SELECT count(*) FROM planner_resource_inputs');
expect4xx('POST /projects/:id/planner-resources/abc/approve',
  await hit('POST', `/api/projects/${projectId}/planner-resources/abc/approve`));
unchanged('planner resource approve rác', 'planner_resource_inputs', resources);

// --- planner-drafts.js: lookup :draftId + phân trang danh sách ---
const drafts = n('SELECT count(*) FROM planner_drafts');
expect4xx('GET /projects/:id/planner-drafts/abc',
  await hit('GET', `/api/projects/${projectId}/planner-drafts/abc`));
expectNot500('GET /projects/:id/planner-drafts ← limit=-1',
  await hit('GET', `/api/projects/${projectId}/planner-drafts?limit=-1`));
expectNot500('GET /projects/:id/planner-drafts ← offset=abc',
  await hit('GET', `/api/projects/${projectId}/planner-drafts?offset=abc`));
unchanged('planner drafts đọc rác', 'planner_drafts', drafts);

// --- kpi-targets.js: :id và thân PUT ---
const kpis = n('SELECT count(*) FROM kpi_targets');
const kpiVersion = n(`SELECT version FROM kpi_targets WHERE id = ${kpiId}`);
expect4xx('PUT /kpi-targets/:id ← target_value=abc',
  await hit('PUT', `/api/kpi-targets/${kpiId}`, { target_value: 'abc' }));
expect4xx('PUT /kpi-targets/:id ← period_start=2026-02-31',
  await hit('PUT', `/api/kpi-targets/${kpiId}`, { period_start: '2026-02-31' }));
expect4xx('PUT /kpi-targets/:id ← unit 21 ký tự',
  await hit('PUT', `/api/kpi-targets/${kpiId}`, { unit: 'x'.repeat(21) }));
expect4xx('PUT /kpi-targets/abc', await hit('PUT', '/api/kpi-targets/abc', { target_value: 1 }));
unchanged('kpi put rác', 'kpi_targets', kpis);
ok(n(`SELECT version FROM kpi_targets WHERE id = ${kpiId}`) === kpiVersion,
  'kpi version không đổi sau các PUT rác');

// --- work-item-productivity.js: ngày không có thật / đảo khoảng ---
const productivity = n('SELECT count(*) FROM work_item_productivity');
const prodBase = { role_name_vi: 'Thợ kiểm thử', kind: 'labor', unit: 'm2' };
const badDay = await hit('POST', `/api/work-items/${workItemId}/productivity`,
  { ...prodBase, period_start: '2026-02-31', period_end: '2026-03-01' });
ok(badDay.status === 400, `POST productivity ← period_start=2026-02-31: 400 (got ${badDay.status} ${JSON.stringify(badDay.data)})`);
const reversed = await hit('POST', `/api/work-items/${workItemId}/productivity`,
  { ...prodBase, period_start: '2026-03-01', period_end: '2026-02-01' });
ok(reversed.status === 400, `POST productivity ← period_end < period_start: 400 (got ${reversed.status})`);
unchanged('productivity tạo rác', 'work_item_productivity', productivity);

// --- project-history.js: :snapshotId / :answerId không phải số ---
// Trước đây Number(param) đi thẳng vào SQL: 'abc' thành NaN rồi Postgres
// ném `invalid input syntax for type integer` => 500.
expect4xx('GET /projects/:id/snapshots/abc',
  await hit('GET', `/api/projects/${projectId}/snapshots/abc`));
expect4xx('GET /projects/:id/answer-evidence/abc',
  await hit('GET', `/api/projects/${projectId}/answer-evidence/abc`));

// --- dự án không tồn tại: 404, không 500 (404 cố ý không mang mã ứng dụng) ---
expect4xx('GET /projects/:id/issues ← project không tồn tại',
  await hit('GET', '/api/projects/2147483647/issues'), null);

psql(`DELETE FROM kpi_targets WHERE id = ${kpiId}`);
summary();
