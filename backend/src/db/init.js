// Database initialization — PG only. OWNER pool throughout: migrations, DDL
// indexes, setval resync and seeds all need ownership. Request traffic never
// touches this pool (see db/index.js getDb vs getOwnerDb).
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getOwnerDb, closeDb } from './index.js';
import { runMigrations } from './migrate.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const db = getOwnerDb();

console.log('Initializing PostgreSQL database...');

// Apply migrations (ledger: each file once, checksum-verified)
const drizzleDir = join(__dirname, '..', '..', 'drizzle');
try {
  const { ran, skipped, total } = await runMigrations(db, drizzleDir);
  console.log(`✓ Migrations: ${ran} applied, ${skipped} already applied (${total} files)`);
} catch (e) {
  console.error(`❌ Migration FAILED — aborting init: ${e.message}`);
  await closeDb();
  process.exit(1);
}

// App role password (Wave 2 A1): set from env every boot so rotation = restart.
// AFTER migrations — fresh DBs only gain the role from 9999h. Dev default
// matches buildAppDatabaseUrl(); production MUST set APP_DB_PASSWORD.
try {
  const appPass = process.env.APP_DB_PASSWORD || 'pmo_app_dev_pwd';
  await db.exec(`ALTER ROLE pmo_app WITH LOGIN PASSWORD '${appPass.replace(/'/g, "''")}'`);
  console.log('✓ App role password ensured');
} catch (e) {
  console.error(`❌ App role password FAILED (needs 9999h applied): ${e.message}`);
  await closeDb();
  process.exit(1);
}

  // ── Cấp quyền đọc cho `pmo_backup` TRÊN MỌI BẢNG, sau mỗi lần migrate ───────────
  // Vì sao phải ở đây, mà không chỉ dựa vào `ALTER DEFAULT PRIVILEGES`:
  // default privileges chỉ phủ object tạo **sau** nó **bởi đúng role đã đặt**. Migration
  // của dự án chạy bằng `pmo_user` (owner), còn `00-backup-role.sh` thường chạy bằng
  // `vutun` ⇒ bảng mới tạo bởi `pmo_user` **không** được phủ. Đo 2026-09-30: thêm bảng
  // `demo_date_rebase` xong thì `POST /api/admin/backups/run` trả 500 với
  // `permission denied for table demo_date_rebase` — tức **sao lưu hỏng đúng lúc thêm
  // bảng mới**, đúng thứ `00-backup-role.sh` đã cảnh báo bằng comment nhưng không chặn
  // được. `pg_dump` dừng ở bảng đầu tiên không đọc được.
  //
  // Nên: sau migrate, cấp lại cho toàn bảng. Rẻ, và tự phục hồi ở lần boot sau — bài
  // kiểm `tests/e2e/backup.mjs` bắt được hồi quy này, không phải may mắn.
  try {
    const hasBackupRole = await db.prepare(`SELECT 1 AS ok FROM pg_roles WHERE rolname = 'pmo_backup'`).getAsync();
    if (hasBackupRole?.ok) {
      await db.exec('GRANT SELECT ON ALL TABLES IN SCHEMA public TO pmo_backup');
      await db.exec('GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup');
      console.log('✓ pmo_backup: granted SELECT on all tables/sequences (backup-safe)');
    } else {
      // Không phải lỗi: máy dev không cài role sao lưu. Nhắc để không ai tưởng sao lưu
      // chạy được khi thực tế không có role nào đọc.
      console.log('· pmo_backup chưa có — bỏ qua (xem deploy/production/00-backup-role.sh)');
    }
  } catch (e) {
    // Không được làm hỏng boot vì việc cấp quyền sao lưu thất bại; chỉ cảnh báo.
    console.error(`⚠ cấp quyền pmo_backup thất bại: ${e.message}`);
  }

// Create unique indexes required by db.upsert() in ingestors
const requiredIndexes = [
  { name: 'business_process_steps_process_ord_uq', table: 'business_process_steps', cols: ['process_id', 'ordinal'] },
  { name: 'construction_schedule_items_uq', table: 'construction_schedule_items', cols: ['project_id', 'zone_id', 'source_sheet', 'level_roman', 'level_arabic', 'sublevel', 'ordinal'] },
  { name: 'subcontractors_tenant_name_uq', table: 'subcontractors', cols: ['tenant_id', 'name'] },
  { name: 'suppliers_tenant_name_uq', table: 'suppliers', cols: ['tenant_id', 'name'] },
  { name: 'materials_project_zone_code_uq', table: 'materials', cols: ['project_id', 'zone_id', 'material_code'] },
  { name: 'generic_sheets_uq', table: 'generic_sheets', cols: ['project_id', 'doc_type', 'source_sheet', 'ordinal'] },
  // Partial: a CLOSED report keeps its day free so the user can file a new one
  // (see 9999bv). Without the WHERE clause this repair would recreate the full
  // index and re-block the day.
  { name: 'daily_reports_project_date_uq', table: 'daily_reports', cols: ['project_id', 'report_date'], where: "status <> 'CLOSED'" },
];
for (const idx of requiredIndexes) {
  const where = idx.where ? ` WHERE ${idx.where}` : '';
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${idx.name} ON ${idx.table} (${idx.cols.join(', ')})${where}`);
}
console.log(`✓ Ensured ${requiredIndexes.length} unique indexes for upsert()`);
// Offline outbox dedupe (Wave 2 B1): one PENDING row per (user, client_id).
// Resolved rows keep history (same client_id may recur after resolve).
await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS offline_sync_queue_user_client_uq
  ON offline_sync_queue (user_id, client_id) WHERE status = 'PENDING'`);

// ── Bootstrap: một tenant + một admin, KHÔNG dữ liệu mẫu ─────────────────────
// Sản phẩm không ship dự án/lịch/bản vẽ/nhà thầu/công nhân mẫu. Sau bước này app
// mở ra trạng thái rỗng và mời người dùng tạo dự án đầu tiên. Mọi dữ liệu nghiệp
// vụ do nhân viên nhập qua UI/API.
//
// Cấu hình:
//   TENANT_CODE / TENANT_NAME  — mặc định 'hbg' / 'Công ty Xây dựng'
//   ADMIN_EMAIL / ADMIN_NAME   — mặc định 'admin@hbg.com' / 'Quản trị viên'
//   ADMIN_INITIAL_PASSWORD     — bắt buộc khi NODE_ENV=production (>=12 ký tự)
//   ALLOW_DEV_PASSWORD=1       — cho phép mật khẩu dev ngoài production
//
// Idempotent: chạy lại chỉ tạo phần còn thiếu; không ghi đè mật khẩu đã đổi.
const tenantCode = String(process.env.TENANT_CODE || 'hbg').trim();
const tenantName = String(process.env.TENANT_NAME || 'Công ty Xây dựng').trim();
const adminEmail = String(process.env.ADMIN_EMAIL || 'admin@hbg.com').trim().toLowerCase();
const adminName = String(process.env.ADMIN_NAME || 'Quản trị viên').trim();

const tenantRow = await db.prepare('SELECT id FROM tenants WHERE code = ?').getAsync(tenantCode);
let tenantId;
if (!tenantRow) {
  const result = await db.prepare('INSERT INTO tenants (code, name) VALUES (?, ?)').runAsync(tenantCode, tenantName);
  tenantId = Number(result.lastInsertRowid);
  console.log(`✓ Tenant '${tenantCode}' created (id=${tenantId})`);
} else {
  tenantId = tenantRow.id;
  console.log(`✓ Tenant '${tenantCode}' exists (id=${tenantId})`);
}

const adminRow = await db.prepare('SELECT id FROM users WHERE tenant_id = ? AND email = ?').getAsync(tenantId, adminEmail);
if (!adminRow) {
  await db.prepare('INSERT INTO users (tenant_id, email, name, role, is_ceo) VALUES (?, ?, ?, ?, ?)')
    .runAsync(tenantId, adminEmail, adminName, 'admin', false);
  console.log(`✓ Admin '${adminEmail}' created`);
}

// Mật khẩu đầu tiên: production bắt buộc ADMIN_INITIAL_PASSWORD >= 12 ký tự.
// Dev/test dùng 'admin123' để `npm run dev` và bộ e2e chạy được; đây là mật khẩu
// của **một** tài khoản bootstrap, không phải persona dùng chung.
const { default: bcrypt } = await import('bcryptjs');
const adminUnset = await db.prepare(
  'SELECT id FROM users WHERE tenant_id = ? AND email = ? AND password_hash IS NULL'
).getAsync(tenantId, adminEmail);
if (adminUnset) {
  const isProd = process.env.NODE_ENV === 'production' && process.env.ALLOW_DEV_PASSWORD !== '1';
  const initialPassword = String(process.env.ADMIN_INITIAL_PASSWORD || (isProd ? '' : 'admin123'));
  if (isProd && initialPassword.length < 12) {
    throw new Error('ADMIN_INITIAL_PASSWORD (>=12 characters) is required for the first production admin login');
  }
  const hash = await bcrypt.hash(initialPassword, isProd ? 12 : 10);
  await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').runAsync(hash, adminUnset.id);
  console.log(isProd ? '✓ Initial production admin password set' : '✓ Dev admin password set');
}

const unsetOthers = await db.prepare(
  'SELECT COUNT(*) AS c FROM users WHERE tenant_id = ? AND password_hash IS NULL AND email <> ?'
).getAsync(tenantId, adminEmail);
if (Number(unsetOthers?.c || 0) > 0) {
  console.warn(`⚠ ${unsetOthers.c} user(s) have no password_hash; provision credentials before login`);
}

// Không seed dự án, zone, nhà thầu, tổ, công nhân, phòng ban hay route AI.
// Người dùng tạo dự án đầu tiên qua UI/API; admin cấu hình phòng ban, nhà thầu và
// nhà cung cấp sau khi đăng nhập. Không có dữ liệu mẫu nào được tạo.
console.log('✓ No project/master data seeded (empty tenant ready for real input)');

// One-time sequence resync: external imports with explicit ids can leave
// `<table>_id_seq` **behind** `MAX(id)`. Chỉ vậy thì `setval(MAX(id))` là đúng.
//
// **Nhưng `setval(MAX(id))` cũng cuộn sequence LÙI khi `MAX(id)` nhỏ hơn `last_value`**,
// và đó là mất an toàn dữ liệu thật, không chỉ là bẩn test. Đo 2026-09-29: chạy
// `init.js` khi bảng đang ở `MAX(id)=28` còn sequence ở 67 ⇒ sequence rơi về **28**,
// tức **39 id sẽ được cấp lại**. Mà `audit_log` **cố ý không có** khoá ngoại tới bảng
// nghiệp vụ (audit phải sống sót cùng resource) ⇒ dòng audit cũ vẫn trỏ tới những id đó.
// Hậu quả: "cho tôi xem chuyện gì đã xảy ra với hợp đồng 358" trở nên **mơ hồ** — dòng
// `CREATE` có thể nói về hợp đồng đã xoá từ lâu, hoặc về cái mới. Lịch sử kiểm toán
// mất khả năng truy vết.
//
// Nên: chỉ **đẩy lên**, không bao giờ cuộn lùi. Bảng rỗng thì **không đụng** sequence —
// sequence mới vốn đã cho id đầu tiên = 1, và `setval(…, 0|1, true)` sẽ làm id đầu
// tiên nhảy sang 2 (đúng cái lỗi mà comment cũ cảnh báo cho seeded tenant id=1).
const seqTables = await db.prepare(
  `SELECT t.tablename FROM pg_tables t
   JOIN information_schema.columns c ON c.table_name = t.tablename
     AND c.table_schema = 'public' AND c.column_name = 'id'
   WHERE t.schemaname = 'public'`
).allAsync();

// `audit_log.resource_type` dùng cả số ít lẫn số nhiều, và không phải lúc nào cũng
// trùng tên bảng: `vendors` <-> `vendor`/`vendors`, `ai_drafts` <-> `ai_draft`,
// `construction_schedule_items` <-> `construction_schedule_item`. Nên thử **cả hai**
// dạng. Dạng nào không khớp thì không sao — mốc `MAX(id)` của bảng vẫn giữ cho đúng.
const singular = (name) => (
  /ies$/.test(name) ? `${name.slice(0, -3)}y`
    : /(ss|sh|ch|x)es$/.test(name) ? name.slice(0, -2)
      : /s$/.test(name) ? name.slice(0, -1)
        : name
);
const literal = (v) => `'${String(v).replace(/'/g, "''")}'`;

let seqAdvanced = 0;
let seqLeftAlone = 0;
for (const { tablename } of seqTables) {
  try {
    // `HAVING` = bỏ qua bảng rỗng **mà lịch sử chưa từng thấy**. Bảng rỗng nhưng
    // `audit_log` đã trỏ tới id 1..3 thì vẫn phải nâng: nếu không, `nextval` sẽ cấp lại
    // id 2 và dòng `CREATE` cũ sẽ "trỏ đúng" vào dòng mới — đúng cái mơ hồ cần tránh.
    // Bảng rỗng hoàn toàn mới thì để nguyên sequence, vì `setval(…, 0|1, true)` sẽ làm
    // id đầu tiên nhảy sang 2 (đúng lỗi mà comment gốc cảnh báo cho tenant seed id=1).
    // `GREATEST(...)` với `is_called = true` => `nextval` trả `giá trị + 1`, nên luôn lớn
    // hơn **cả ba** mốc: `last_value`, `MAX(id)` của bảng, và mốc cao nhất mà `audit_log`
    // từng thấy. Mốc cuối chính là thứ chặn việc `nextval` cấp lại một id mà lịch sử
    // kiểm toán đã ghi tới — và `MAX(id)` không đủ, vì dòng đó đã bị xoá khỏi bảng.
    const r = await db.prepare(
      `SELECT setval(pg_get_serial_sequence('"${tablename}"', 'id'),
         GREATEST(
           (SELECT last_value FROM "${tablename}_id_seq"),
           (SELECT MAX(id) FROM "${tablename}"),
           (SELECT COALESCE(MAX(resource_id), 0) FROM audit_log
              WHERE resource_type IN (${[tablename, singular(tablename)].map(literal).join(', ')}))
         ), true) AS v
       FROM (SELECT 1) one
       HAVING (SELECT MAX(id) FROM "${tablename}") IS NOT NULL
           OR (SELECT COALESCE(MAX(resource_id), 0) FROM audit_log
                WHERE resource_type IN (${[tablename, singular(tablename)].map(literal).join(', ')})) > 0`
    ).getAsync();
    if (r?.v != null) seqAdvanced += 1; else seqLeftAlone += 1;
  } catch { /* no serial sequence on id (e.g. ledger PK) — ignore */ }
}
console.log(`✓ Sequences: ${seqAdvanced} advanced (không bao giờ cuộn lùi, có tính mốc audit_log), ${seqLeftAlone} bảng rỗng — giữ nguyên`);

await closeDb();
console.log(`\n✅ Database ready`);
