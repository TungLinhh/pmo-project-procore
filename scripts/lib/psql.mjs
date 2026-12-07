import './require-operation-target.mjs';
// Chạy `psql` với **đúng** cấu hình kết nối mà ứng dụng đang dùng.
//
// ── Vì sao không ghim `-h/-p/-U/-d` trong từng script ───────────────────────────────
// Bản đầu `load-demo-seed.mjs` và `export-demo-seed.mjs` ghim cứng
// `-d pmo -U pmo_user -p 5433`. Người review đặt tên DB khác (rất dễ — `DB_NAME=...`)
// thì hai script đó trỏ vào database khác với app, và lỗi hiện ra là "0 hạng mục" chứ
// không phải "sai database" ⇒ rất khó chẩn đoán.
//
// Nên: lấy cấu hình từ chính `buildDatabaseUrl()` của app, rồi truyền cho `psql`.
// `DATABASE_URL` và `DB_*` vẫn ưu tiên đúng như lúc chạy server.
import { execFileSync } from 'node:child_process';
import { buildDatabaseUrl } from '../../backend/src/db/index.js';

/** Phân tích `buildDatabaseUrl()` thành tham số cho `psql`. */
export function psqlArgs(extra = []) {
  const url = new URL(buildDatabaseUrl());
  const args = [
    '-h', decodeURIComponent(url.hostname),
    '-p', url.port || '5432',
    '-U', decodeURIComponent(url.username || ''),
    '-d', decodeURIComponent(url.pathname.replace(/^\//, '')),
    ...extra,
  ];
  const password = decodeURIComponent(url.password || '');
  return { args, password };
}

/** `psql` chạy một câu lệnh, trả về stdout. */
export function psqlQuery(sql, extra = []) {
  const { args, password } = psqlArgs(['-t', '-A', '-c', sql]);
  return execFileSync('psql', args, {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: password },
    maxBuffer: 64 * 1024 * 1024,
  });
}
