import '../tools/require-test-target.mjs';
// P0-7 (đơn vị đầu): tài khoản cộng tác viên ngoài có hạn (9999cd).
// is_external + expires_at trên users; hạn cưỡng chế ở userForToken (mọi
// request), rotateRefresh và issueLoginPair (không cấp token mới). Phạm vi
// dự án vẫn qua project_members như cũ — external chỉ thấy dự án được mời.
import bcrypt from 'bcryptjs';
import { api, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';

const db = getOwnerDb();
const stamp = Date.now();
const tenant = await db.prepare('SELECT id FROM tenants ORDER BY id LIMIT 1').getAsync();
const hash = await bcrypt.hash('admin123', 10);

async function makeUser(email, expiresAt) {
  const row = await db.prepare(
    `INSERT INTO users (tenant_id, email, name, role, is_external, expires_at, password_hash) VALUES (?, ?, 'External test', 'site', true, ?, ?) RETURNING id`,
  ).getAsync(tenant.id, email, expiresAt, hash);
  return Number(row.id);
}
async function makeProject(code) {
  const row = await db.prepare(
    `INSERT INTO projects (tenant_id, code, name_vi) VALUES (?, ?, 'External collab test') RETURNING id`,
  ).getAsync(tenant.id, code);
  return Number(row.id);
}

const validId = await makeUser(`ext-valid-${stamp}@test.local`, new Date(Date.now() + 30 * 86400000).toISOString());
const expiredId = await makeUser(`ext-expired-${stamp}@test.local`, new Date(Date.now() - 86400000).toISOString());
const projA = await makeProject(`EXTCOL-A-${stamp}`);
const projB = await makeProject(`EXTCOL-B-${stamp}`);
for (const uid of [validId, expiredId]) {
  await db.prepare('INSERT INTO project_members (project_id, user_id) VALUES (?, ?)').runAsync(projA, uid);
}

cleanupRowsOnExit([
  ['auth_refresh_tokens', `user_id IN (${validId}, ${expiredId})`],
  ['audit_log', `user_id IN (${validId}, ${expiredId})`],
  ['project_members', `user_id IN (${validId}, ${expiredId})`],
  ['users', `id IN (${validId}, ${expiredId})`],
  ['projects', `id IN (${projA}, ${projB})`],
]);

const login = (email) => api('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: 'admin123' }),
});
const H = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

// 1. Cộng tác viên còn hạn: login được, chỉ thấy dự án được mời.
const okLogin = await login(`ext-valid-${stamp}@test.local`);
ok(okLogin.status === 200 && okLogin.data?.token, `external còn hạn login được (status=${okLogin.status})`);
const token = okLogin.data.token;
const list = await api('/api/projects', { headers: H(token) });
const codes = (Array.isArray(list.data) ? list.data : list.data?.projects || []).map((p) => p.code);
ok(codes.includes(`EXTCOL-A-${stamp}`) && !codes.includes(`EXTCOL-B-${stamp}`),
  `chỉ thấy dự án được mời (thấy A=${codes.includes(`EXTCOL-A-${stamp}`)} B=${codes.includes(`EXTCOL-B-${stamp}`)})`);
const other = await api(`/api/projects/${projB}`, { headers: H(token) });
ok(other.status === 404, `dự án không được mời -> 404 (got ${other.status})`);
const refreshed = await api('/api/auth/refresh', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ refresh_token: okLogin.data.refresh_token }),
});
ok(refreshed.status === 200 && !!refreshed.data?.token, `external còn hạn xoay refresh được (status=${refreshed.status})`);
const liveToken = refreshed.data?.token || token;

// 2. Hết hạn giữa chừng: token đã cấp chết ngay, refresh bị từ chối.
await db.prepare('UPDATE users SET expires_at = now() - interval \'1 minute\' WHERE id = ?').runAsync(validId);
const afterExpiry = await api('/api/projects', { headers: H(liveToken) });
ok(afterExpiry.status === 401, `access token cấp trước hạn -> 401 sau hết hạn (got ${afterExpiry.status})`);
const refreshAfter = await api('/api/auth/refresh', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ refresh_token: refreshed.data?.refresh_token || okLogin.data.refresh_token }),
});
ok(refreshAfter.status === 401, `refresh sau hết hạn -> 401 (got ${refreshAfter.status})`);

// 3. Đã hết hạn từ đầu: không cấp token.
const expLogin = await login(`ext-expired-${stamp}@test.local`);
ok(expLogin.status === 403 && expLogin.data?.error === 'ACCOUNT_EXPIRED' && !expLogin.data?.token,
  `external hết hạn bị từ chối cấp token (status=${expLogin.status} error=${expLogin.data?.error})`);

// 4. Tài khoản nội bộ (không hạn) không bị ảnh hưởng.
const adminLogin = await login('admin@hbg.com');
ok(adminLogin.status === 200 && !!adminLogin.data?.token, `admin nội bộ login bình thường (status=${adminLogin.status})`);

await closeDb();
summary();
