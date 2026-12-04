// T04 — khóa runner và kiểm target HTTP/SQL. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T04 -- node tests/e2e/remediation-T04.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const cleanEnv = () => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) {
    if (/API_KEY|SECRET|TOKEN/.test(k) && !/^TEST_/.test(k)) delete e[k];
  }
  return e;
};
const run = (cmd, cmdArgs, extraEnv = {}, opts = {}) => {
  try {
    const out = execFileSync(cmd, cmdArgs, { env: { ...cleanEnv(), ...extraEnv }, encoding: 'utf8', timeout: 300000, ...opts });
    return { status: 0, out: String(out) };
  } catch (e) {
    return { status: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') };
  }
};
const NO_MATCH = '--filter=zzz-no-such-test-t04';

// 1. Runner từ chối DATABASE_URL pmo trước mọi fixture/spawn (nhanh, exit 2).
await check('runner refuses DATABASE_URL pmo before fixtures', async () => {
  const t0 = Date.now();
  const r = run(process.execPath, ['scripts/run-all-e2e.mjs', NO_MATCH], {
    DATABASE_URL: 'postgresql://pmo_user:x@127.0.0.1:5433/pmo',
  });
  assert.notEqual(r.status, 0, 'phải fail');
  assert.match(r.out, /refus|từ chối|operational/i, `phải nêu lý do từ chối: ${r.out.slice(-400)}`);
  assert.ok(Date.now() - t0 < 60000, 'từ chối nhanh, trước fixture/spawn nặng');
});

// 2. Runner từ chối BASE_URL :3000.
await check('runner refuses BASE_URL :3000', async () => {
  const r = run(process.execPath, ['scripts/run-all-e2e.mjs', NO_MATCH], { BASE_URL: 'http://127.0.0.1:3000' });
  assert.notEqual(r.status, 0, 'phải fail');
  assert.match(r.out, /refus|từ chối|operational|:3000/i, `phải nêu lý do: ${r.out.slice(-400)}`);
});

// 3. --dry-run: child env nào cũng coherent, AI_MOCK giữ, uploads tmp, cổng không 3000.
await check('runner dry-run child envs coherent', async () => {
  const r = run(process.execPath, ['scripts/run-all-e2e.mjs', '--dry-run'], {});
  assert.equal(r.status, 0, `dry-run phải xanh: ${r.out.slice(-500)}`);
  const m = r.out.match(/DRYRUN (\{.*\})$/ms);
  assert.ok(m, 'thiếu dòng DRYRUN JSON');
  const plan = JSON.parse(m[1]);
  assert.ok(!String(plan.shared.port).endsWith('3000') && plan.shared.port !== 3000, 'shared port không 3000');
  assert.ok(plan.shared.uploadsDir.startsWith(tmpdir()) || plan.shared.uploadsDir.startsWith('/tmp/'), `uploads tmp: ${plan.shared.uploadsDir}`);
  assert.ok(plan.tests.length > 100, `liệt kê đủ bài, got ${plan.tests.length}`);
  for (const t of plan.tests) {
    assert.equal(t.env.AI_MOCK, '1', `${t.file}: AI_MOCK giữ`);
    if (t.env.BASE_URL) {
      const u = new URL(t.env.BASE_URL);
      assert.ok(['127.0.0.1', 'localhost', '::1'].includes(u.hostname), `${t.file}: BASE_URL loopback`);
      assert.notEqual(u.port, '3000', `${t.file}: BASE_URL không 3000`);
    }
    const db = t.env.PGDATABASE || (t.env.DATABASE_URL ? new URL(t.env.DATABASE_URL).pathname.slice(1) : '');
    if (db) assert.equal(db, new URL(process.env.DATABASE_URL).pathname.slice(1), `${t.file}: child must use the attested scratch database, got ${db}`);
  }
});

// 4. Supported harness target: SQL and HTTP must expose the same nonce marker.
await check('owned harness SQL and HTTP share the attested nonce', async () => {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const code = `TEST-NONCE-${process.env.TEST_NONCE}`;
    const sql = (await pool.query('SELECT code,current_database() AS db FROM projects WHERE code=$1', [code])).rows[0];
    assert.ok(sql, 'SQL marker must exist in the owned database');
    assert.equal(sql.db, new URL(process.env.DATABASE_URL).pathname.slice(1));
    const login = await fetch(`${process.env.BASE_URL}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
    });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    const response = await fetch(`${process.env.BASE_URL}/api/projects`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const projects = await response.json();
    assert.equal(projects.find((project) => project.code === code)?.code, sql.code, 'HTTP must expose the same SQL nonce marker');
  } finally { await pool.end(); }
});

// 5. The supported workflow runner must reject an operational URL before seeding.
await check('workflow runner refuses DATABASE_URL pmo before writes', async () => {
  const t0 = Date.now();
  const r = run(process.execPath, ['scripts/verify-business-workflows.mjs', '--suites=zzz-no-such-test-t04'], {
    DATABASE_URL: 'postgresql://pmo_user:x@127.0.0.1:5433/pmo',
  }, { timeout: 60000 });
  assert.notEqual(r.status, 0, 'must refuse the operational target');
  assert.match(r.out, /refus|từ chối|operational|FORBIDDEN_DB/i, `must name target refusal: ${r.out.slice(-400)}`);
  assert.ok(Date.now() - t0 < 60000, 'refuse before seeding or starting tests');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
