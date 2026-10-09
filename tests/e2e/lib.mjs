// Shared E2E helpers — new tests import from here instead of reinventing
// login/fetch/psql. Rules: no absolute paths (use ROOT), no hardcoded ports
// or databases — BASE/PG resolve từ guard tường minh ngay khi import (thiếu
// hoặc trỏ pmo/:3000 là ném trước mọi I/O). Throwaway rows must be cleaned.
//   import { api, loginAs, psql, ok, summary } from '../e2e/lib.mjs';
import { psqlQuery, apiBase } from '../tools/env.mjs';
import { resolveTestTarget } from '../tools/test-target.mjs';

export const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');

// Immutable target: resolve MỘT lần khi import, freeze. Không mặc định, không
// kế thừa lén — env thiếu/lệch là import ném ngay, chưa chạm DB/HTTP.
const __target = resolveTestTarget(process.env);
export const BASE = __target.httpBase;
export const PG = Object.freeze({
  host: __target.host,
  port: __target.port,
  user: __target.user,
  password: __target.password,
});

let pass = 0, fail = 0;
export const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); cond ? pass++ : fail++; };
export const summary = () => {
  console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
  process.exit(fail ? 1 : 0);
};

export async function api(path, opts = {}) {
  const r = await fetch(apiBase() + path, opts);
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

export const loginAs = async (email) => (await api('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: 'admin123' }),
})).data?.token;

export const auth = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
export const J = (token, body) => ({ headers: auth(token), body: JSON.stringify(body) });

// psql against the target database via env-driven client (PGHOST/PGPORT/
// PGUSER/PGPASSWORD/PGDATABASE/PSQL_BIN). Guard tường minh trước mọi lệnh.
export const psql = (sql) => psqlQuery(sql).split('\n')[0];

/**
 * Chờ server con thực sự **READY** (DB + migration xong), thay cho `sleep(3500)`
 * cố định và thay cho chờ liveness-only.
 *
 * Vì sao cần: **52 bài** dùng `await new Promise(r => setTimeout(r, 3500))` ngay sau khi
 * spawn `backend/src/index.js`. Ba giây rưỡi là đủ khi máy rảnh, nhưng khi cả bộ 142
 * bài chạy tuần tự thì server mới có thể cần hơn — và bài đỏ với
 * `TypeError: fetch failed / ConnectTimeoutError` trông **giống hỏng sản phẩm** nhưng
 * hoàn toàn là bẫp thời gian. Đo 2026-09-28: `nested-departments.mjs` đỏ đúng kiểu đó
 * (spawn xong 15s sau vẫn không kết nối được ở cổng 3120), trong khi chạy riêng thì xanh.
 *
 * Chờ `/api/ready`, không chờ `/api/health`: `health` là liveness-only, process
 * nào chiếm cổng cũng trả 200 — kể cả server cũ với DB khác. Chỉ `ready` mới
 * chứng minh đúng server + đúng DB đã sẵn sàng. Hết giờ mà liveness ok nhưng
 * readiness vẫn 503/degraded thì lỗi nêu rõ, không chung chung.
 *
 * @param {string} base ví dụ `http://127.0.0.1:3120`
 * @param {number} [timeoutMs] trần chờ; hết giờ thì **ném** kèm liveness + readiness cuối
 * @param {number} [stepMs] bước nhảy giữa hai lần dò
 */
export async function waitForServer(base, timeoutMs = 45_000, stepMs = 250) {
  let u;
  try {
    u = new URL(base);
  } catch {
    throw new Error(`waitForServer: base không phải URL hợp lệ: ${base}`);
  }
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1' || u.hostname === '::ffff:127.0.0.1';
  if (!loopback) throw new Error(`waitForServer từ chối host ${u.hostname} (chỉ loopback, chống attach server lạ)`);
  if (!u.port) throw new Error(`waitForServer cần cổng tường minh: ${base}`);
  if (u.port === '3000') throw new Error('waitForServer từ chối cổng 3000 (cổng vận hành — dùng cổng scratch riêng)');
  const deadline = Date.now() + timeoutMs;
  let liveOk = false, lastReady = 'chưa gọi được /api/ready';
  while (Date.now() < deadline) {
    try {
      const h = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(4000) });
      if (h.ok) liveOk = true;
    } catch {}
    try {
      const r = await fetch(`${base}/api/ready`, { signal: AbortSignal.timeout(4000) });
      if (r.ok) return true;
      let body = '';
      try { body = (await r.text()).slice(0, 300); } catch {}
      lastReady = `HTTP ${r.status} ${body}`;
    } catch (e) {
      lastReady = `fetch failed: ${e.message}`;
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(
    `server ${base} không READY trong ${Math.round(timeoutMs / 1000)}s ` +
    `(liveness /api/health: ${liveOk ? 'ok' : 'fail'}; readiness cuối: ${lastReady}). ` +
    `Liveness ok mà readiness 503/degraded = DB/migration của server đó chưa xong — ` +
    `không dùng health để kết luận sẵn sàng, xem sweepStrayServers() trong scripts/run-all-e2e.mjs.`,
  );
}
