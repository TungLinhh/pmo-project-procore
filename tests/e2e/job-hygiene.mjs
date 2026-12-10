import '../tools/require-test-target.mjs';
// Vệ sinh job nền (bug report 2026-12-09, mục 5.7):
//   1. Cache portfolio không dọn entry hết TTL ⇒ Map phình mỗi tenant/user/kỳ.
//   2. Digest ghi dòng run TRƯỚC khi gửi ⇒ một lần gửi lỗi để lại `failed` và
//      lần chạy sau cùng ngày không bao giờ thử lại.
//   3. Retention chạy qua HTTP chỉ dọn tenant của người gọi (RLS theo GUC).
//   4. Hàm cron gọi trực tiếp (không HTTP) không được đọc chéo tenant.
//
// Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T74 -- node tests/e2e/job-hygiene.mjs
import { api, loginAs, auth, ok, summary, psql, BASE } from './lib.mjs';
import { getDb, closeDb } from '../../backend/src/db/index.js';
import { runWithTenant } from '../../backend/src/lib/tenant.js';

const db = getDb();
const stamp = Date.now();
// Ngày giả cố định để không đụng digest thật; dọn theo đúng các ngày này.
const DIGEST_DATES = ['1991-04-01', '1991-04-02', '1991-04-03', '1991-04-04', '1991-04-05'];
const savedEnv = {};
for (const k of ['RETENTION_MIN_ROWS', 'AI_LOG_RETENTION_DAYS', 'SESSION_RETENTION_DAYS', 'AUDIT_RETENTION_DAYS']) savedEnv[k] = process.env[k];
const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = String(v); };
let projectId = 0;

const countCalls = async (ids) => (ids.length
  ? Number((await db.prepare('SELECT count(*)::int AS n FROM ai_calls WHERE id = ANY(?)').getAsync(ids)).n)
  : 0);
const mkCalls = async (tenantId, n, ageDays) => {
  const ids = [];
  for (let i = 0; i < n; i++) {
    const row = await db.prepare(
      `INSERT INTO ai_calls (tenant_id, purpose, provider, model, status, created_at)
       VALUES (?, 'jobhyg', 'probe', 'probe', 'ok', now() - make_interval(days => ?)) RETURNING id`
    ).getAsync(tenantId, ageDays);
    ids.push(Number(row.id));
  }
  return ids;
};

try {
  const admin = await db.prepare("SELECT id, tenant_id FROM users WHERE email = 'admin@hbg.com'").getAsync();
  const tenant1 = Number(admin.tenant_id);
  const adminId = Number(admin.id);
  const tenant2 = Number(psql(`SELECT id FROM tenants WHERE id <> ${tenant1} ORDER BY id LIMIT 1`));
  const admin2 = Number(psql(`SELECT id FROM users WHERE tenant_id = ${tenant2} AND role = 'admin' ORDER BY id LIMIT 1`));
  ok(Boolean(tenant2 && admin2), `có tenant thứ hai để thử cô lập (#${tenant2}, admin #${admin2})`);

  // Dự án riêng của bài + hồ sơ v2 quá hạn ⇒ digest có việc thật để gửi.
  projectId = Number((await db.prepare(
    `INSERT INTO projects (tenant_id, code, name_vi, name_en, status)
     VALUES (?, ?, 'Job hygiene', 'Job hygiene', 'ACTIVE') RETURNING id`
  ).getAsync(tenant1, `JOBHYG-${stamp}`)).id);
  const submittalId = Number((await db.prepare(
    `INSERT INTO submittals (tenant_id, project_id, type, code, title_vi, status, submitted_at, created_by)
     VALUES (?, ?, 'SHOP_DRAWING', ?, 'Job hygiene quá hạn', 'SUBMITTED', now() - interval '10 days', ?) RETURNING id`
  ).getAsync(tenant1, projectId, `JOBHYG-SUB-${stamp}`, adminId)).id);
  ok(Boolean(projectId && submittalId), `dựng dự án + hồ sơ quá hạn (#${projectId}/#${submittalId})`);
  // Tenant 2 cũng có việc quá hạn: nếu digest đọc chéo tenant thì tenant 2 sẽ
  // nhận delivery cho ngày giả, dù hàm được gọi với tenantId của tenant 1.
  const project2 = Number(psql(`SELECT id FROM projects WHERE tenant_id = ${tenant2} ORDER BY id LIMIT 1`));
  await db.prepare(
    `INSERT INTO submittals (tenant_id, project_id, type, code, title_vi, status, submitted_at, created_by)
     VALUES (?, ?, 'SHOP_DRAWING', ?, 'Tenant hai quá hạn', 'SUBMITTED', now() - interval '10 days', ?)`
  ).runAsync(tenant2, project2, `JOBHYG-T2-${stamp}`, admin2);

  // ── 1. Cache portfolio: TTL thật sự dọn entry ────────────────────────────
  try {
    const dash = await import('../../backend/src/routes/dashboard.js');
    ok(typeof dash.portfolioCacheSet === 'function' && typeof dash.portfolioCacheSize === 'function',
      'dashboard export hàm đặt/đo cache để kiểm TTL');
    const t0 = 10_000_000;
    for (let i = 0; i < 40; i++) dash.portfolioCacheSet(`t:${i}:u:${i}:r:admin`, { i }, t0);
    ok(dash.portfolioCacheSize() === 40, `40 entry còn hạn nằm trong Map (${dash.portfolioCacheSize()})`);
    ok(dash.portfolioCacheGet('t:0:u:0:r:admin', t0 + 9_999)?.data?.i === 0, 'entry trong TTL vẫn đọc được');
    dash.portfolioCacheSet('t:after:u:0:r:admin', { after: true }, t0 + 10_001);
    ok(dash.portfolioCacheSize() === 1, `sau TTL, lần ghi kế tiếp quét sạch entry cũ (còn ${dash.portfolioCacheSize()})`);
    dash.portfolioCacheSet('t:expire:u:0:r:admin', { expire: true }, t0 + 20_100);
    ok(dash.portfolioCacheGet('t:expire:u:0:r:admin', t0 + 40_000) === undefined, 'đọc quá hạn trả undefined');
    ok(dash.portfolioCacheSize() === 0, `đọc quá hạn cũng xoá entry (còn ${dash.portfolioCacheSize()})`);
  } catch (e) {
    ok(false, `cache: ${e.message}`);
  }
  // Hợp đồng HTTP giữ nguyên: ?fresh=1 luôn MISS, lần thường sau đó HIT.
  const token = await loginAs('admin@hbg.com');
  const h = auth(token);
  const kpi = (qs) => fetch(`${BASE}/api/dashboard/portfolio-kpi${qs}`, { headers: h });
  const fresh1 = await kpi('?fresh=1');
  await fresh1.text();
  ok(fresh1.status === 200 && fresh1.headers.get('x-cache') === 'MISS',
    `?fresh=1 bỏ cache: HTTP ${fresh1.status} X-Cache=${fresh1.headers.get('x-cache')}`);
  const hit = await kpi('');
  await hit.text();
  ok(hit.status === 200 && hit.headers.get('x-cache') === 'HIT',
    `lần lặp lại trong 10s là HIT: HTTP ${hit.status} X-Cache=${hit.headers.get('x-cache')}`);
  const fresh2 = await kpi('?fresh=1');
  await fresh2.text();
  ok(fresh2.headers.get('x-cache') === 'MISS', `?fresh=1 lần nữa vẫn MISS (${fresh2.headers.get('x-cache')})`);

  // ── 2. Digest: failed/pending-cũ được thử lại, sent thì không ────────────
  try {
    const { runOverdueDigest } = await import('../../backend/src/lib/attention-digest.js');
    const seedRow = async (date, status, { createdAgo = '0 seconds', completed = true } = {}) => Number((await db.prepare(
      `INSERT INTO attention_digest_runs
         (tenant_id, digest_date, user_id, project_id, item_count, in_app_status, email_status, error, created_at, completed_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, 'seed', now() - ?::interval, ${completed ? 'now()' : 'NULL'})
       RETURNING id`
    ).getAsync(tenant1, date, adminId, projectId, status, status === 'sent' ? 'sent' : 'failed', createdAgo)).id);
    const notifCount = async (runId) => Number((await db.prepare(
      "SELECT count(*)::int AS n FROM notifications WHERE resource_type = 'overdue_digest' AND resource_id = ?"
    ).getAsync(runId)).n);
    const runStatus = async (runId) => (await db.prepare(
      'SELECT in_app_status, completed_at FROM attention_digest_runs WHERE id = ?'
    ).getAsync(runId));

    const [dFailed, dSent, dPendingOld, dPendingNew] = DIGEST_DATES;
    const failedId = await seedRow(dFailed, 'failed');
    const sentId = await seedRow(dSent, 'sent');
    const pendingOldId = await seedRow(dPendingOld, 'pending', { createdAgo: '1 hour', completed: false });
    const pendingNewId = await seedRow(dPendingNew, 'pending', { createdAgo: '0 seconds', completed: false });

    await runOverdueDigest({ tenantId: tenant1, date: dFailed });
    ok(await notifCount(failedId) === 1, `dòng failed được gửi lại (${await notifCount(failedId)} thông báo)`);
    ok((await runStatus(failedId))?.in_app_status === 'sent', 'dòng failed chuyển sent sau khi gửi lại');

    await runOverdueDigest({ tenantId: tenant1, date: dSent });
    ok(await notifCount(sentId) === 0, `dòng sent KHÔNG gửi lại (${await notifCount(sentId)} thông báo)`);

    await runOverdueDigest({ tenantId: tenant1, date: dPendingOld });
    ok(await notifCount(pendingOldId) === 1, `dòng pending quá hạn được thử lại (${await notifCount(pendingOldId)} thông báo)`);

    await runOverdueDigest({ tenantId: tenant1, date: dPendingNew });
    ok(await notifCount(pendingNewId) === 0, `dòng pending còn mới KHÔNG gửi đôi (${await notifCount(pendingNewId)} thông báo)`);

    // 4. Cron scope: gọi hàm trực tiếp, không HTTP. Tenant 2 có việc quá hạn
    //    nhưng digest của tenant 1 không được đọc/gửi sang tenant 2.
    const dScope = DIGEST_DATES[4];
    await runOverdueDigest({ tenantId: tenant1, date: dScope });
    const cross = Number(psql(`
      SELECT count(*) FROM attention_digest_runs r JOIN users u ON u.id = r.user_id
      WHERE r.digest_date = '${dScope}' AND u.tenant_id = ${tenant2}`));
    ok(cross === 0, `digest gọi trực tiếp không ghi chéo tenant (${cross} dòng của tenant 2)`);
  } catch (e) {
    ok(false, `digest: ${e.message}`);
  }

  // ── 3. Retention: toàn cục khi chạy trong request của một tenant ─────────
  setEnv('RETENTION_MIN_ROWS', 0);
  setEnv('AI_LOG_RETENTION_DAYS', 1);
  setEnv('SESSION_RETENTION_DAYS', 36500); // không đụng phiên thật của bài khác
  setEnv('AUDIT_RETENTION_DAYS', undefined);
  const { runRetention } = await import('../../backend/src/lib/retention.js');
  const old1 = await mkCalls(tenant1, 3, 200);
  const old2 = await mkCalls(tenant2, 3, 200);
  const report = await runWithTenant(tenant1, () => runRetention());
  const aiReport = report.results.find((r) => r.table === 'ai_calls');
  ok(await countCalls(old1) === 0, 'retention dọn dòng cũ của tenant đang gọi');
  ok(await countCalls(old2) === 0,
    `retention dọn cả tenant khác dù request mang GUC tenant 1 (còn ${await countCalls(old2)})`);
  ok((aiReport?.deleted || 0) >= 6, `báo cáo cộng dồn nhiều tenant (${aiReport?.deleted} dòng)`);

  const new1 = await mkCalls(tenant1, 1, 0);
  const new2 = await mkCalls(tenant2, 1, 0);
  await runWithTenant(tenant1, () => runRetention());
  ok(await countCalls(new1) === 1 && await countCalls(new2) === 1,
    'cửa sổ thời gian vẫn giữ dòng mới ở cả hai tenant');

  const cron1 = await mkCalls(tenant1, 2, 200);
  const cron2 = await mkCalls(tenant2, 2, 200);
  await runRetention(); // không ngữ cảnh tenant = đường cron
  ok(await countCalls(cron1) === 0 && await countCalls(cron2) === 0,
    'cron không ngữ cảnh dọn được cả hai tenant');

  const siteToken = await loginAs('site@hbg.com');
  const denied = await api('/api/jobs/retention/run', { method: 'POST', headers: auth(siteToken) });
  ok(denied.status === 403, `user thường chạy retention qua HTTP → 403 (${denied.status})`);
  const viaHttp = await api('/api/jobs/retention/run', { method: 'POST', headers: auth(token) });
  ok(viaHttp.status === 200 && Array.isArray(viaHttp.data?.results),
    `admin chạy retention qua HTTP (${viaHttp.status})`);
} catch (e) {
  ok(false, e.message);
} finally {
  for (const date of DIGEST_DATES) {
    try {
      const rows = await db.prepare('SELECT id FROM attention_digest_runs WHERE digest_date = ?').allAsync(date);
      for (const row of rows) {
        await db.prepare("DELETE FROM notifications WHERE resource_type = 'overdue_digest' AND resource_id = ?")
          .runAsync(row.id).catch(() => {});
      }
      await db.prepare('DELETE FROM attention_digest_runs WHERE digest_date = ?').runAsync(date);
    } catch { /* keep cleaning */ }
  }
  if (projectId) {
    await db.prepare('DELETE FROM notifications WHERE project_id = ?').runAsync(projectId).catch(() => {});
    await db.prepare('DELETE FROM submittals WHERE project_id = ?').runAsync(projectId).catch(() => {});
    await db.prepare('DELETE FROM projects WHERE id = ?').runAsync(projectId).catch(() => {});
  }
  await db.prepare("DELETE FROM submittals WHERE code LIKE 'JOBHYG-%'").runAsync().catch(() => {});
  await db.prepare("DELETE FROM ai_calls WHERE purpose = 'jobhyg'").runAsync().catch(() => {});
  for (const k of Object.keys(savedEnv)) setEnv(k, savedEnv[k]);
  await closeDb();
  summary();
}
