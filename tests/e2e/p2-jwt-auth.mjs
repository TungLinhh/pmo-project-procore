import '../tools/require-test-target.mjs';
// P2-10: JWT sessions — access JWT shape, tamper rejection, refresh rotation
// (single-use), logout kill, logout-all kill, short-TTL expiry. Real PG + server.
// Run: DATABASE_URL=postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo node tests/e2e/p2-jwt-auth.mjs
import { freePort, waitForServerOrDump } from './lib.mjs';
import { spawn } from 'node:child_process';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const DB = process.env.DATABASE_URL || 'postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo';
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
// short access TTL to prove expiry without waiting 24h
const srv = spawn('node', ['backend/src/index.js'], { env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT), ACCESS_TTL_SEC: '3' }, stdio: ['ignore', 'pipe', 'pipe'] });
await waitForServerOrDump(BASE, srv);

try {
  const login = (email, password) => fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }));
  const me = (t) => fetch(BASE + '/api/auth/me', { headers: { Authorization: `Bearer ${t}` } }).then(r => r.status);

  const l = await login('admin@hbg.com', 'admin123');
  ok(l.s === 200 && l.j.token?.split('.').length === 3 && !!l.j.refresh_token, 'login returns JWT + refresh');
  const access = l.j.token;
  let refresh = l.j.refresh_token;

  ok((await me(access)) === 200, 'access works');
  ok((await me(access + 'tampered')) === 401, 'tampered token → 401');

  // refresh rotation: old refresh dies, new pair works
  const r1 = await fetch(BASE + '/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }));
  ok(r1.s === 200 && !!r1.j.token && r1.j.refresh_token !== refresh, 'rotation issues new pair');
  const reuse = await fetch(BASE + '/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }) }).then(r => r.status);
  ok(reuse === 401, 'old refresh single-use dead');
  refresh = r1.j.refresh_token;

  // expiry: access dies after 3s TTL, refresh survives
  //
  // Chờ **token thật sự bị từ chối**, không đoán số giây. `sleep(3500)` ở đây từng là
  // "chờ TTL 3s hết" chứ không phải "chờ server lên" — đợt 18 đã thay nhầm nó bằng
  // `waitForServer(BASE)` (hàm đó trả về **ngay** vì server đã lên) ⇒ token còn hiệu
  // lực ⇒ bài đỏ. Bài kiểm nói đúng điều cần nói: chờ mã cho tới khi server từ chối, có
  // trần; nhanh hơn và không phụ thuộc độ trễ máy.
  const expired = await (async () => {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if ((await me(access)) === 401) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  })();
  ok(expired, 'expired access → 401');
  const r2 = await fetch(BASE + '/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }));
  ok(r2.s === 200 && (await me(r2.j.token)) === 200, 'refresh after expiry works');

  // logout kills that access token
  const fresh = r2.j.token;
  const lo = await fetch(BASE + '/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${fresh}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: r2.j.refresh_token }) }).then(r => r.status);
  ok(lo === 200 && (await me(fresh)) === 401, 'logout kills access');

  // logout-all kills everything including other sessions
  const a = await login('pm@hbg.com', 'admin123');
  const b = await login('pm@hbg.com', 'admin123');
  const alla = await fetch(BASE + '/api/auth/logout-all', { method: 'POST', headers: { Authorization: `Bearer ${a.j.token}` } }).then(r => r.status);
  const aDead = await me(a.j.token);
  const bDead = await me(b.j.token);
  const bRef = await fetch(BASE + '/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: b.j.refresh_token }) }).then(r => r.status);
  ok(alla === 200 && aDead === 401 && bDead === 401 && bRef === 401, 'logout-all kills all sessions + refresh');
} finally {
  srv.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 1000));
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
