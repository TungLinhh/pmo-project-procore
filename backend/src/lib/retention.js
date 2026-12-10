// Retention sweeper for operational logs.
//
// Only rows that cannot be needed after the fact are pruned. Business and
// compliance data is never touched here: audit_log, notifications, AI
// embeddings and every business table stay unless a PMO/CEO decision says
// otherwise (see docs/DATA_DECISIONS_REQUIRED.md).
//
// Defaults, all env-overridable (each floored at 1 day — see MIN_DAYS):
//   SESSION_RETENTION_DAYS   30   expired refresh + revoked-jti rows
//   AI_LOG_RETENTION_DAYS    90   ai_calls telemetry
//   AUDIT_RETENTION_DAYS     0    audit_log — 0 means KEEP (off by default,
//                                  deleting an audit trail is a policy call)
//   RETENTION_MIN_ROWS   10000   never prune a table smaller than this, so a
//                                test/UAT database keeps its evidence
import { getDb } from '../db/index.js';
import { runWithTenant } from './tenant.js';

const days = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

// Minimum effective window. A configured 0 would mean `created_at < now()`,
// which matches rows written a millisecond ago — the sweeper would race live
// traffic. One day is the floor for every target.
const MIN_DAYS = 1;

const TARGETS = [
  {
    table: 'auth_refresh_tokens',
    where: 'expires_at < now() - make_interval(days => ?)',
    arg: () => Math.max(MIN_DAYS, days('SESSION_RETENTION_DAYS', 30)),
    describe: (n) => `phiên đã hết hạn > ${n} ngày`,
  },
  {
    table: 'auth_revoked_jti',
    where: 'expires_at < now() - make_interval(days => ?)',
    arg: () => Math.max(MIN_DAYS, days('SESSION_RETENTION_DAYS', 30) - 1),
    describe: (n) => `jti thu hồi quá hạn > ${n} ngày`,
  },
  {
    table: 'ai_calls',
    where: 'created_at < now() - make_interval(days => ?)',
    arg: () => Math.max(MIN_DAYS, days('AI_LOG_RETENTION_DAYS', 90)),
    describe: (n) => `log AI > ${n} ngày`,
  },
  {
    table: 'audit_log',
    where: 'created_at < now() - make_interval(days => ?)',
    arg: () => Math.max(MIN_DAYS, days('AUDIT_RETENTION_DAYS', 0)),
    enabled: () => days('AUDIT_RETENTION_DAYS', 0) > 0,
    describe: (n) => `audit log > ${n} ngày`,
  },
];

const DEFAULT_MIN_ROWS = 10000;

// `Number('')` is 0, so an EMPTY variable used to silently disable the
// protection (prune everything). Empty/whitespace means "unset" → default;
// only a non-empty integer string is accepted, and an explicit '0' still means
// 0 (the operator asked for it).
export function retentionMinRows(raw = process.env.RETENTION_MIN_ROWS) {
  if (raw === undefined || raw === null) return DEFAULT_MIN_ROWS;
  const text = String(raw).trim();
  if (text === '') return DEFAULT_MIN_ROWS;
  if (!/^\d+$/.test(text)) return DEFAULT_MIN_ROWS;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : DEFAULT_MIN_ROWS;
}

// `tenantScoped`: bảng này có cột `tenant_id` hay không. Khai báo tường minh thay vì
// suy ra lúc gọi — `auth_refresh_tokens` và `auth_revoked_jti` là bảng phiên **toàn
// cục**, không có `tenant_id`, nên không thể lọc theo tenant và cũng không nên giả vờ
// lọc được. Đo được: `auth_refresh_tokens` → không có, `ai_calls` → có.
const TENANT_SCOPED = new Set(['ai_calls', 'audit_log']);

export function retentionPlan() {
  return TARGETS.filter((t) => !t.enabled || t.enabled()).map((t) => ({
    table: t.table,
    keepDays: t.arg(),
    describe: t.describe(t.arg()),
    enabled: true,
    tenantScoped: TENANT_SCOPED.has(t.table),
  }));
}

// Dọn dẹp là việc **toàn hệ thống**, kể cả khi nó chạy trong request của một
// tenant (admin bấm "Chạy ngay"): RLS sẽ lọc theo GUC của người gọi. Bản cũ
// `DELETE` không có `tenant_id` nên qua HTTP chỉ tenant của admin bị dọn (đo:
// 10.001 dòng tenant 2 còn nguyên). Nay:
//   • liệt kê tenant dưới `runWithTenant(null)` — đây là thao tác hệ thống,
//     không phải đọc dữ liệu của tenant nào; bảng `tenants` cũng có RLS
//     (`id = app_current_tenant`);
//   • bảng có `tenant_id` được đếm/xoá **theo từng tenant** trong
//     `runWithTenant(tenantId)` và câu lệnh vẫn khoá `tenant_id` tường minh;
//   • bảng phiên toàn cục (`auth_refresh_tokens`, `auth_revoked_jti`) cũng bị
//     RLS lọc qua `users.tenant_id`, nên đếm/xoá dưới `runWithTenant(null)`.
// Sàn 1 ngày và `RETENTION_MIN_ROWS` không đổi; sàn so với tổng toàn cục để
// không phụ thuộc tenant nào đang gọi.
// `scopeTenantId`: null = toàn hệ thống (cron). Route HTTP truyền tenant của
// người gọi — admin một tenant không được dọn/xoá audit của tenant khác.
export async function runRetention(scopeTenantId = null) {
  const db = getDb();
  const floor = retentionMinRows();
  const tenantIds = scopeTenantId == null
    ? (await runWithTenant(null, () =>
        db.prepare('SELECT id FROM tenants ORDER BY id').allAsync())).map((r) => Number(r.id))
    : [Number(scopeTenantId)];
  const results = [];
  for (const target of TARGETS) {
    if (target.enabled && !target.enabled()) continue;
    const keep = target.arg();
    const tenantScoped = TENANT_SCOPED.has(target.table);
    let total = 0;
    if (tenantScoped) {
      for (const tenantId of tenantIds) {
        const row = await runWithTenant(tenantId, () => db.prepare(
          `SELECT count(*)::int AS n FROM ${target.table} WHERE tenant_id = ?`).getAsync(tenantId));
        total += row?.n ?? 0;
      }
    } else {
      total = (await runWithTenant(null, () =>
        db.prepare(`SELECT count(*)::int AS n FROM ${target.table}`).getAsync()))?.n ?? 0;
    }
    if (total < floor) {
      results.push({ table: target.table, deleted: 0, total, skipped: `dưới ngưỡng ${floor} dòng (giữ nguyên cho dữ liệu thử nghiệm/UAT)` });
      continue;
    }
    let deleted = 0;
    if (tenantScoped) {
      for (const tenantId of tenantIds) {
        // One statement: DELETE inside a CTE so the count and the delete cannot
        // disagree, and the wrapper's auto-LIMIT stays out of the way.
        const gone = await runWithTenant(tenantId, () => db.prepare(
          `WITH deleted AS (DELETE FROM ${target.table} WHERE tenant_id = ? AND ${target.where} RETURNING 1)
           SELECT count(*)::int AS n FROM deleted`
        ).getAsync(tenantId, keep));
        deleted += gone?.n ?? 0;
      }
    } else {
      const gone = await runWithTenant(null, () => db.prepare(
        `WITH deleted AS (DELETE FROM ${target.table} WHERE ${target.where} RETURNING 1)
         SELECT count(*)::int AS n FROM deleted`
      ).getAsync(keep));
      deleted = gone?.n ?? 0;
    }
    results.push({ table: target.table, deleted, total, describe: target.describe(keep) });
  }
  return { ran_at: new Date().toISOString(), min_rows: floor, results };
}
