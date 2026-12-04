// T01 — guard test trước mọi I/O (spies, không DB).
// Quy ước đỏ-xanh: lượt đỏ phải là assertion "target scratch hợp lệ được phân
// tích đúng" (giá trị thật), không phải MODULE_NOT_FOUND hay setup/port/fixture.
import assert from 'node:assert/strict';
import { resolveTestTarget, buildPsqlArgv, TestTargetError, assertWatchdogTarget } from '../tools/test-target.mjs';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${e.message}`);
  }
};

const freshSpies = () => ({ sql: 0, spawn: 0, write: 0 });
// Mô phỏng I/O: chỉ được chạm spy SAU khi guard cho qua.
const guardedIo = (env, sql, spies) => {
  const target = resolveTestTarget(env);
  const cmd = buildPsqlArgv(target, sql);
  spies.sql++;
  spies.spawn++;
  spies.write++;
  return { target, cmd };
};
const expectThrowBeforeIo = (name, env, sql, wantCode) => {
  check(name, () => {
    const spies = freshSpies();
    assert.throws(() => guardedIo(env, sql, spies), (e) => {
      assert.ok(e instanceof TestTargetError, `expected TestTargetError, got ${e?.constructor?.name}: ${e?.message}`);
      if (wantCode) assert.equal(e.code, wantCode, `wrong code (got ${e.code})`);
      return true;
    });
    assert.deepEqual(spies, { sql: 0, spawn: 0, write: 0 }, `I/O happened before guard: ${JSON.stringify(spies)}`);
  });
};

const NASTY_SQL = "SELECT $1, `weird` FROM t WHERE code='PO-$X' AND note='a\"b'; -- `id`";
const validEnv = () => ({
  DATABASE_URL: 'postgresql://pmo_user:s3cret@127.0.0.1:54329/pmo_test_abc123',
  PGHOST: '127.0.0.1',
  PGPORT: '54329',
  PGUSER: 'pmo_user',
  PGPASSWORD: 's3cret',
  PGDATABASE: 'pmo_test_abc123',
  PGHOST_ADMIN: '127.0.0.1',
  PGPORT_ADMIN: '54329',
  BASE_URL: 'http://127.0.0.1:34561',
});

// 1. Thiếu cấu hình: không DATABASE_URL/PGDATABASE, không BASE_URL.
expectThrowBeforeIo('missing config throws before any I/O', {}, NASTY_SQL, 'MISSING_CONFIG');

expectThrowBeforeIo('operational DB cannot be allowlisted', {
  ...validEnv(), DATABASE_URL: validEnv().DATABASE_URL.replace('/pmo_test_abc123','/pmo'), PGDATABASE:'pmo', TEST_TARGET_ALLOWLIST:'pmo',
}, 'SELECT 1', 'FORBIDDEN_DB');
expectThrowBeforeIo('operational Postgres port rejected', {
  ...validEnv(), DATABASE_URL: validEnv().DATABASE_URL.replace(':54329',':5433'), PGPORT:'5433', PGPORT_ADMIN:'5433',
}, 'SELECT 1', 'FORBIDDEN_DB');

// 2. Database vận hành `pmo` bị từ chối dù explicit.
expectThrowBeforeIo('database pmo rejected', {
  ...validEnv(),
  DATABASE_URL: 'postgresql://pmo_user:s3cret@127.0.0.1:54329/pmo',
  PGDATABASE: 'pmo',
}, NASTY_SQL, 'FORBIDDEN_DB');

// 3. HTTP 3000 (default vận hành) bị từ chối.
expectThrowBeforeIo('HTTP 3000 rejected', { ...validEnv(), BASE_URL: 'http://localhost:3000' }, NASTY_SQL, 'FORBIDDEN_HTTP');

// 4. Remote host bị từ chối (cả SQL lẫn HTTP).
expectThrowBeforeIo('remote SQL host rejected', {
  ...validEnv(),
  DATABASE_URL: 'postgresql://pmo_user:s3cret@db.example.com:54329/pmo_test_abc123',
  PGHOST: 'db.example.com',
  PGHOST_ADMIN: 'db.example.com',
}, NASTY_SQL, 'REMOTE_HOST');
expectThrowBeforeIo('remote HTTP host rejected', { ...validEnv(), BASE_URL: 'http://192.168.1.10:34561' }, NASTY_SQL, 'REMOTE_HOST');

// 5. Kênh backup lệch target bị từ chối.
expectThrowBeforeIo('mismatched backup rejected', {
  ...validEnv(),
  BACKUP_DATABASE_URL: 'postgresql://pmo_user:s3cret@127.0.0.1:54329/pmo',
}, NASTY_SQL, 'MISMATCH');

// 6. Target scratch hợp lệ được phân tích đúng (assertion quyết định lượt đỏ).
check('valid scratch target parses correctly', () => {
  const t = resolveTestTarget(validEnv());
  assert.equal(t.database, 'pmo_test_abc123');
  assert.equal(t.host, '127.0.0.1');
  assert.equal(t.port, '54329');
  assert.equal(t.user, 'pmo_user');
  assert.equal(t.httpBase, 'http://127.0.0.1:34561');
});

// 7. SQL chứa $ và backtick giữ nguyên argv, không shell execution.
check('dollar/backtick SQL preserved verbatim in argv (no shell)', () => {
  const t = resolveTestTarget(validEnv());
  const cmd = buildPsqlArgv(t, NASTY_SQL);
  assert.ok(Array.isArray(cmd.argv), 'argv must be an array (execFile style, not a shell string)');
  assert.equal(typeof cmd.shell, 'undefined', 'must not request a shell');
  const idx = cmd.argv.indexOf('-c');
  assert.notEqual(idx, -1, 'argv must contain -c');
  assert.equal(cmd.argv[idx + 1], NASTY_SQL, 'SQL must survive verbatim as a single argv element');
  assert.equal(cmd.argv.filter((a) => a === NASTY_SQL).length, 1);
});

// 8. Valid target bất biến (không ai đổi lén sau guard).
check('valid target is frozen', () => {
  const t = resolveTestTarget(validEnv());
  assert.ok(Object.isFrozen(t), 'target must be frozen');
});

check('watchdog separates managed operation from scratch tests',()=>{
  assert.throws(()=>assertWatchdogTarget({}),/MISSING_CONFIG/);
  assert.doesNotThrow(()=>assertWatchdogTarget({INVOCATION_ID:'synthetic-managed-invocation'}));
  assert.throws(()=>assertWatchdogTarget({...validEnv(),TEST_NONCE:'synthetic',BASE_URL:'http://127.0.0.1:3000',INVOCATION_ID:'synthetic-managed-invocation'}),/FORBIDDEN_HTTP/);
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
