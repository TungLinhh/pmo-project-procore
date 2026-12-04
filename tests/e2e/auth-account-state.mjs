import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { totp } from '../../backend/src/lib/mfa.js';

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const email = `auth-state-${randomUUID()}@example.test`;
const password = 'auth-state-password';
let userId;
let failed = 0;
const check = (condition, message) => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${message}`);
  if (!condition) failed++;
};
const post = async (path, body = {}, token) => {
  const res = await fetch(`${process.env.BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: await res.json() };
};

try {
  const tenant = (await db.query('SELECT id, code FROM tenants ORDER BY id LIMIT 1')).rows[0];
  userId = (await db.query(
    `INSERT INTO users(tenant_id,email,name,role,password_hash,locale)
     VALUES($1,$2,'Auth account state','pm',$3,'en') RETURNING id`,
    [tenant.id, email, await bcrypt.hash(password, 4)],
  )).rows[0].id;

  const wrongTenant = await post('/api/auth/login', { email, password, tenant: `missing-${randomUUID()}` });
  check(wrongTenant.status === 401 && !wrongTenant.body.token,
    `an explicit unknown tenant cannot log into the sole email match (HTTP ${wrongTenant.status})`);
  const login = await post('/api/auth/login', { email, password, tenant: tenant.code });
  assert.equal(login.status, 200);
  const token = login.body.token;
  let setup = await post('/api/me/mfa/setup', {}, token);
  assert.equal(setup.status, 200);
  const blocker = await db.connect();
  const pending = [];
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
    const waitForUpdate = async (pattern) => {
      const deadline = Date.now() + 5000;
      while (!(await db.query(
        `SELECT 1 FROM pg_stat_activity WHERE usename='pmo_app' AND wait_event_type='Lock' AND query ILIKE $1`, [pattern],
      )).rowCount) {
        assert.ok(Date.now() < deadline, `MFA request did not wait at ${pattern}`);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    const replace = post('/api/me/mfa/setup', {}, token);
    pending.push(replace);
    await waitForUpdate('%UPDATE users SET mfa_secret%');
    const staleEnable = post('/api/me/mfa/enable', { code: totp(setup.body.secret) }, token);
    pending.push(staleEnable);
    await waitForUpdate('%UPDATE users SET mfa_enabled%');
    await blocker.query('COMMIT');
    const [replaced, enabled] = await Promise.all([replace, staleEnable]);
    assert.equal(replaced.status, 200);
    check(enabled.status === 409, `an old MFA code cannot enable a concurrently replaced secret (HTTP ${enabled.status})`);
    const current = (await db.query('SELECT mfa_enabled FROM users WHERE id=$1', [userId])).rows[0];
    check(current.mfa_enabled === false, 'unverified replacement MFA secret remains disabled');
    setup = replaced;
  } finally {
    await blocker.query('ROLLBACK');
    await Promise.allSettled(pending);
    blocker.release();
  }
  assert.equal((await post('/api/me/mfa/enable', { code: totp(setup.body.secret) }, token)).status, 200);

  const rotated = await post('/api/auth/refresh', { refresh_token: login.body.refresh_token });
  assert.equal(rotated.status, 200);
  check(rotated.body.user.locale === 'en', `refresh retains locale (got ${rotated.body.user.locale})`);
  check(rotated.body.user.mfa_enabled === true, `refresh retains MFA state (got ${rotated.body.user.mfa_enabled})`);

  const before = (await db.query('SELECT mfa_secret FROM users WHERE id=$1', [userId])).rows[0];
  const replacement = await post('/api/me/mfa/setup', {}, token);
  const after = (await db.query('SELECT mfa_enabled,mfa_secret FROM users WHERE id=$1', [userId])).rows[0];
  check(replacement.status === 409 && !replacement.body.secret,
    `setup cannot replace an enabled MFA secret without password verification (HTTP ${replacement.status})`);
  check(after.mfa_enabled === true && after.mfa_secret === before.mfa_secret,
    'rejected MFA setup preserves the enabled factor');
  const blockedLogin = await post('/api/auth/login', { email, password });
  check(blockedLogin.status === 401 && blockedLogin.body.mfa_required === true && !blockedLogin.body.token,
    `login still requires MFA after a repeated setup attempt (HTTP ${blockedLogin.status})`);

  await db.query('UPDATE users SET must_change_password=true WHERE id=$1', [userId]);
  const gatedRefresh = await post('/api/auth/refresh', { refresh_token: rotated.body.refresh_token });
  assert.equal(gatedRefresh.status, 200);
  check(gatedRefresh.body.user.must_change_password === true,
    `refresh retains the forced password change flag (got ${gatedRefresh.body.user.must_change_password})`);
} finally {
  if (userId) {
    await db.query('DELETE FROM audit_log WHERE user_id=$1', [userId]);
    await db.query('DELETE FROM auth_refresh_tokens WHERE user_id=$1', [userId]);
    await db.query('DELETE FROM users WHERE id=$1', [userId]);
  }
  await db.end();
}
if (failed) throw new Error(`${failed} auth account-state regression(s)`);
