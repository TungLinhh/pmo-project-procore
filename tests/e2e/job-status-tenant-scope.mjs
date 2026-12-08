// Trạng thái job nền (AI SLA watcher, overdue digest) phải theo tenant.
//
// Lỗi đã đo trên HEAD: module-level `_lastRun/_lastResult` dùng chung cho mọi
// tenant, nên admin tenant 1 đọc status lại thấy submittal/delivery của tenant 2.
// Bài này dựng hai tenant thật trên scratch DB, cho tenant 2 chạy job, rồi đọc
// status bằng admin tenant 1:
//   1. ai-sla-watch: tenant 1 không thấy mã submittal của tenant 2, last_result null
//   2. tenant 2 đọc đúng kết quả của chính mình
//   3. PM (không phải admin/ceo) bị 403 ở cả status lẫn chạy
//   4. overdue-digest: tenant 1 không thấy tenant_id/user_id/deliveries của tenant 2
//   5. finally dọn tenant PILOT + dữ liệu đã tạo, đếm toàn cục = 0
//
// Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T69 -- node tests/e2e/job-status-tenant-scope.mjs
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts, seedTestProject, seedSecondTenant } from '../tools/fixture-data.mjs';

const PORT = 3531;
const s = await scratch({ port: PORT });
const base = `http://127.0.0.1:${PORT}`;
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
};

async function api(token, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data };
}
async function login(email) {
  const r = await api(null, 'POST', '/api/auth/login', { email, password: 'admin123' });
  if (r.status !== 200 || !r.data?.token) throw new Error(`login ${email} thất bại: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.token;
}

let pilot = null;
try {
  await s.start();
  await seedTestAccounts(s.db);
  await seedTestProject(s.db);
  pilot = await seedSecondTenant(s.db, { plan: 'enterprise' });
  const tenant2 = pilot.tenantId;
  const project2 = pilot.projectId;

  // Chat route cho tenant 2 (watcher chỉ quét tenant có config chat bật) và
  // một submittal quá hạn để watcher tạo draft.
  await s.db.query(
    `INSERT INTO ai_provider_configs (tenant_id, purpose, provider, model, api_key_env)
     VALUES ($1, 'chat', 'openai', 'mock-1', 'OPENAI_API_KEY') ON CONFLICT DO NOTHING`,
    [tenant2],
  );
  await s.db.query(
    `INSERT INTO material_submittals
       (project_id, submittal_code, status, sla_days, sla_deadline, supervisor_approval_days, supervisor_deadline)
     VALUES ($1, 'LEAK-T2-SUB', 'SUBMITTED', 7, CURRENT_DATE - 5, 3, CURRENT_DATE - 4)`,
    [project2],
  );
  // Một việc quá hạn trong nhóm `shop` để digest có delivery thật (kèm user_id).
  await s.db.query(
    `INSERT INTO submittals (tenant_id, project_id, type, code, status, submitted_at, created_by)
     VALUES ($1, $2, 'SHOP_DRAWING', 'LEAK-T2-DIG', 'SUBMITTED', now() - interval '5 days', $3)`,
    [tenant2, project2, pilot.adminId],
  );

  const admin1 = await login('admin@hbg.com');
  const pm1 = await login('pm@hbg.com');
  const admin2 = await login(pilot.adminEmail);

  // ── 1+2. AI SLA watcher ────────────────────────────────────────────────────
  const run2 = await api(admin2, 'POST', '/api/jobs/ai-sla-watch');
  check('tenant 2 chạy watcher tạo draft', run2.status === 200 && (run2.data?.drafted_count || 0) >= 1,
    `${run2.status} ${JSON.stringify(run2.data)?.slice(0, 200)}`);

  const status1 = await api(admin1, 'GET', '/api/jobs/ai-sla-watch/status');
  const status1Raw = JSON.stringify(status1.data);
  check('tenant 1 KHÔNG thấy kết quả watcher của tenant 2',
    status1.data?.last_result === null && !status1Raw.includes('LEAK-T2-SUB'),
    status1Raw.slice(0, 300));

  const status2 = await api(admin2, 'GET', '/api/jobs/ai-sla-watch/status');
  const items2 = status2.data?.last_result?.items || [];
  check('tenant 2 đọc đúng kết quả watcher của mình',
    !!status2.data?.last_run && items2.some((it) => it.submittal_code === 'LEAK-T2-SUB'),
    JSON.stringify(status2.data)?.slice(0, 300));

  // ── 3. PM không phải admin/ceo ─────────────────────────────────────────────
  const pmStatus = await api(pm1, 'GET', '/api/jobs/ai-sla-watch/status');
  check('PM đọc status watcher → 403', pmStatus.status === 403, String(pmStatus.status));
  const pmRun = await api(pm1, 'POST', '/api/jobs/ai-sla-watch');
  check('PM chạy watcher → 403', pmRun.status === 403, String(pmRun.status));

  // ── 4. Overdue digest ─────────────────────────────────────────────────────
  const digestDate = '2099-02-02';
  const dig2 = await api(admin2, 'POST', '/api/jobs/overdue-digest', { date: digestDate, force: true });
  check('tenant 2 chạy digest có delivery',
    dig2.status === 200 && Array.isArray(dig2.data?.deliveries) && dig2.data.deliveries.length > 0,
    `${dig2.status} deliveries=${dig2.data?.deliveries?.length}`);

  const digest1 = await api(admin1, 'GET', '/api/jobs/overdue-digest/status');
  const digest1Raw = JSON.stringify(digest1.data);
  check('tenant 1 KHÔNG thấy trạng thái digest của tenant 2',
    digest1.data?.last_run === null
      && !digest1Raw.includes('tenant_id')
      && !digest1Raw.includes('user_id')
      && !digest1Raw.includes('deliveries'),
    digest1Raw.slice(0, 300));

  const digest2 = await api(admin2, 'GET', '/api/jobs/overdue-digest/status');
  const lastRun2 = digest2.data?.last_run;
  check('tenant 2 thấy tóm tắt digest của mình (không chi tiết người nhận)',
    lastRun2?.digest_date === digestDate && (lastRun2?.delivered_count || 0) >= 1
      && !('deliveries' in (lastRun2 || {})) && !('user_id' in (lastRun2 || {})),
    JSON.stringify(digest2.data)?.slice(0, 300));
} finally {
  if (pilot) {
    const t2 = pilot.tenantId;
    try {
      await s.db.query('DELETE FROM notifications WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM attention_digest_runs WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM ai_calls WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM ai_drafts WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM ai_provider_configs WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM material_submittals WHERE project_id IN (SELECT id FROM projects WHERE tenant_id = $1)', [t2]);
      await s.db.query('DELETE FROM submittals WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM project_members WHERE project_id IN (SELECT id FROM projects WHERE tenant_id = $1) OR user_id IN (SELECT id FROM users WHERE tenant_id = $1)', [t2]);
      await s.db.query('DELETE FROM zones WHERE project_id IN (SELECT id FROM projects WHERE tenant_id = $1)', [t2]);
      await s.db.query('DELETE FROM audit_log WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM users WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM projects WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM departments WHERE tenant_id = $1', [t2]);
      await s.db.query('DELETE FROM tenants WHERE id = $1', [t2]);
      const left = (await s.db.query(
        `SELECT
           (SELECT count(*)::int FROM tenants WHERE code = 'PILOT') AS tenants,
           (SELECT count(*)::int FROM material_submittals WHERE submittal_code LIKE 'LEAK-T2-%') AS material_submittals,
           (SELECT count(*)::int FROM submittals WHERE code LIKE 'LEAK-T2-%') AS submittals,
           (SELECT count(*)::int FROM ai_drafts WHERE tenant_id = $1) AS ai_drafts,
           (SELECT count(*)::int FROM ai_calls WHERE tenant_id = $1) AS ai_calls,
           (SELECT count(*)::int FROM notifications WHERE tenant_id = $1) AS notifications,
           (SELECT count(*)::int FROM attention_digest_runs WHERE tenant_id = $1) AS digest_runs`,
        [t2],
      )).rows[0];
      const leftover = Object.entries(left).filter(([, n]) => Number(n) !== 0);
      check('dọn tenant PILOT + dữ liệu đã tạo (đếm toàn cục = 0)', leftover.length === 0,
        JSON.stringify(left));
    } catch (e) {
      check('dọn tenant PILOT + dữ liệu đã tạo (đếm toàn cục = 0)', false, e.message);
    }
  }
  await s.close();
}

const failed = checks.filter((c) => !c.ok);
console.log(`\n=== job-status-tenant-scope: ${checks.length - failed.length}/${checks.length} PASS ===`);
if (failed.length) console.log('FAILED:', failed.map((f) => f.name));
process.exit(failed.length ? 1 : 0);
