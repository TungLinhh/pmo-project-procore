import '../tools/require-test-target.mjs';
// Production DB/role config must fail closed; withClientTx must behave like DbWrapper.
//
// (a) NODE_ENV=production without APP_DB_USER/APP_DATABASE_URL: the server exits
//     non-zero, names the missing variable and never opens a DB connection
//     (observed on a blackhole TCP listener, not by reading the source).
// (b) init.js in production without APP_DB_PASSWORD: exits non-zero and never
//     runs ALTER ROLE ... PASSWORD with the dev default.
// (c) withClientTx.prepare vs DbWrapper.prepare: same statement, same result
//     (RETURNING id, getAsync row/undefined, array params, undefined values).
// (d) db.upsert({ conflictWhere }): the partial-index predicate is honoured by
//     both paths and omitting it keeps the old behaviour.
//
// Run: node scripts/with-test-db.mjs --task T66 -- node tests/e2e/db-config-tx-parity.mjs
import { spawn } from 'node:child_process';
import net from 'node:net';
import pg from 'pg';
import { ROOT, ok, summary, freePort } from './lib.mjs';
import { getDb, withClientTx, closeDb } from '../../backend/src/db/index.js';

// Database/target variables are removed from child envs so each case starts
// from an explicit configuration; PG* stays because the test I/O boundary reads
// PGPORT to allow the private scratch cluster.
const TARGET_KEYS = new Set([
  'DATABASE_URL', 'APP_DATABASE_URL', 'APP_DB_USER', 'APP_DB_PASSWORD', 'BACKUP_DATABASE_URL',
  'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD',
  'BASE_URL', 'TEST_TARGET_ALLOWLIST', 'TEST_NONCE', 'PORT',
]);
function cleanEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!TARGET_KEYS.has(key)) env[key] = value;
  }
  return { ...env, ...extra };
}

// Spawn a child, collect stdout+stderr, kill it at the deadline. `onTimeout`
// runs before the kill so a booted (buggy) server can be poked into touching
// the database, which is what the blackhole listener counts.
function runChild(args, env, { timeoutMs = 20_000, onTimeout } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let timedOut = false;
    let settled = false;
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(async () => {
      timedOut = true;
      try { await onTimeout?.(); } catch {}
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, signal, out, timedOut });
    });
  });
}

const noSecretInOutput = (out, secrets) =>
  !/pmo_dev_pwd|pmo_app_dev_pwd/.test(out) && secrets.every((secret) => !secret || !out.includes(secret));

// ── (a) production server refuses to guess the DB ───────────────────────────
{
  let connections = 0;
  const blackhole = net.createServer((socket) => { connections += 1; socket.destroy(); });
  await new Promise((resolve) => blackhole.listen(0, '127.0.0.1', resolve));
  const holePort = String(blackhole.address().port);
  const passwordInUrl = 'not_a_real_password';
  try {
    const httpPort = await freePort();
    const res = await runChild(['backend/src/index.js'], cleanEnv({
      NODE_ENV: 'production',
      PORT: String(httpPort),
      // The boundary only lets pg reach PGPORT; pointing it at the blackhole
      // means a fallback connection is actually observable instead of denied.
      PGPORT: holePort,
      // The name is not `pmo` only because the test I/O boundary refuses that
      // database name; the blackhole port is what proves a connection attempt.
      DATABASE_URL: `postgresql://pmo_user:${passwordInUrl}@127.0.0.1:${holePort}/pmo_blackhole`,
      JWT_SECRET: 'x'.repeat(48),
      AI_MOCK: '0',
      AI_FREE_ONLY: '1',
      AI_MODEL_OFF: '1',
    }), {
      timeoutMs: 10_000,
      onTimeout: async () => {
        // A booted (buggy) server only touches the DB when a request asks it
        // to, so poll readiness for a few seconds before reaping it.
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          try {
            await fetch(`http://127.0.0.1:${httpPort}/api/ready`, { signal: AbortSignal.timeout(1000) });
            break;
          } catch {}
          await new Promise((r) => setTimeout(r, 250));
        }
        await new Promise((r) => setTimeout(r, 500));
      },
    });
    ok(!res.timedOut && res.code !== 0,
      `(a) server production thiếu APP_DB_* thoát khác 0 (code=${res.code}, signal=${res.signal}, timedOut=${res.timedOut})`);
    ok(/APP_DB_USER/.test(res.out) && /APP_DATABASE_URL/.test(res.out),
      `(a) thông điệp nêu tên biến thiếu (${(res.out.match(/Error: [^\n]*/) || ['không thấy Error:'])[0]})`);
    ok(noSecretInOutput(res.out, [passwordInUrl]),
      '(a) thông điệp không chứa mật khẩu (dev hay trong URL)');
    ok(connections === 0, `(a) không có kết nối nào tới DB thay thế (connections=${connections})`);
  } finally {
    await new Promise((resolve) => blackhole.close(resolve));
  }
}

// ── (a2) production refuses an owner role as APP_DATABASE_URL ───────────────
{
  const ownerAsApp = new URL(process.env.DATABASE_URL);
  ownerAsApp.password = 'Z'.repeat(40);
  const res = await runChild(['backend/src/index.js'], cleanEnv({
    NODE_ENV: 'production',
    PORT: String(await freePort()),
    DATABASE_URL: process.env.DATABASE_URL,
    APP_DATABASE_URL: ownerAsApp.toString(),
    JWT_SECRET: 'x'.repeat(48),
    AI_MOCK: '0',
    AI_FREE_ONLY: '1',
    AI_MODEL_OFF: '1',
  }), { timeoutMs: 8000 });
  ok(!res.timedOut && res.code !== 0 && /app_db_user/.test(res.out),
    `(a2) APP_DATABASE_URL trỏ owner bị từ chối ở production (code=${res.code}, timedOut=${res.timedOut})`);
  ok(noSecretInOutput(res.out, [ownerAsApp.password]),
    '(a2) không lộ mật khẩu trong thông điệp');
}

// ── (b) init.js must not set the dev app-role password in production ────────
{
  const base = {
    NODE_ENV: 'production',
    DATABASE_URL: process.env.DATABASE_URL,
  };
  // The scratch cluster authenticates with `trust`, so a successful login with
  // the dev password proves nothing. The stored verifier does: if init.js had
  // run ALTER ROLE, pg_authid.rolpassword would change.
  const ownerProbe = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await ownerProbe.connect();
  try {
    const readVerifier = async () => (await ownerProbe.query(
      "SELECT rolpassword FROM pg_authid WHERE rolname = 'pmo_app'",
    )).rows[0]?.rolpassword;
    const before = await readVerifier();
    const b1 = await runChild(['backend/src/db/init.js'], cleanEnv(base), { timeoutMs: 30_000 });
    ok(b1.code !== 0 && /APP_DB_USER/.test(b1.out) && /APP_DB_PASSWORD/.test(b1.out),
      `(b1) init.js production thiếu APP_* ném, nêu tên biến (code=${b1.code})`);
    ok(!/App role password ensured|Migrations:/.test(b1.out) && noSecretInOutput(b1.out, []),
      '(b1) không chạy migration, không đặt mật khẩu role');

    // APP_DATABASE_URL lets db/index.js build the app pool, so this reaches
    // init.js's own APP_DB_PASSWORD guard.
    const b2 = await runChild(['backend/src/db/init.js'], cleanEnv({
      ...base,
      APP_DATABASE_URL: process.env.APP_DATABASE_URL,
      APP_DB_USER: 'pmo_app',
    }), { timeoutMs: 30_000 });
    ok(b2.code !== 0 && /APP_DB_PASSWORD/.test(b2.out),
      `(b2) init.js production thiếu APP_DB_PASSWORD ném (code=${b2.code})`);
    ok(!/Initializing PostgreSQL database|Migrations:|App role password ensured/.test(b2.out),
      '(b2) dừng trước migration và trước ALTER ROLE');

    const after = await readVerifier();
    ok(!!before && after === before,
      `(b) verifier pmo_app không đổi, tức không bị đặt mật khẩu dev (before=${before ? 'set' : 'null'}, after=${after ? 'set' : 'null'})`);
  } finally {
    await ownerProbe.end();
  }
}

// ── (c)+(d) withClientTx vs DbWrapper on the same scratch DB ────────────────
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
await owner.connect();
const table = `tx_parity_probe_${process.pid}`;
const db = getDb();
const attempt = async (fn) => {
  try { return { value: await fn() }; } catch (error) { return { error }; }
};
try {
  await owner.query(`CREATE TABLE ${table} (
    id serial PRIMARY KEY,
    label text,
    full_key text,
    payload text,
    tags text[],
    status text
  )`);
  await owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${table} TO pmo_app`);
  await owner.query(`GRANT USAGE, SELECT ON SEQUENCE ${table}_id_seq TO pmo_app`);
  await owner.query(`CREATE UNIQUE INDEX ${table}_partial_uq ON ${table} (label) WHERE status IS DISTINCT FROM 'CLOSED'`);
  await owner.query(`CREATE UNIQUE INDEX ${table}_full_uq ON ${table} (full_key)`);

  // (c1) INSERT gets RETURNING id on both paths.
  const insSql = `INSERT INTO ${table} (label, full_key, payload) VALUES (?, ?, ?)`;
  const poolIns = await db.prepare(insSql).runAsync('ins-pool', 'ins-pool', 'v');
  const txIns = await withClientTx((tx) => tx.prepare(insSql).runAsync('ins-tx', 'ins-tx', 'v'));
  ok(Number.isInteger(poolIns.lastInsertRowid) && Number.isInteger(txIns.lastInsertRowid),
    `(c) INSERT: lastInsertRowid là số ở cả hai đường (${poolIns.lastInsertRowid} / ${txIns.lastInsertRowid})`);
  ok(poolIns.changes === 1 && txIns.changes === 1,
    `(c) INSERT: changes=1 (${poolIns.changes} / ${txIns.changes})`);
  const txRowById = await owner.query(`SELECT id FROM ${table} WHERE id = $1`, [txIns.lastInsertRowid]);
  ok(txRowById.rowCount === 1, `(c) withClientTx trả đúng id vừa chèn (${txIns.lastInsertRowid})`);

  // (c2) getAsync returns the ROW, and undefined when there is none.
  const getSql = `SELECT id, payload FROM ${table} WHERE label = ?`;
  const poolRow = await db.prepare(getSql).getAsync('ins-pool');
  const txRow = await withClientTx((tx) => tx.prepare(getSql).getAsync('ins-tx'));
  ok(poolRow?.payload === 'v' && txRow?.payload === 'v' && typeof txRow === 'object',
    `(c) getAsync trả DÒNG ở cả hai đường (${JSON.stringify(poolRow)} / ${JSON.stringify(txRow)})`);
  const poolMiss = await db.prepare(getSql).getAsync('khong-co');
  const txMiss = await withClientTx((tx) => tx.prepare(getSql).getAsync('khong-co'));
  ok(poolMiss === undefined && txMiss === undefined,
    `(c) getAsync không có dòng trả undefined ở cả hai (${poolMiss} / ${txMiss})`);

  // (c3) Arrays keep the driver's encoding (PG array), not JSON.stringify.
  const arrSql = `INSERT INTO ${table} (label, tags) VALUES (?, ?)`;
  const poolArr = await attempt(() => db.prepare(arrSql).runAsync('arr-pool', ['a', 'b']));
  const txArr = await attempt(() => withClientTx((tx) => tx.prepare(arrSql).runAsync('arr-tx', ['a', 'b'])));
  ok(!poolArr.error && !txArr.error,
    `(c) tham số mảng không bị stringify (pool=${poolArr.error?.message || 'ok'}, tx=${txArr.error?.message || 'ok'})`);
  const tagRows = (await owner.query(
    `SELECT label, tags FROM ${table} WHERE label IN ('arr-pool', 'arr-tx') ORDER BY label`,
  )).rows;
  ok(tagRows.length === 2 && tagRows.every((r) => Array.isArray(r.tags) && r.tags.join(',') === 'a,b'),
    `(c) mảng lưu thành text[] hai phần tử (${JSON.stringify(tagRows)})`);

  // (c4) undefined is NULL, not an exception, in upsert.
  const undefOpts = { conflictCols: ['full_key'], setCols: ['payload'] };
  const poolUndef = await attempt(() => db.upsert(table, undefOpts, { full_key: 'undef', payload: undefined }));
  const txUndef = await attempt(() => withClientTx((tx) => tx.upsert(table, undefOpts, { full_key: 'undef', payload: undefined })));
  ok(!poolUndef.error && !txUndef.error,
    `(c) upsert nhận undefined như NULL ở cả hai đường (pool=${poolUndef.error?.message || 'ok'}, tx=${txUndef.error?.message || 'ok'})`);
  const undefRow = await owner.query(`SELECT payload FROM ${table} WHERE full_key = 'undef'`);
  ok(undefRow.rowCount === 1 && undefRow.rows[0].payload === null,
    `(c) undefined được ghi NULL (${JSON.stringify(undefRow.rows)})`);

  // (d1) conflictWhere = partial-index predicate. The UPDATE applies only
  // while the existing row still matches; once CLOSED, a new row is inserted.
  const exerciseConflictWhere = async (label, runUpsert) => {
    const opts = { conflictCols: ['label'], conflictWhere: "status IS DISTINCT FROM 'CLOSED'", setCols: ['payload'] };
    const a = await attempt(() => runUpsert(opts, { label, payload: 'v1' }));
    const b = await attempt(() => runUpsert(opts, { label, payload: 'v2' }));
    const sameId = !a.error && !b.error && b.value?.lastInsertRowid === a.value?.lastInsertRowid;
    await owner.query(`UPDATE ${table} SET status = 'CLOSED' WHERE label = $1`, [label]);
    const c = await attempt(() => runUpsert(opts, { label, payload: 'v3' }));
    const rows = (await owner.query(
      `SELECT id, status, payload FROM ${table} WHERE label = $1 ORDER BY id`, [label],
    )).rows;
    const shape = rows.length === 2 && rows[0].status === 'CLOSED' && rows[0].payload === 'v2'
      && rows[1].status === null && rows[1].payload === 'v3' && c.value?.lastInsertRowid === rows[1].id;
    return { sameId, shape, detail: JSON.stringify(rows), err: a.error?.message || b.error?.message || c.error?.message };
  };
  const poolCw = await exerciseConflictWhere('cw', (opts, row) => db.upsert(table, opts, row));
  ok(poolCw.sameId,
    `(d) db.upsert conflictWhere: DO UPDATE khi predicate đúng (${poolCw.detail}, err=${poolCw.err || '-'})`);
  ok(poolCw.shape,
    `(d) db.upsert conflictWhere: dòng CLOSED không bị ghi đè, dòng mới được chèn (${poolCw.detail})`);
  const txCw = await exerciseConflictWhere('cwtx', (opts, row) => withClientTx((tx) => tx.upsert(table, opts, row)));
  ok(txCw.sameId && txCw.shape,
    `(d) withClientTx.upsert cùng ngữ nghĩa conflictWhere (${txCw.detail}, err=${txCw.err || '-'})`);

  // (d2) Without conflictWhere the previous behaviour is unchanged (full index).
  const plainOpts = { conflictCols: ['full_key'], setCols: ['payload'] };
  const plain1 = await db.upsert(table, plainOpts, { full_key: 'plain', payload: 'a' });
  const plain2 = await db.upsert(table, plainOpts, { full_key: 'plain', payload: 'b' });
  const plainRows = (await owner.query(`SELECT id, payload FROM ${table} WHERE full_key = 'plain'`)).rows;
  ok(plainRows.length === 1 && plainRows[0].payload === 'b' && plain2.lastInsertRowid === plain1.lastInsertRowid,
    `(d) không truyền conflictWhere: hành vi cũ giữ nguyên (${JSON.stringify(plainRows)})`);

  // (d3) DO NOTHING + partial index: the id lookup must repeat the predicate.
  const openId = (await owner.query(`SELECT id FROM ${table} WHERE label = 'cw' AND status IS NULL`)).rows[0]?.id;
  const noopOpts = { conflictCols: ['label'], conflictWhere: "status IS DISTINCT FROM 'CLOSED'", setCols: [] };
  const poolNoop = await attempt(() => db.upsert(table, noopOpts, { label: 'cw', payload: 'x' }));
  const txNoop = await attempt(() => withClientTx((tx) => tx.upsert(table, noopOpts, { label: 'cw', payload: 'x' })));
  ok(!poolNoop.error && poolNoop.value?.lastInsertRowid === openId && poolNoop.value?.changes === 0,
    `(d) conflictWhere áp cả nhánh DO NOTHING tra id (pool=${poolNoop.error?.message || JSON.stringify(poolNoop.value)}, open=${openId})`);
  ok(!txNoop.error && txNoop.value?.lastInsertRowid === openId && txNoop.value?.changes === 0,
    `(d) withClientTx DO NOTHING tra cùng id (tx=${txNoop.error?.message || JSON.stringify(txNoop.value)})`);
} finally {
  try { await owner.query(`DROP TABLE IF EXISTS ${table}`); } catch (e) { console.error(`[cleanup] không drop được ${table}: ${e.message}`); }
  await owner.end();
  await closeDb();
}

summary();
