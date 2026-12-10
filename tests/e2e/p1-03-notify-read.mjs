import '../tools/require-test-target.mjs';
// P1-03: notification read-state contract — read_at + ?unread_only=1 end to end.
// Run: DATABASE_URL=postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo node tests/e2e/p1-03-notify-read.mjs
import { waitForServerOrDump } from './lib.mjs';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cleanupOnExit } from './lib-cleanup.mjs';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const DB = process.env.DATABASE_URL || 'postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo';
const BASE = 'http://localhost:3203';
const srv = spawn('node', ['backend/src/index.js'], { env: { ...process.env, DATABASE_URL: DB, PORT: '3203' }, stdio: ['ignore', 'pipe', 'pipe'] });
await waitForServerOrDump(BASE, srv);

// Dọn dữ liệu thật — xem `lib-cleanup.mjs`.
cleanupOnExit(['p1-03-%'], { label: 'p1-03-notify-read' });


try {
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
  const { token, user } = await login.json();
  const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  const uniq = `p1-03-${Date.now()}`;
  await fetch(BASE + '/api/notifications', { method: 'POST', headers: H, body: JSON.stringify({ user_ids: [user.id], title: uniq, body: 'x' }) });

  const all = await fetch(BASE + '/api/notifications', { headers: H }).then(r => r.json());
  const row = all.find(n => n.title === uniq);
  ok(row && row.read_at === null && !('is_read' in row), `new row unread via read_at=null, no is_read field (got read_at=${row?.read_at})`);

  const unread = await fetch(BASE + '/api/notifications?unread_only=1', { headers: H }).then(r => r.json());
  ok(unread.some(n => n.title === uniq), 'unread_only=1 filter finds it');

  const mr = await fetch(BASE + `/api/notifications/${row.id}/read`, { method: 'POST', headers: H });
  ok(mr.status === 200, `markRead → 200 (got ${mr.status})`);

  const unread2 = await fetch(BASE + '/api/notifications?unread_only=1', { headers: H }).then(r => r.json());
  ok(!unread2.some(n => n.title === uniq), 'read item leaves the unread filter');
  const all2 = await fetch(BASE + '/api/notifications', { headers: H }).then(r => r.json());
  ok(all2.find(n => n.title === uniq)?.read_at !== null, 'row keeps read_at timestamp after read');

  // static: frontend speaks the same contract
  for (const f of ['frontend/src/api/index.js', 'frontend/src/components/BellDropdown.jsx', 'frontend/src/hq/NotificationCenter.jsx']) {
    const src = readFileSync(f, 'utf8');
    ok(!src.includes('is_read'), `${f} has no is_read`);
  }
  // Client là hàm chung `request(`/notifications${qs(params)}`)` nên không nhúng
  // chuỗi; đo đường đi thật: màn hình gắn tham số → client serialize qua qs.
  const apiSrc = readFileSync('frontend/src/api/index.js', 'utf8');
  const centerSrc = readFileSync('frontend/src/hq/NotificationCenter.jsx', 'utf8');
  ok(/filter\s*===\s*['"]unread['"][^;]{0,120}params[^;]{0,40}unread_only\s*[:=]\s*1\b/.test(centerSrc),
    'unread filter sets params.unread_only = 1');
  const notificationsBlock = apiSrc.match(/export const notifications = \{([\s\S]*?)\n\};/)?.[1] ?? '';
  ok(/list:\s*[^\n]*qs\(params\)/.test(notificationsBlock), 'notifications.list passes params through qs()');
  // Chạy thật hàm qs trích từ nguồn: phải sinh ra unread_only=1.
  const qsSrc = apiSrc.match(/function\s+qs\s*\([^)]*\)\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
  let qs = null;
  try { qs = new Function(`${qsSrc}; return qs;`)(); } catch { /* để khẳng định dưới báo đỏ */ }
  if (typeof qs === 'function') {
    ok(qs({ unread_only: 1 }) === '?unread_only=1', `qs({unread_only:1}) → ${qs({ unread_only: 1 })}`);
    ok(qs({ unread_only: undefined }) === '', 'qs drops undefined params');
  } else {
    ok(false, `CANNOT-VERIFY qs could not be extracted from frontend/src/api/index.js (match: ${qsSrc ? 'yes' : 'no'})`);
  }
} finally {
  srv.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 1000));
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
