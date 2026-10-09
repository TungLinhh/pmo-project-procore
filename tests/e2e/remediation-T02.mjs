// T02 — runner sở hữu scratch riêng. Chạy TRỰC TIẾP (harness chưa xong):
//   node tests/e2e/remediation-T02.mjs
// Lượt đỏ phải là assertion manifest xác minh (giá trị thật), không phải import/setup.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${e.message.split('\n')[0]}`);
  }
};

const CLI = ['scripts/with-test-db.mjs'];
const cleanEnv = () => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) {
    if (/^(DATABASE_URL|APP_DATABASE_URL|BACKUP_DATABASE_URL|PG|DB_|BASE_URL|E2E_|PORT|UPLOADS_DIR|BACKUP_DIR)$/.test(k)
      || /^(PG|DB_)/.test(k) || /API_KEY|SECRET|TOKEN/.test(k)) delete e[k];
  }
  e.NODE_ENV = 'test';
  e.AI_MOCK = '1';
  return e;
};
const runCli = (extraArgs, extraEnv = {}, timeout = 600_000) => {
  try {
    const out = execFileSync(process.execPath, [...CLI, ...extraArgs], {
      env: { ...cleanEnv(), ...extraEnv }, encoding: 'utf8', timeout,
    });
    return { status: 0, out, err: '' };
  } catch (e) {
    return { status: e.status ?? 1, out: String(e.stdout ?? ''), err: String(e.stderr ?? e.message) };
  }
};
const manifestOf = (out) => {
  const m = String(out).match(/^MANIFEST (.+)$/m);
  assert.ok(m, `harness không in MANIFEST (thiếu manifest xác minh): ${String(out).slice(-500)}`);
  const manifest = JSON.parse(readFileSync(m[1], 'utf8'));
  return { path: m[1], manifest };
};

// 1. Cấu hình sai (trỏ pmo vận hành) bị từ chối trước mọi I/O.
{
  const r = runCli(['--task', 'T02', '--', process.execPath, '-e', 'process.exit(0)'], {
    DATABASE_URL: 'postgresql://pmo_user:x@127.0.0.1:5433/pmo',
    BASE_URL: 'http://127.0.0.1:3000',
  }, 60_000);
  check('operational pointers refused before I/O', () => {
    assert.notEqual(r.status, 0, 'phải fail');
    assert.ok(!/^MANIFEST /m.test(r.out), 'không được có manifest khi từ chối');
  });
}

// 2. Cổng HTTP bận (server cũ trả health 200) phải fail, không attach, không chạy lệnh.
{
  const stubPath = join(tmpdir(), `t02-stub-${process.pid}.mjs`);
  writeFileSync(stubPath, `
    import http from 'node:http';
    const port = Number(process.argv[2]);
    http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/health') { res.end(JSON.stringify({ status: 'ok' })); return; }
      res.statusCode = 503; res.end(JSON.stringify({ status: 'not-ready' }));
    }).listen(port, '127.0.0.1', () => console.log('STUB_UP ' + port));
    setTimeout(() => process.exit(0), 240000);
  `);
  const { spawn } = await import('node:child_process');
  const port = 34901;
  const stubProc = spawn(process.execPath, [stubPath, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('stub không lên')), 15000);
    stubProc.stdout.on('data', (d) => { if (String(d).includes('STUB_UP')) { clearTimeout(t); resolve(); } });
    stubProc.on('exit', () => { clearTimeout(t); reject(new Error('stub chết sớm')); });
  });
  const spy = join(tmpdir(), `t02-spy-${process.pid}.txt`);
  try {
    const r = runCli(['--task', 'T02', '--http-port', String(port), '--',
      process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(spy)}, 'ran')`],
    {}, 300_000);
    check('busy HTTP port fails without attaching old server', () => {
      assert.notEqual(r.status, 0, `phải fail khi cổng bận (status=${r.status})`);
      assert.ok(!existsSync(spy), 'lệnh task không được chạy khi cổng bận');
      assert.ok(!/^MANIFEST /m.test(r.out), 'không được có manifest khi fail');
    });
  } finally {
    stubProc.kill('SIGTERM');
    rmSync(stubPath, { force: true });
    rmSync(spy, { force: true });
  }
}

// 3. --build-only xanh + manifest xác minh đầy đủ.
{
  const r = runCli(['--task', 'T02', '--build-only'], {}, 600_000);
  check('build-only succeeds with verification manifest', () => {
    assert.equal(r.status, 0, `build-only phải xanh: ${r.err.slice(-800)}`);
    const { manifest } = manifestOf(r.out);
    assert.ok(manifest.nonce && manifest.nonce.length >= 8, 'nonce thật');
    assert.ok(manifest.dbName.includes(manifest.nonce), 'dbName chứa nonce');
    assert.equal(manifest.sqlNonce, manifest.nonce, 'SQL marker nonce');
    assert.equal(manifest.httpNonce, manifest.nonce, 'HTTP marker nonce');
    assert.equal(manifest.sqlNonce, manifest.httpNonce, 'nonce SQL===HTTP');
    assert.equal(manifest.appSuperuser, false, 'app role không superuser');
    assert.equal(manifest.waitedEndpoint, '/api/ready', 'chờ ready, không phải health-only');
    assert.equal(manifest.readyStatus, 200, 'ready 200');
    assert.equal(manifest.healthStatus, 200, 'health 200');
    for (const ch of ['owner', 'app', 'backup']) {
      assert.equal(manifest.channels[ch].database, manifest.dbName, `kênh ${ch} cùng database`);
      assert.equal(manifest.channels[ch].port, manifest.pgPort, `kênh ${ch} cùng port`);
    }
    assert.equal(manifest.channels.admin.host, '127.0.0.1', 'kênh admin cùng host');
    assert.equal(manifest.channels.admin.port, manifest.pgPort, 'kênh admin cùng cluster');
    assert.equal(manifest.build?.distOk, true, 'build tạm xanh');
    for (const p of manifest.cleanup.removed) {
      assert.ok(p.startsWith(tmpdir()) || p.startsWith('/tmp/opencode/'), `chỉ dọn tmp: ${p}`);
      assert.ok(!existsSync(p), `đã dọn thật: ${p}`);
    }
    assert.deepEqual(manifest.cleanup.operationalTouched, [], 'không chạm path vận hành');
  });
}

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
