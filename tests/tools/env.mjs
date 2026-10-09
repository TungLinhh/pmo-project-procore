// Shared test env — MỌI I/O qua guard tests/tools/test-target.mjs trước.
// Không mặc định pmo/5433/3000: thiếu hoặc lệch target là ném ngay, không chạm DB.
// Không đọc .env. Không shell: psql chạy bằng execFile argv nên $, backtick,
// quote trong SQL không bao giờ được diễn giải.
import { execFileSync } from 'node:child_process';
import { resolveTestTarget, buildPsqlArgv } from './test-target.mjs';

// Giữ export PG cho tương thích import cũ, nhưng MỌI lệnh psql/HTTP đều resolve
// guard từ env tường minh trước khi I/O. T03 sẽ dọn nốt defaults ở đây và lib.mjs.
export const PG = {
  host: process.env.PGHOST || '127.0.0.1',
  port: process.env.PGPORT || '5433',
  user: process.env.PGUSER || 'pmo_user',
  password: process.env.PGPASSWORD || 'pmo_dev_pwd',
  database: process.env.PGDATABASE || 'pmo',
};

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
