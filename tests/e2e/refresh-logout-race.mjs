import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { randomUUID, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const blocker = await db.connect();
const key = randomInt(1000000, 2000000000);
const suffix = randomUUID().replaceAll('-', '');
const trigger = `test_refresh_${suffix}`;
let userId;
let locked = false;
const pending = [];
const post = async (path, body, token) => {
  const res = await fetch(`${process.env.BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: await res.json() };
};
async function until(check, message) {
  const deadline = Date.now() + 5000;
  while (!await check()) {
    assert.ok(Date.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

try {
  const email = `refresh-race-${suffix}@example.test`;
  const tenant = (await db.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0].id;
  userId = (await db.query(
    `INSERT INTO users(tenant_id,email,name,role,password_hash)
     VALUES($1,$2,'Refresh logout race','admin',$3) RETURNING id`,
    [tenant, email, await bcrypt.hash('refresh-race-password', 4)],
  )).rows[0].id;
  const login = await post('/api/auth/login', { email, password: 'refresh-race-password' });
  assert.equal(login.status, 200);
  // Pause precisely at creation of the replacement token, after rotation has
  // consumed the old token and read the account version. No timing-based race.
  await db.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.user_id = ${Number(userId)} THEN PERFORM pg_advisory_xact_lock(${key}); END IF;
      RETURN NEW;
    END $$`);
  await db.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON auth_refresh_tokens FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
  await blocker.query('SELECT pg_advisory_lock($1)', [key]);
  locked = true;
  const rotation = post('/api/auth/refresh', { refresh_token: login.body.refresh_token });
  pending.push(rotation);
  await until(async () => (await db.query(
    "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=$1 AND NOT granted", [key],
  )).rowCount > 0, 'rotation did not reach the replacement insert');

  let logoutFinished = false;
  const logout = post('/api/auth/logout-all', {}, login.body.token).finally(() => { logoutFinished = true; });
  pending.push(logout);
  // Correct serialization blocks logout on rotation's user lock. The old
  // implementation completes logout while the replacement is still paused.
  await until(async () => logoutFinished || (await db.query(
    `SELECT 1 FROM pg_stat_activity WHERE usename='pmo_app' AND wait_event_type='Lock'
     AND query ILIKE '%UPDATE users SET token_version%'`,
  )).rowCount > 0, 'logout neither finished nor waited on the account lock');
  await blocker.query('SELECT pg_advisory_unlock($1)', [key]);
  locked = false;
  const [rotated, loggedOut] = await Promise.all([rotation, logout]);
  assert.equal(rotated.status, 200);
  assert.equal(loggedOut.status, 200);
  const staleRefresh = await post('/api/auth/refresh', { refresh_token: rotated.body.refresh_token });
  assert.equal(staleRefresh.status, 401, 'logout-all must revoke an in-flight replacement refresh token');
  console.log('PASS logout-all revokes a refresh token rotated concurrently');
} finally {
  if (locked) await blocker.query('SELECT pg_advisory_unlock($1)', [key]);
  await Promise.allSettled(pending);
  blocker.release();
  await db.query(`DROP TRIGGER IF EXISTS ${trigger} ON auth_refresh_tokens`);
  await db.query(`DROP FUNCTION IF EXISTS ${trigger}()`);
  if (userId) {
    await db.query('DELETE FROM audit_log WHERE user_id=$1', [userId]);
    await db.query('DELETE FROM auth_refresh_tokens WHERE user_id=$1', [userId]);
    await db.query('DELETE FROM users WHERE id=$1', [userId]);
  }
  await db.end();
}
