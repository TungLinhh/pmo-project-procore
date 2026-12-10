import '../tools/require-test-target.mjs';
// P3-2: migration ledger — each drizzle/*.sql applies once, checksum-verified.
// 1. scratch DB: init records every file in schema_migrations.
// 2. re-run: exit 0, ledger unchanged (idempotent).
// 3. tampered ledger checksum → init exits non-zero (drift detected).
// 4. pre-ledger adoption: schema exists + empty ledger → adopt without re-run.
// Run: node tests/e2e/p3-ledger.mjs
import { adminPsql } from '../tools/env.mjs';
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { orderedMigrationFiles } from '../../backend/src/db/migrate.js';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const PG = {
  host: process.env.PGHOST || '127.0.0.1',
  port: process.env.PGPORT || '5433',
  user: process.env.PGUSER || 'pmo_user',
  password: process.env.PGPASSWORD || 'pmo_dev_pwd',
};
const DBNAME = 'pmo_ledgertest';
const FRESH_URL = `postgresql://${PG.user}:${PG.password}@${PG.host}:${PG.port}/${DBNAME}`;
const PSQL = `PGPASSWORD=${PG.password} psql -h ${PG.host} -p ${PG.port} -U ${PG.user}`;
const psqlDb = (db, sql) => execSync(`${PSQL} -d ${db} -t -A -c "${sql.replace(/"/g, '\\"')}"`, { encoding: 'utf8' }).trim();
const superpsql = (sql) => execSync(`${SUPERPSQL} -d postgres -c "${sql}"`, { encoding: 'utf8' });
const runInit = (extra = {}) =>
  execSync('node backend/src/db/init.js', { encoding: 'utf8', env: { ...process.env, DATABASE_URL: FRESH_URL, ...extra }, timeout: 180000 });

adminPsql(`DROP DATABASE IF EXISTS ${DBNAME};`);
adminPsql(`CREATE DATABASE ${DBNAME} OWNER ${PG.user};`);

// 1. first run records every file
try {
  runInit();
  ok(true, 'init run #1 exit 0 on empty DB');
} catch (e) { ok(false, `init run #1: ${String((e.stdout || '') + (e.stderr || '')).slice(-300)}`); }
const fileCount = Number(execSync('ls backend/drizzle/*.sql | wc -l', { encoding: 'utf8' }).trim());
const ledgerCount = Number(psqlDb(DBNAME, 'SELECT COUNT(*) FROM schema_migrations;'));
ok(ledgerCount === fileCount && ledgerCount > 0, `ledger holds every file (${ledgerCount}/${fileCount})`);

if (!failures) {
  // 2. re-run is a no-op
  try {
    const out = runInit();
    ok(/0 applied/.test(out), 'init run #2 applies 0 (idempotent)');
  } catch (e) { ok(false, `init run #2: ${e.message.slice(0, 200)}`); }
  ok(psqlDb(DBNAME, 'SELECT COUNT(*) FROM schema_migrations;') === String(fileCount), 'ledger unchanged after re-run');

  // 3. tampered checksum → refuse to boot
  const victim = psqlDb(DBNAME, 'SELECT filename FROM schema_migrations ORDER BY filename LIMIT 1;');
  psqlDb(DBNAME, `UPDATE schema_migrations SET checksum = 'tampered' WHERE filename = '${victim}';`);
  let drifted = false;
  try { runInit(); } catch { drifted = true; }
  ok(drifted, `drift detected for ${victim} (non-zero exit)`);

  // 4. pre-ledger adoption: schema present + ledger wiped → adopt, no re-run
  psqlDb(DBNAME, 'DELETE FROM schema_migrations;');
  try {
    const out = runInit();
    ok(/Adopted/.test(out), 'pre-ledger schema adopted without re-running');
  } catch (e) { ok(false, `adoption run: ${e.message.slice(0, 200)}`); }
  ok(psqlDb(DBNAME, 'SELECT COUNT(*) FROM schema_migrations;') === String(fileCount), 'ledger refilled by adoption');

  // 5. Adoption KHÔNG được ghi ledger mù khi schema cũ hơn danh sách file:
  // thiếu canary của migration cuối ⇒ phải từ chối kèm hướng dẫn.
  //
  // 5a. Canary phải luôn trỏ migration MỚI NHẤT. Thêm migration mà quên cập nhật
  // ADOPTION_CANARY thì adoption sẽ đánh dấu file chưa chạy là "đã chạy". Đọc
  // `describe` từ nguồn thay vì export thêm từ migrate.js: canary là chi tiết
  // nội bộ, không nên nới API production chỉ để test đọc được.
  const migrateSource = readFileSync(new URL('../../backend/src/db/migrate.js', import.meta.url), 'utf8');
  const canaryDescribe = migrateSource.match(/const ADOPTION_CANARY\s*=\s*\{[\s\S]*?describe:\s*'([^']*)'/)?.[1] || '';
  const latestMigration = orderedMigrationFiles(
    readdirSync(new URL('../../backend/drizzle', import.meta.url)).filter((f) => f.endsWith('.sql')),
  ).at(-1);
  ok(canaryDescribe.includes(latestMigration),
    `ADOPTION_CANARY trỏ migration mới nhất (describe="${canaryDescribe}", latest=${latestMigration})`);

  // 5b. Tái hiện "DB cũ hơn danh sách file" đúng ca thật: DB đã chạy tới 9999bx
  // nhưng chưa có 9999by ⇒ payments.paid_at vẫn là timestamp không múi giờ.
  // (Đổi ngược đúng kiểu cột của migration cuối; schema hỏng hẳn thì không phải
  // ca này.)
  psqlDb(DBNAME, "ALTER TABLE payments ALTER COLUMN paid_at TYPE timestamp USING paid_at AT TIME ZONE 'UTC';");
  psqlDb(DBNAME, 'DELETE FROM schema_migrations;');
  let refused = '';
  try { runInit(); } catch (e) { refused = `${e.stdout || ''}${e.stderr || ''}`; }
  ok(/ALLOW_LEDGER_ADOPTION/.test(refused),
    `adoption từ chối khi thiếu canary (${refused.split('\n').filter((l) => /canary|ALLOW/.test(l)).join(' ').slice(0, 160) || 'không ném'})`);
  ok(psqlDb(DBNAME, 'SELECT COUNT(*) FROM schema_migrations;') === '0', 'ledger không được ghi khi adoption bị từ chối');
  try {
    const out = runInit({ ALLOW_LEDGER_ADOPTION: '1' });
    ok(/Adopted/.test(out), 'adoption chạy khi có cờ ALLOW_LEDGER_ADOPTION=1 tường minh');
  } catch (e) { ok(false, `adoption với cờ: ${e.message.slice(0, 200)}`); }

  // 6. Migration 9999xx chưa có rank trong chuỗi phải bị từ chối: trước đây
  // rank mặc định 0 làm file MỚI chạy trước cả migration nền 0000_*.
  let unrankedMsg = '';
  try { orderedMigrationFiles(['0000_naive_nick_fury.sql', '9999zz_fake.sql']); } catch (e) { unrankedMsg = e.message; }
  ok(/9999zz_fake\.sql/.test(unrankedMsg),
    `9999zz chưa rank bị từ chối kèm tên file (${unrankedMsg.slice(0, 160) || 'không ném'})`);
  const based = orderedMigrationFiles(['9999_add_issues_table.sql', '0000_naive_nick_fury.sql']);
  ok(based[0] === '0000_naive_nick_fury.sql', `0000_* vẫn rank 0 đứng đầu (${based.join(', ')})`);
}

adminPsql(`DROP DATABASE IF EXISTS ${DBNAME};`);
ok(true, 'scratch database dropped');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
