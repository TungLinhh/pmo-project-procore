// T03 — scratch/env helper sau merge. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T03 -- node tests/e2e/remediation-T03.mjs
// Lượt đỏ phải từ đúng assertion (giá trị thật), không từ setup/port/fixture.
import assert from 'node:assert/strict';
import net from 'node:net';
import pg from 'pg';
import { scratch } from './support/scratch.mjs';
import { waitForServer } from './lib.mjs';
import { psqlQuery } from '../tools/env.mjs';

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

const freePort = () => new Promise((resolve, reject) => {
  const tryOne = () => {
    const p = 34700 + Math.floor(Math.random() * 1000);
    const s = net.connect({ host: '127.0.0.1', port: p }, () => { s.destroy(); tryOne(); });
    s.on('error', () => resolve(p));
    s.setTimeout(1000, () => { s.destroy(); resolve(p); });
  };
  setTimeout(() => reject(new Error('no free port')), 15000);
  tryOne();
});
const adminPool = () => new pg.Pool({
  host: process.env.PGHOST_ADMIN || process.env.PGHOST,
  port: Number(process.env.PGPORT_ADMIN || process.env.PGPORT),
  user: process.env.PGUSER_ADMIN || process.env.USER,
  database: 'postgres',
});
const listScratchDbs = async () => {
  const pool = adminPool();
  try {
    return (await pool.query("SELECT datname FROM pg_database WHERE datname LIKE 'pmo_test_%'")).rows.map((r) => r.datname).sort();
  } finally {
    await pool.end();
  }
};
const withEnv = async (patch, fn) => {
  const saved = {};
  for (const k of Object.keys(patch)) {
    saved[k] = process.env[k];
    if (patch[k] === undefined) delete process.env[k];
    else process.env[k] = patch[k];
  }
  try {
    await fn();
  } finally {
    for (const k of Object.keys(patch)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
};

const P1 = await freePort();
let P2 = await freePort();
if (P2 === P1) P2 = await freePort();

// 1. PGPORT_ADMIN lệch cluster phải reject trước mọi SQL (không tạo DB mới).
await check('PGPORT_ADMIN mismatch rejects before SQL', async () => {
  const before = await listScratchDbs();
  let code = '';
  await withEnv({ PGPORT_ADMIN: '54399' }, async () => {
    try {
      await scratch({ port: P1, prefix: 't03_mismatch' });
    } catch (e) {
      code = e.code || e.message;
    }
  });
  assert.match(String(code), /MISMATCH/, `phải ném MISMATCH, got: ${code}`);
  assert.deepEqual(await listScratchDbs(), before, 'không được tạo DB khi guard từ chối');
});

// 2. Backup trỏ pmo phải reject (không chạm SQL).
await check('backup pmo rejects before SQL', async () => {
  await withEnv({ BACKUP_DATABASE_URL: `postgresql://pmo_user:x@127.0.0.1:${process.env.PGPORT}/pmo` }, async () => {
    assert.throws(() => psqlQuery('SELECT 1'), (e) => {
      assert.match(String(e.code || e.message), /MISMATCH|FORBIDDEN/, `sai loại: ${e.code} ${e.message}`);
      return true;
    });
  });
});

// 3. extraEnv độc không đổi được target; start sạch vẫn lên đúng DB.
let s = null;
await check('malicious extraEnv cannot retarget; clean start serves owned DB', async () => {
  s = await scratch({ port: P1, prefix: 't03_extra' });
  const beforeUrl = s.env.DATABASE_URL;
  await assert.rejects(s.start({ DATABASE_URL: 'postgresql://evil@127.0.0.1:9/pmo_test_evil' }), /MISMATCH|DATABASE_URL/);
  assert.equal(s.env.DATABASE_URL, beforeUrl, 'target phải bất biến sau extraEnv độc');
  await s.start({});
  const row = (await s.db.query('SELECT current_database() AS d')).rows[0];
  assert.equal(row.d, s.name, 'pool phục vụ đúng ownedDB');
  const login = await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  assert.equal(login.status, 200, 'server scratch login được');
});

// 4. Bootstrap cấp grants đúng ownedDB cho app role.
await check('app role granted on ownedDB', async () => {
  assert.ok(s, 'cần scratch ở case 3');
  const app = new pg.Pool({ connectionString: s.env.APP_DATABASE_URL });
  try {
    const db = (await app.query('SELECT current_database() AS d')).rows[0].d;
    assert.equal(db, s.name, 'app pool đúng ownedDB');
    const n = (await app.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
    assert.ok(Number.isInteger(n), 'app đọc được bảng users (grants đủ)');
  } finally {
    await app.end();
  }
  await s.close();
  s = null;
});

// 5. waitForServer chờ /api/ready: stub health-200/ready-503 phải timeout rõ ràng.
await check('ready degraded times out explicitly (not health-only)', async () => {
  const { spawn } = await import('node:child_process');
  const stubPath = `${process.cwd()}/tests/e2e/.t03-stub-${process.pid}.mjs`;
  const { writeFileSync, rmSync } = await import('node:fs');
  writeFileSync(stubPath, `import http from 'node:http';http.createServer((q,r)=>{r.setHeader('Content-Type','application/json');if(q.url==='/api/health'){r.end('{"status":"ok"}');return;}r.statusCode=503;r.end('{"status":"degraded"}');}).listen(${P2},'127.0.0.1',()=>console.log('UP'));setTimeout(()=>process.exit(0),60000);`);
  const stub = spawn(process.execPath, [stubPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('stub không lên')), 10000);
      stub.stdout.on('data', (d) => { if (String(d).includes('UP')) { clearTimeout(t); resolve(); } });
    });
    const t0 = Date.now();
    let msg = '';
    try {
      await waitForServer(`http://127.0.0.1:${P2}`, 4000, 250);
    } catch (e) {
      msg = e.message;
    }
    const elapsed = Date.now() - t0;
    assert.ok(msg, 'phải timeout khi ready 503 (health-only là sai)');
    assert.match(msg, /ready|503|degraded/i, `thông báo phải nêu readiness: ${msg.slice(0, 200)}`);
    assert.ok(elapsed >= 3000 && elapsed < 15000, `timeout rõ ràng (~4s), got ${elapsed}ms`);
  } finally {
    stub.kill('SIGTERM');
    rmSync(stubPath, { force: true });
  }
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
