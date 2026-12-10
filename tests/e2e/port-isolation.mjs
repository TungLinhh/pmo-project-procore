import '../tools/require-test-target.mjs';
// Cách ly cổng HTTP: hai phiên chạy cùng một bài không được tranh một cổng.
// Ca A chứng minh scratch() tự tìm cổng khác khi cổng cơ sở bận; Ca B chứng
// minh --http-port của harness vẫn là ghim cứng (bận là fail, không attach vào
// server lạ); Ca C chứng minh cổng bị cấm vẫn bị từ chối sau khi dò.
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { scratch } from './support/scratch.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const results = [];
// Ca treo là ca đỏ tệ nhất: biến nó thành lỗi có thời hạn, không treo cả bộ.
// Hạn chờ phải ngắn hơn trần 180s của run-all-e2e để báo lỗi kịp trước khi bị kill.
const CHECK_TIMEOUT_MS = 120000;
async function check(name, fn) {
  let timer;
  try {
    await Promise.race([
      fn(),
      // Hẹn giờ phải được clear trong finally: để lại thì mỗi ca giữ event loop
      // sống thêm đủ hạn chờ, và bộ chạy (trần 180s/bài) SIGKILL đúng tiến trình
      // đã in "3/3 PASS" (đo 2026-12-10: SIGKILL ở 184s, log đã có PASS; ba hẹn
      // giờ 180s còn treo là nguyên nhân, không phải bài chậm).
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`quá hạn ${CHECK_TIMEOUT_MS / 1000}s`)), CHECK_TIMEOUT_MS); }),
    ]);
    results.push({ name, ok: true });
    console.log(`  ✅ ${name}`);
  } catch (e) {
    results.push({ name, ok: false, detail: e.message });
    console.log(`  ❌ ${name}: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }
}

// Server tạm trả /api/health 200 (giả lập phiên khác đang chạy) và ghi lại mọi path đã nhận.
async function holdHttpPort(from) {
  for (let p = from; p < from + 100; p++) {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push(req.url);
      res.writeHead(req.url === '/api/health' ? 200 : 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    });
    const ok = await new Promise((r) => {
      server.once('error', () => r(false));
      server.listen(p, '127.0.0.1', () => r(true));
    });
    if (ok) return { port: p, server, seen };
  }
  throw new Error(`không giữ được cổng HTTP từ ${from}`);
}

await check('A: hai scratch() song song khi cổng cơ sở bận → hai cổng khác nhau, cả hai /api/health 200', async () => {
  const held = await holdHttpPort(3610);
  let a, b;
  try {
    [a, b] = await Promise.all([
      scratch({ port: held.port, prefix: 'iso_a' }),
      scratch({ port: held.port, prefix: 'iso_b' }),
    ]);
    await Promise.all([a.start(), b.start()]);
    const pa = new URL(a.base).port;
    const pb = new URL(b.base).port;
    assert.notEqual(pa, pb, `hai scratch dùng chung cổng ${pa}`);
    assert.notEqual(pa, String(held.port), 'scratch A attach vào cổng đang bận');
    assert.notEqual(pb, String(held.port), 'scratch B attach vào cổng đang bận');
    for (const s of [a, b]) {
      const r = await fetch(`${s.base}/api/health`);
      assert.equal(r.status, 200, `health ${s.base}: HTTP ${r.status}`);
    }
  } finally {
    held.server.closeAllConnections?.();
    await Promise.allSettled([a?.close(), b?.close()]);
    await new Promise((r) => held.server.close(r));
  }
});

await check('B: --http-port ghim vào cổng bận → harness fail ngay, không attach', async () => {
  const stub = await holdHttpPort(3630);
  try {
    const child = spawn(process.execPath, [
      'scripts/with-test-db.mjs', '--task', 'T57', '--http-port', String(stub.port),
      '--', process.execPath, '-e', 'process.exit(0)',
    ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const code = await new Promise((r) => child.on('exit', (c, sig) => r(sig ? 128 : (c ?? 1))));
    assert.notEqual(code, 0, `harness phải fail khi cổng bận, exit=${code}`);
    assert.match(out, new RegExp(`cổng HTTP ${stub.port} đã bận`), out.slice(-800));
    assert.ok(stub.seen.includes('/api/health'), `harness phải dò đúng cổng ${stub.port}`);
    const foreign = stub.seen.filter((u) => u !== '/api/health');
    assert.deepEqual(foreign, [], `tail:${foreign.join(',')}`);
  } finally {
    await new Promise((r) => stub.server.close(r));
  }
});

await check('C: cổng cơ sở bị cấm (3000) vẫn bị từ chối', async () => {
  await assert.rejects(scratch({ port: 3000 }), (e) =>
    /MISSING_CONFIG|FORBIDDEN/.test(String(e.code || e.message)) && /3000/.test(e.message));
});

const failed = results.filter((r) => !r.ok);
console.log(`\n=== PORT ISOLATION: ${results.length - failed.length}/${results.length} PASS ===`);
if (failed.length) process.exitCode = 1;
