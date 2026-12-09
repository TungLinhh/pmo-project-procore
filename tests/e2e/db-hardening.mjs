import '../tools/require-test-target.mjs';
// Đợt 8 mục 33+34: index thiếu + RLS site_holidays tách đọc/ghi.
// - audit_log(tenant_id, created_at) tồn tại đúng cột và được planner dùng.
// - Mọi bảng daily_* có cột daily_report_id đều có index dẫn đầu cột đó.
// - site_holidays: tenant đọc được global + của mình; KHÔNG update/delete/chiếm
//   được dòng global; INSERT chéo tenant bị RLS từ chối; ghi dòng của mình vẫn OK.
// Dùng APP role thật + SET app.current_tenant (không dùng owner cho RLS).
//   node tests/e2e/db-hardening.mjs   (chạy dưới with-test-db)
import pg from 'pg';
import { apiBase } from '../tools/env.mjs';

let pass = 0, fail = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); cond ? pass++ : fail++; };

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
await owner.connect();
try {
  // ---- 33. Index ----
  const auditIdx = await owner.query(
    `SELECT indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'audit_log' AND indexname = 'audit_log_tenant_created_idx'`,
  );
  ok(auditIdx.rowCount === 1 && /\(tenant_id, created_at\)/.test(auditIdx.rows[0].indexdef),
    `audit_log(tenant_id, created_at) có index (${auditIdx.rows[0]?.indexdef || 'thiếu'})`);

  const missing = await owner.query(
    `SELECT c.relname AS table_name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname ~ '^daily_'
        AND EXISTS (SELECT 1 FROM pg_attribute a
                     WHERE a.attrelid = c.oid AND a.attname = 'daily_report_id'
                       AND a.attnum > 0 AND NOT a.attisdropped)
        AND NOT EXISTS (SELECT 1 FROM pg_index i
                          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
                         WHERE i.indrelid = c.oid AND a.attname = 'daily_report_id')
      ORDER BY c.relname`,
  );
  ok(missing.rowCount === 0,
    `mọi bảng daily_* có index dẫn đầu daily_report_id (thiếu: ${missing.rows.map((r) => r.table_name).join(', ') || 'không'})`);

  await owner.query('SET enable_seqscan = off');
  try {
    const auditPlan = (await owner.query(
      `EXPLAIN (COSTS OFF) SELECT id FROM audit_log WHERE tenant_id = 1 ORDER BY created_at DESC LIMIT 10`,
    )).rows.map((r) => r['QUERY PLAN']).join('\n');
    ok(/audit_log_tenant_created_idx/.test(auditPlan), `planner dùng audit index (${auditPlan.split('\n')[0]})`);
    const dailyPlan = (await owner.query(
      `EXPLAIN (COSTS OFF) SELECT id FROM daily_work_items WHERE daily_report_id = -1`,
    )).rows.map((r) => r['QUERY PLAN']).join('\n');
    ok(/daily_work_items_report_idx/.test(dailyPlan), `planner dùng daily_work_items index (${dailyPlan.split('\n')[0]})`);
  } finally {
    await owner.query('RESET enable_seqscan');
  }
} finally {
  await owner.end();
}

// ---- 34. RLS site_holidays ----
const app = new pg.Client({ connectionString: process.env.APP_DATABASE_URL });
await app.connect();
try {
  const tenants = (await app.query('SELECT id FROM tenants ORDER BY id LIMIT 2')).rows.map((r) => r.id);
  ok(tenants.length >= 2, `scratch có ít nhất hai tenant (${tenants.join(', ')})`);
  const [t1, t2] = tenants;
  const setTenant = (id) => app.query(`SELECT set_config('app.current_tenant', $1, true)`, [String(id)]);

  await app.query('BEGIN');
  await setTenant(t1);
  const globalN = (await app.query('SELECT count(*)::int n FROM site_holidays WHERE tenant_id IS NULL')).rows[0].n;
  ok(globalN > 0, `tenant đọc được lịch global (${globalN} dòng)`);

  const own = await app.query(
    `INSERT INTO site_holidays (tenant_id, holiday_date, name) VALUES ($1, '2099-12-31', 'RLS own') RETURNING id`,
    [t1],
  );
  ok(own.rowCount === 1, 'tenant ghi được ngày nghỉ của chính mình');
  const ownId = own.rows[0].id;
  const upOwn = await app.query(`UPDATE site_holidays SET name = 'RLS own 2' WHERE id = $1`, [ownId]);
  ok(upOwn.rowCount === 1, 'tenant sửa được ngày nghỉ của chính mình');

  const expectRlsError = async (sql, params, label) => {
    await app.query('SAVEPOINT sp');
    let code = null;
    try { await app.query(sql, params); } catch (e) { code = e.code; }
    await app.query('ROLLBACK TO SAVEPOINT sp');
    await app.query('RELEASE SAVEPOINT sp');
    ok(code === '42501', `${label} bị RLS từ chối (code=${code})`);
  };
  await expectRlsError(
    `INSERT INTO site_holidays (tenant_id, holiday_date, name) VALUES ($1, '2099-12-30', 'x')`,
    [t2], 'INSERT ngày nghỉ cho tenant khác',
  );
  await expectRlsError(
    `INSERT INTO site_holidays (tenant_id, holiday_date, name) VALUES (NULL, '2099-12-29', 'x')`,
    [], 'INSERT dòng global',
  );

  await app.query('SAVEPOINT sp_del');
  const delGlobal = await app.query('DELETE FROM site_holidays WHERE tenant_id IS NULL');
  await app.query('ROLLBACK TO SAVEPOINT sp_del');
  await app.query('RELEASE SAVEPOINT sp_del');
  ok(delGlobal.rowCount === 0, `tenant không xoá được dòng global (rowCount=${delGlobal.rowCount})`);

  await app.query('SAVEPOINT sp_claim');
  const claim = await app.query(`UPDATE site_holidays SET tenant_id = $1 WHERE tenant_id IS NULL`, [t1]);
  await app.query('ROLLBACK TO SAVEPOINT sp_claim');
  await app.query('RELEASE SAVEPOINT sp_claim');
  ok(claim.rowCount === 0, `tenant không chiếm được dòng global (rowCount=${claim.rowCount})`);

  await setTenant(t2);
  const leak = (await app.query('SELECT count(*)::int n FROM site_holidays WHERE tenant_id = $1', [t1])).rows[0].n;
  ok(leak === 0, `tenant khác không đọc được ngày nghỉ của tenant ${t1} (${leak} dòng)`);
  const global2 = (await app.query('SELECT count(*)::int n FROM site_holidays WHERE tenant_id IS NULL')).rows[0].n;
  ok(global2 > 0, 'tenant khác vẫn đọc được lịch global');

  await setTenant(t1);
  const delOwn = await app.query('DELETE FROM site_holidays WHERE id = $1', [ownId]);
  ok(delOwn.rowCount === 1, 'tenant xoá được ngày nghỉ của chính mình');
  await app.query('ROLLBACK');
} finally {
  await app.end();
}

// ---- 35. GUC tenant/history không sót trên connection trả về pool ----
// Trước khi sửa: applyTenantGuc SET tenant xong, SET history ném ⇒ caller thấy
// reject nên `applied=false`, finally không reset, connection về pool còn tenant
// của request trước. db.upsert cũng chỉ RESET app.current_tenant.
const { runWithTenant, applyTenantGuc, resetTenantGuc } = await import('../../backend/src/lib/tenant.js');
const gucClient = new pg.Client({ connectionString: process.env.APP_DATABASE_URL });
await gucClient.connect();
try {
  const tenantA = Number((await gucClient.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0].id);

  // 35a. Bước SET history ném sau khi SET tenant đã thành công → phải tự reset.
  const partial = {
    query: async (sql, params) => {
      // Chỉ chặn bước SET history; RESET cũng chứa chữ history_actor nên phải
      // phân biệt bằng set_config, nếu không chính bước dọn bị chặn.
      if (/set_config/.test(String(sql)) && /history_actor/.test(String(sql))) throw new Error('history-set-boom');
      return gucClient.query(sql, params);
    },
  };
  const err = await runWithTenant(tenantA, () => applyTenantGuc(partial).then(() => null, (e) => e));
  const afterPartial = (await gucClient.query(
    `SELECT current_setting('app.current_tenant', true) AS t,
            current_setting('app.history_actor', true) AS a,
            current_setting('app.history_request', true) AS h`,
  )).rows[0];
  ok(err?.message === 'history-set-boom' && !afterPartial.t && !afterPartial.a && !afterPartial.h,
    `applyTenantGuc tự reset khi bước sau ném (err=${err?.message}, tenant=${JSON.stringify(afterPartial.t)}, actor=${JSON.stringify(afterPartial.a)})`);

  // 35b. resetTenantGuc xoá cả ba GUC.
  await gucClient.query(`SET app.current_tenant = '${tenantA}'; SET app.history_actor = 'a'; SET app.history_request = 'r'`);
  await resetTenantGuc(gucClient);
  const afterReset = (await gucClient.query(
    `SELECT current_setting('app.current_tenant', true) AS t,
            current_setting('app.history_actor', true) AS a,
            current_setting('app.history_request', true) AS h`,
  )).rows[0];
  ok(!afterReset.t && !afterReset.a && !afterReset.h,
    `resetTenantGuc xoá tenant + history (${JSON.stringify(afterReset)})`);

  // 35c. RESET hỏng không được nuốt im lặng.
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    await resetTenantGuc({ query: async () => { throw new Error('reset-boom'); } });
  } finally {
    console.error = origError;
  }
  ok(logged.some((l) => /reset-boom/.test(l)),
    `resetTenantGuc ghi log khi RESET hỏng (${logged.join(' | ').slice(0, 80) || 'không log'})`);
} finally {
  await gucClient.end();
}

// 35d. db.upsert trả connection sạch cả history GUC (không chỉ current_tenant).
{
  const { getDb, getPool } = await import('../../backend/src/db/index.js');
  const pool = getPool();
  const adminId = Number((await pool.query("SELECT id FROM users WHERE email = 'admin@hbg.com'")).rows[0]?.id || 1);
  const tenantRow = (await pool.query('SELECT id, code, name FROM tenants ORDER BY id LIMIT 1')).rows[0];
  const tenantId = Number(tenantRow.id);
  // Gieo trạng thái cũ lên connection duy nhất của pool này, rồi trả nó về.
  const c1 = await pool.connect();
  try { await c1.query(`SET app.current_tenant = '${tenantId}'`); } finally { c1.release(); }
  await runWithTenant(
    tenantId,
    // Dòng đầy đủ để ON CONFLICT thật sự xảy ra: thiếu cột NOT NULL thì
    // Postgres báo 23502 trước khi xét conflict.
    () => getDb().upsert('tenants', { conflictCols: ['id'], setCols: [] }, { id: tenantId, code: tenantRow.code, name: tenantRow.name }),
    { userId: adminId, requestId: 'leak-probe' },
  );
  const c2 = await pool.connect();
  let leak;
  try {
    leak = (await c2.query(
      `SELECT current_setting('app.current_tenant', true) AS t,
              current_setting('app.history_actor', true) AS a,
              current_setting('app.history_request', true) AS h`,
    )).rows[0];
  } finally { c2.release(); }
  ok(!leak.t && !leak.a && !leak.h, `db.upsert trả connection sạch GUC (${JSON.stringify(leak)})`);
}

// Đường HTTP thật: đọc được, vai site không ghi được.
try {
  const login = async (email) => (await (await fetch(apiBase() + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'admin123' }),
  })).json()).token;
  const adminT = await login('admin@hbg.com');
  const hres = await fetch(apiBase() + '/api/holidays', { headers: { Authorization: `Bearer ${adminT}` } });
  const list = await hres.json().catch(() => []);
  ok(hres.status === 200 && Array.isArray(list) && list.some((h) => h.scope === 'global'),
    `GET /api/holidays trả global + tenant (${hres.status}, ${Array.isArray(list) ? list.length : '?'} dòng)`);
  const siteT = await login('site@hbg.com');
  const post = await fetch(apiBase() + '/api/holidays', {
    method: 'POST',
    headers: { Authorization: `Bearer ${siteT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ holiday_date: '2099-12-29', name: 'site thu ghi' }),
  });
  ok(post.status === 403, `vai site không được ghi ngày nghỉ (got ${post.status})`);
} catch (e) {
  ok(false, `HTTP holidays đo được: ${e.message}`);
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nALL PASS');
process.exit(fail ? 1 : 0);
