// T04 — khóa runner và demo HTTP/SQL. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T04 -- node tests/e2e/remediation-T04.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
    if (db) assert.match(db, /^pmo_test_/, `${t.file}: DB scratch, got ${db}`);
  }
});

// 4. demo-guided external: HTTP trỏ DB khác (không có marker) bị reject trước POST.
await check('demo-guided rejects HTTP pointing at another DB', async () => {
  const stubPort = 34911;
  const stub = spawn(process.execPath, ['-e', `
    import('node:http').then(({default:http})=>{http.createServer((q,r)=>{r.setHeader('Content-Type','application/json');
      if(q.url==='/api/auth/login'){r.end(JSON.stringify({token:'stub'}));return;}
      if(q.url==='/api/projects'){r.end('[]');return;}
      r.end('{}');}).listen(${stubPort},'127.0.0.1',()=>console.log('UP'));});
    setTimeout(()=>process.exit(0),120000);`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const work = join(tmpdir(), `t04-guided-${process.pid}`);
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('stub không lên')), 10000);
      stub.stdout.on('data', (d) => { if (String(d).includes('UP')) { clearTimeout(t); resolve(); } });
    });
    mkdirSync(join(work, '.demo'), { recursive: true });
    writeFileSync(join(work, '.demo', 'runtime.json'), JSON.stringify({ DATABASE_URL: process.env.DATABASE_URL }));
    // Gieo DEMO-GUIDED vào scratch (chân SQL đủ) để buộc attestation phải kiểm
    // CHÂN HTTP: stub trả projects rỗng → marker lệch → reject "HTTP trỏ DB khác".
    const { default: pg } = await import('pg');
    const setup = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const ten = (await setup.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0];
    await setup.query("INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1,'DEMO-GUIDED','T04 probe','T04 probe') ON CONFLICT DO NOTHING", [ten.id]);
    await setup.end();
    const t0 = Date.now();
    const guidedAbs = join(process.cwd(), 'tests/e2e/demo-guided.mjs');
    const r = run(process.execPath, [guidedAbs], {
      DEMO_GUIDED_EXTERNAL: '1', BASE_URL: `http://127.0.0.1:${stubPort}`,
    }, { cwd: work, timeout: 120000 });
    const cleaner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await cleaner.query("DELETE FROM projects WHERE code='DEMO-GUIDED' AND name_vi='T04 probe'").catch(() => {});
    await cleaner.end();
    assert.notEqual(r.status, 0, 'phải fail khi HTTP không cùng DB');
    assert.match(r.out, /HTTP trỏ DB khác/, `phải nêu đúng chân HTTP: ${r.out.slice(-600)}`);
    assert.ok(Date.now() - t0 < 90000, 'reject trước luồng browser nặng');
  } finally {
    stub.kill('SIGTERM');
    rmSync(work, { recursive: true, force: true });
  }
});

// 5. demo-guided từ chối DATABASE_URL pmo trước khi ghi.
await check('demo-guided refuses DATABASE_URL pmo before writes', async () => {
  const t0 = Date.now();
  const guidedAbs = join(process.cwd(), 'tests/e2e/demo-guided.mjs');
  const r = run(process.execPath, [guidedAbs], {
    DATABASE_URL: 'postgresql://pmo_user:x@127.0.0.1:5433/pmo',
  }, { timeout: 60000 });
  assert.notEqual(r.status, 0, 'phải fail');
  assert.match(r.out, /refus|từ chối|operational/i, `phải nêu lý do: ${r.out.slice(-400)}`);
  assert.ok(Date.now() - t0 < 60000, 'từ chối trước scratch/writes');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
