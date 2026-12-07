import '../tools/require-test-target.mjs';
// T60 — Registry hợp đồng API/button/link: mọi action chính × 4 vai × 2 tenant.
// Chạy dưới harness (cần BASE_URL/TEST_NONCE/DATABASE_URL):
//   node scripts/with-test-db.mjs --task T60 -- node tests/e2e/remediation-route-actions.mjs
// Quy ước: fixture tươi tag T60-*, dọn sạch cuối bài; destructive chỉ trên clone;
// không gọi ngoài (AI_MOCK=1 từ harness). 403 bất ngờ (ngoài expect) = FAIL.
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const TAG = `T60-${nonce.slice(0, 6).toUpperCase()}`;
const results = [];
let failures = 0;
const ok = (cond, msg, extra = '') => {
  results.push({ cond, msg });
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}${extra ? ' ' + String(extra).slice(0, 160) : ''}`);
  if (!cond) failures++;
};

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const pm = await login('pm@hbg.com');
const site = await login('site@hbg.com');
const outsider = await login(`admin2-${nonce}@test.local`);
const TOK = { admin, pm, site, outsider };
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id=$1 AND email='admin@hbg.com'", [tenant1])).rows[0].id;
const pmId = (await owner.query("SELECT id FROM users WHERE tenant_id=$1 AND email='pm@hbg.com'", [tenant1])).rows[0].id;

// Fixture project tươi + membership pm/site (outsider ngoài).
const proj = await (await fetch(`${BASE}/api/projects`, {
  method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ code: `${TAG}-P` }),
})).json();
const pid = proj.id;
ok(pid, `fixture project ${TAG}-P`);
await owner.query('INSERT INTO project_members (project_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING', [pid, pmId,
  (await owner.query("SELECT id FROM users WHERE tenant_id=$1 AND email='site@hbg.com'", [tenant1])).rows[0].id]);
const zoneId = (await (await fetch(`${BASE}/api/projects/${pid}/zones`, {
  method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `${TAG}-Z` }),
})).json()).id;
const itemId = (await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status) VALUES ($1,$2,'T60','I',1,0,1,'T60 act','2026-01-05','2026-02-05',20,0.2,'IN_PROGRESS') RETURNING id`, [pid, zoneId])).rows[0].id;

const call = async (role, method, path, body, extraHeaders = {}) => {
  const headers = { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders };
  if (role) headers.Authorization = `Bearer ${TOK[role]}`;
  const r = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: r.status, json, text, total: r.headers.get('x-total-count'), ctype: r.headers.get('content-type') || '' };
};

// issues.create/daily.create trả res.json 200 (không 201) — contract thật, shape có id.
// daily upsert theo project+date nên mỗi vai một ngày riêng.
let dailyDay = 0;
const ACTIONS = [
  { id: 'auth.me', method: 'GET', path: () => '/api/auth/me', expect: { admin: 200, pm: 200, site: 200, outsider: 200 }, shape: ['user'] },
  { id: 'projects.list', method: 'GET', path: () => '/api/projects', expect: { admin: 200, pm: 200, site: 200, outsider: 200 }, shape: [] },
  { id: 'projects.create', method: 'POST', path: () => '/api/projects', body: () => ({ code: `${TAG}-PX-${Math.random().toString(36).slice(2, 7)}` }), expect: { admin: 201, pm: 201, site: 403, outsider: 201 }, shape: ['id'] },
  { id: 'issues.list', method: 'GET', path: () => `/api/projects/${pid}/issues?status=OPEN&limit=1`, expect: { admin: 200, pm: 200, site: 200, outsider: 404 } },
  { id: 'issues.create', method: 'POST', path: () => '/api/issues', body: () => ({ project_id: pid, title: `${TAG} action`, severity: 'HIGH' }), expect: { admin: 200, pm: 200, site: 200, outsider: 404 }, shape: ['id'] },
  // daily.create upsert theo project+date (trả existing 200): mỗi vai một ngày riêng để chứng minh 3 writes.
  { id: 'daily.create', method: 'POST', path: () => `/api/projects/${pid}/daily-reports`, body: () => ({ report_date: `2026-10-${9 + (dailyDay++ % 3)}`, weather_am: 'Sunny', note: TAG }), expect: { admin: 200, pm: 200, site: 200, outsider: 404 }, shape: ['id'] },
  // B16: bỏ `shop.list` (`/api/shop-drawings`, đã nghỉ hưu ở Pha 9) vì `submittals.list` bên dưới
  // phủ đúng cùng hành vi phân quyền (200 cho admin/pm/site, 404 cho outsider) trên API v2.
  { id: 'submittals.list', method: 'GET', path: () => `/api/projects/${pid}/submittals?status=SUBMITTED&limit=1`, expect: { admin: 200, pm: 200, site: 200, outsider: 404 } },
  { id: 'payments.list', method: 'GET', path: () => `/api/projects/${pid}/payment-requests?status=PENDING&limit=1`, expect: { admin: 200, pm: 200, site: 403, outsider: 404 } },
  { id: 'attention.queue', method: 'GET', path: () => `/api/jobs/attention?project_id=${pid}`, expect: { admin: 200, pm: 200, site: 200, outsider: 404 }, shape: ['groups'] },
  { id: 'thresholds.put', method: 'PUT', path: () => `/api/projects/${pid}/health-thresholds`, body: () => ({ scope: 'project', thresholds: [{ metric: 'overdue_items', yellow_at: 3, red_at: 5 }] }), expect: { admin: 200, pm: 403, site: 403, outsider: 404 } },
  { id: 'norms.post', method: 'POST', path: () => `/api/projects/${pid}/manual-norms`, body: () => ({ trade: `${TAG}T`, unit: 'm3', output_per_worker_day: 1.5, source_tag: 'USER_ENTERED', confidence: 'Low', owner_id: adminId }), expect: { admin: 201, pm: 403, site: 403, outsider: 404 } },
  { id: 'readiness.draft', method: 'POST', path: () => `/api/projects/${pid}/data-readiness`, body: () => ({ csv: `activity_code,department\n${TAG}W,NODEPT-X` }), headers: () => ({ 'Idempotency-Key': randomUUID() }), expect: { admin: 201, pm: 201, site: 403, outsider: 404 }, shape: ['id'] },
  { id: 'decision-set.create', method: 'POST', path: () => `/api/projects/${pid}/decision-sets`, body: () => ({ reason: `${TAG} probe`, request: { delay_event: { activity_id: itemId, duration_working_days: 5, reason: TAG } }, model_off: true }), headers: () => ({ 'Idempotency-Key': randomUUID() }), expect: { admin: 201, pm: 201, site: 403, outsider: 404 }, shape: ['id', 'drafts'] },
  { id: 'suspension.create', method: 'POST', path: () => `/api/projects/${pid}/suspensions`, body: () => ({ scope: 'zone', scope_ids: [zoneId], reason: `${TAG} hold`, start_date: '2026-10-09' }), headers: () => ({ 'Idempotency-Key': randomUUID() }), expect: { admin: 201, pm: 201, site: 403, outsider: 404 }, shape: ['id'] },
  { id: 'notifications.list', method: 'GET', path: () => '/api/notifications', expect: { admin: 200, pm: 200, site: 200, outsider: 200 } },
  { id: 'audit.list', method: 'GET', path: () => '/api/audit?limit=5', expect: { admin: 200, pm: 200, site: 200, outsider: 200 } },
  { id: 'admin.users', method: 'GET', path: () => '/api/admin/users', expect: { admin: 200, pm: 403, site: 403, outsider: 200 }, shape: [] },
  // /api/admin/* gate requireRole admin/ceo (mọi tenant): outsider là admin tenant2 → 200 đúng,
  // body là scheduler-global không rò tenant (verified dưới).
  { id: 'admin.backups', method: 'GET', path: () => '/api/admin/backups', expect: { admin: 200, pm: 403, site: 403, outsider: 200 } },
  { id: 'ai.ask', method: 'POST', path: () => '/api/ai/ask', body: () => ({ question: 'Tiến độ thế nào?', project_id: pid, locale: 'vi', model_off: true }), expect: { admin: 200, pm: 200, site: 200, outsider: 404 }, shape: ['metrics'] },
  // ai/config ADMIN_ONLY (admin tenant nào cũng qua): outsider đọc config tenant mình → 200 đúng.
  { id: 'ai.config', method: 'GET', path: () => '/api/ai/config', expect: { admin: 200, pm: 403, site: 403, outsider: 200 } },
  { id: 'wizard.stage', method: 'POST', path: () => '/api/upload', expect: { admin: 400, pm: 400, site: 400, outsider: 400 } },
  { id: 'wizard.configure-missing', method: 'POST', path: () => '/api/upload/99999999/configure', body: () => ({ project_id: pid }), expect: { admin: 404, pm: 404, site: 404, outsider: 404 } },
  // Route lạ: permission-middleware fail-closed 403 JSON trước khi tới 404-handler
  // (pm/site); admin/outsider qua gate tới 404 JSON. Cả hai đều JSON-không-SPA.
  { id: 'unknown.get', method: 'GET', path: () => '/api/definitely-not-here-xyz', expect: { admin: 404, pm: 403, site: 403, outsider: 404 } },
  { id: 'unknown.post', method: 'POST', path: () => '/api/definitely-not-here-xyz', body: () => ({}), expect: { admin: 404, pm: 403, site: 403, outsider: 404 } },
];

const seen403 = [];
for (const a of ACTIONS) {
  for (const role of ['admin', 'pm', 'site', 'outsider']) {
    const r = await call(role, a.method, a.path(), a.body ? a.body() : undefined, a.headers ? a.headers() : {});
    const want = a.expect[role];
    ok(r.status === want, `${a.id} ${role} → ${want} (got ${r.status})`, r.status !== want ? r.text : '');
    if (r.status === 403 && want !== 403) seen403.push(`${a.id}/${role}`);
    if (want >= 200 && want < 300 && r.status === want && a.shape) {
      for (const k of a.shape) ok(r.json && k in r.json, `${a.id} shape có ${k}`);
    }
    if ((a.id.startsWith('unknown') && (r.status === 404 || r.status === 403)) || (a.id === 'wizard.configure-missing' && r.status === 404)) {
      ok(r.ctype.includes('json'), `${a.id} ${r.status} JSON không SPA (${r.ctype || 'no-ctype'})`);
    }
  }
}
ok(seen403.length === 0, `không 403 bất ngờ (${seen403.join(', ') || 'none'})`);

// outsider (admin tenant2) đọc /api/admin/backups 200: verify không rò tenant — body chỉ scheduler-global.
const ob = await call('outsider', 'GET', '/api/admin/backups');
ok(ob.status === 200 && ob.json && !('tenant_id' in ob.json) && !('tenant' in ob.json) && JSON.stringify(ob.json).length < 2000, 'admin.backups outsider không rò tenant');

// SQL effects spot + wrong-tenant writes 0
const nIssue = Number((await owner.query(`SELECT count(*)::int n FROM issues WHERE project_id=$1 AND title LIKE '${TAG}%'`, [pid])).rows[0].n);
ok(nIssue === 3, `3 issues đã ghi (admin/pm/site), got ${nIssue}`);
const nRep = Number((await owner.query(`SELECT count(*)::int n FROM daily_reports WHERE project_id=$1 AND notes=$2`, [pid, TAG])).rows[0].n);
ok(nRep === 3, `3 reports đã ghi, got ${nRep}`);
const nOut = Number((await owner.query(`SELECT count(*)::int n FROM issues WHERE title LIKE '${TAG}%' AND project_id <> $1`, [pid])).rows[0].n);
ok(nOut === 0, `outsider writes 0 (got ${nOut})`);

// Destructive chỉ trên clone: close rồi xóa clone
const clone = await (await fetch(`${BASE}/api/projects`, {
  method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `${TAG}-CLONE` }),
})).json();
const closeSite = await call('site', 'POST', `/api/projects/${clone.id}/close`, { reason: TAG });
// site không member clone → checkProjectAccess 404 (sai dự án → 404, đúng ma trận).
ok(closeSite.status === 404, `clone close site 404 (got ${closeSite.status})`);
const closeAdmin = await call('admin', 'POST', `/api/projects/${clone.id}/close`, { reason: TAG });
ok(closeAdmin.status === 200, `clone close admin 200 (got ${closeAdmin.status})`);
ok((await owner.query('SELECT status FROM projects WHERE id=$1', [clone.id])).rows[0].status === 'CLOSED', 'clone CLOSED ở SQL');

// Cleanup toàn bộ fixture tag + assert 0
await owner.query(`DELETE FROM planner_drafts WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM planner_decision_sets WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM suspension_members WHERE suspension_id IN (SELECT id FROM project_suspensions WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%'))`);
await owner.query(`DELETE FROM project_suspensions WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM data_readiness_drafts WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM daily_manpower WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%'))`);
await owner.query(`DELETE FROM daily_reports WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM issues WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM manual_productivity_norms WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM construction_schedule_items WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM zones WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM project_members WHERE project_id IN (SELECT id FROM projects WHERE code LIKE '${TAG}%')`);
await owner.query(`DELETE FROM projects WHERE code LIKE '${TAG}%'`);
const left = Number((await owner.query(`SELECT (SELECT count(*) FROM projects WHERE code LIKE '${TAG}%') + (SELECT count(*) FROM issues WHERE title LIKE '${TAG}%') + (SELECT count(*) FROM daily_reports WHERE notes=$1) + (SELECT count(*) FROM project_suspensions WHERE reason LIKE '${TAG}%')::int n`, [TAG])).rows[0].n);
ok(left === 0, `cleanup hết fixture tag (còn ${left})`);
await owner.end();

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
