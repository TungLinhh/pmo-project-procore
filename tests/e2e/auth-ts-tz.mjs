// Auth timestamps vs. the DB session timezone (P1).
//
// auth_refresh_tokens.expires_at and auth_revoked_jti.expires_at are TIMESTAMP
// WITHOUT time zone (backend/drizzle/9992_auth_session.sql). Code used to write
// a JS `toISOString()` value (UTC wall-clock) into them while every comparison
// (`expires_at > now()`, `expires_at < now()`) runs in the DB session's frame.
// In a +07 session every row therefore looked 7 hours older: refresh tokens
// were purged early and a revoked jti was deleted right away, so the revoked
// access token worked again.
//
// This test deliberately runs Node AND the database sessions in
// Asia/Ho_Chi_Minh so that mismatch is visible. It must be RED on the buggy
// HEAD and green once timestamps are written in the DB's own frame.
process.env.TZ = 'Asia/Ho_Chi_Minh';

const { scratch } = await import('./support/scratch.mjs');

const ACCESS_TTL_SEC = 5;          // short TTL: denylist row must outlive the check
const REFRESH_TTL_DAYS = 30;       // default REFRESH_TTL_DAYS
const TZ = 'Asia/Ho_Chi_Minh';

let failures = 0;
const ok = (cond, msg, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}${detail ? ` (${detail})` : ''}`);
  if (!cond) failures++;
};

// scratch({fixture:true}) seeds via tests/tools/fixture-data.mjs
// (seedTestAccounts + seedTestProject) on a private scratch database.
const s = await scratch({ port: 3537, fixture: true });
let client;
try {
  // The deployment zone is applied to the DATABASE, so every connection opened
  // afterwards (the server spawned by s.start(), and `client` below) uses it.
  // The server must run in +07 for this test to reproduce the reported bug.
  await s.db.query(`ALTER DATABASE "${s.name}" SET timezone = '${TZ}'`);
  client = await s.db.connect();
  await client.query(`SET TIME ZONE '${TZ}'`);
  const dbTz = (await client.query('SHOW timezone')).rows[0].TimeZone;
  ok(dbTz === TZ, `phiên DB chạy ở ${TZ}`, dbTz);

  await s.start({ ACCESS_TTL_SEC: String(ACCESS_TTL_SEC) });

  const api = async (path, opts = {}) => {
    const r = await fetch(s.base + path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const login = (email) => api('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email, password: 'admin123' }),
  });
  const me = (token) => api('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  const jtiOf = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).jti;

  // ── 1. refresh token expires_at ≈ configured TTL, not TTL − 7h ────────────
  const l1 = await login('admin@hbg.com');
  ok(l1.status === 200 && !!l1.data.refresh_token, 'login cấp refresh token', `HTTP ${l1.status}`);
  const r1 = await api('/api/auth/refresh', {
    method: 'POST', body: JSON.stringify({ refresh_token: l1.data.refresh_token }),
  });
  ok(r1.status === 200 && !!r1.data.refresh_token, 'refresh xoay token', `HTTP ${r1.status}`);
  const row1 = (await client.query(
    `SELECT EXTRACT(EPOCH FROM (expires_at - now()))::float8 AS delta
     FROM auth_refresh_tokens ORDER BY id DESC LIMIT 1`,
  )).rows[0];
  const expected = REFRESH_TTL_DAYS * 86400;
  ok(row1 && Math.abs(row1.delta - expected) <= 120,
    `refresh expires_at - now() ≈ ${expected}s (sai số ≤ 120s)`,
    row1 ? `được ${Math.round(row1.delta)}s, lệch ${Math.round(row1.delta - expected)}s` : 'không có dòng nào');

  // ── 2. revoked jti stays in the denylist for its real remaining TTL ───────
  const l2 = await login('admin@hbg.com');
  const tok2 = l2.data.token;
  const jti2 = jtiOf(tok2);
  ok((await me(tok2)).status === 200, 'access token dùng được trước khi thu hồi');
  const lo = await api('/api/auth/logout', {
    method: 'POST', headers: { Authorization: `Bearer ${tok2}` }, body: JSON.stringify({}),
  });
  ok(lo.status === 200, 'logout', `HTTP ${lo.status}`);
  const deny = (await client.query(
    `SELECT EXTRACT(EPOCH FROM (expires_at - now()))::float8 AS delta
     FROM auth_revoked_jti WHERE jti = $1`, [jti2],
  )).rows[0];
  ok(!!deny, 'jti vẫn còn trong denylist ngay sau khi thu hồi',
    deny ? `còn ${Math.round(deny.delta)}s` : 'KHÔNG có dòng nào — đã bị purge');
  if (deny) {
    ok(deny.delta > 0 && Math.abs(deny.delta - ACCESS_TTL_SEC) <= 120,
      `hạn denylist ≈ TTL còn lại (${ACCESS_TTL_SEC}s), không lệch 7h`,
      `được ${Math.round(deny.delta)}s`);
  }
  const afterRevoke = await me(tok2);
  ok(afterRevoke.status === 401, 'token đã thu hồi bị từ chối ngay', `HTTP ${afterRevoke.status}`);

  // ── 3. access token expires on schedule (short TTL, no blind sleep) ───────
  const l3 = await login('admin@hbg.com');
  const tok3 = l3.data.token;
  ok((await me(tok3)).status === 200, 'token mới dùng được ngay');
  await new Promise((r) => setTimeout(r, 1000));
  ok((await me(tok3)).status === 200, `token TTL ${ACCESS_TTL_SEC}s vẫn dùng được sau 1s`);
  const rejected = await (async () => {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if ((await me(tok3)).status === 401) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  })();
  ok(rejected, `token bị từ chối sau khi hết hạn (TTL ${ACCESS_TTL_SEC}s)`);
} finally {
  // Every row here belongs to this test's throwaway scratch database, but the
  // cleanup is still explicit and counted, so a leak is visible before the drop.
  try {
    if (client) {
      await client.query('DELETE FROM auth_refresh_tokens');
      await client.query('DELETE FROM auth_revoked_jti');
      const left = (await client.query(
        `SELECT (SELECT COUNT(*) FROM auth_refresh_tokens)::int AS refresh,
                (SELECT COUNT(*) FROM auth_revoked_jti)::int AS revoked`,
      )).rows[0];
      ok(left.refresh === 0 && left.revoked === 0, 'dọn dữ liệu auth: đếm toàn cục = 0',
        `refresh=${left.refresh} revoked=${left.revoked}`);
    }
  } catch (e) {
    console.error(`[auth-ts-tz] dọn dữ liệu lỗi: ${e.message}`);
    failures++;
  } finally {
    try { client?.release(); } catch {}
  }
  await s.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exitCode = failures ? 1 : 0;
