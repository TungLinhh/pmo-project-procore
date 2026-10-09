// T03: immutable target cho owner/app/backup/psql — không còn mặc định
// pmo/5433/3000 nào. Mọi I/O resolve guard trước; PG chỉ là dữ liệu tường
// minh (không dùng để I/O trực tiếp).
import { execFileSync } from 'node:child_process';
import { resolveTestTarget, buildPsqlArgv } from './test-target.mjs';

// Dữ liệu tương thích import cũ — NHƯNG không còn giá trị mặc định: thiếu là
// chuỗi rỗng (không bao giờ suy ra pmo/5433). Mọi lệnh psql/HTTP đều resolve
// guard từ env tường minh trước khi I/O, nên object này không mở cửa ghi nào.
export const PG = Object.freeze({
  host: process.env.PGHOST || '',
  port: process.env.PGPORT || '',
  user: process.env.PGUSER || '',
  password: process.env.PGPASSWORD || '',
  database: process.env.PGDATABASE || '',
});

export function psqlQuery(sql, { tuplesOnly = true } = {}) {
  const target = resolveTestTarget(process.env);
  const { bin, argv } = buildPsqlArgv(target, sql, { tuplesOnly });
  return execFileSync(bin, argv, {
    env: { ...process.env, PGPASSWORD: target.password || process.env.PGPASSWORD || '' },
    encoding: 'utf8',
  }).trim();
}

export function apiBase() {
  return resolveTestTarget(process.env).httpBase;
}

/**
 * `psql` chạy bằng **superuser** — cần cho `CREATE/DROP DATABASE`.
 *
 * Ghi đè bằng `PGUSER_ADMIN` (+ `PGHOST_ADMIN` / `PGPORT_ADMIN`), hoặc bỏ trống
 * `PGUSER_ADMIN` để dùng tên đăng nhập hệ điều hành qua socket cục bộ.
 *
 * Guard: resolve target trước (kênh admin lệch cluster là ném, chưa chạm DB),
 * rồi mới execFile vào maintenance db trên ĐÚNG cluster target.
 */
export function adminPsql(sql, { db = 'postgres' } = {}) {
  const target = resolveTestTarget(process.env);
  const user = process.env.PGUSER_ADMIN
    || process.env.USER
    || process.env.LOGNAME
    || 'postgres';
  const bin = process.env.PSQL_BIN || 'psql';
  const pass = process.env.PGPASSWORD_ADMIN || process.env.PGPASSWORD || target.password || '';
  return execFileSync(bin, [
    '-h', target.adminHost,
    '-p', target.adminPort,
    '-U', user,
    '-d', db,
    '-v', 'ON_ERROR_STOP=1',
    '-t', '-A',
    '-c', String(sql),
  ], {
    env: { ...process.env, PGPASSWORD: pass },
    encoding: 'utf8',
  }).trim();
}
