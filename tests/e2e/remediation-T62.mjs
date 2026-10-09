// T62 — dev dependency patch/minor (DEP01a: shell-quote, source-map-js).
// Chạy dưới harness (không cần DB nhưng cần cwd repo + registry):
//   node scripts/with-test-db.mjs --task T62 -- node tests/e2e/remediation-T62.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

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
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const gteSemver = (a, b) => {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return true;
};
const npmLs = (pkg) => JSON.parse(execFileSync('npm', ['ls', pkg, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 }).trim());

await check('shell-quote ở range đã vá (>=1.11.0)', () => {
  const j = npmLs('shell-quote');
  const vers = new Set();
  const walk = (n) => { for (const [k, v] of Object.entries(n?.dependencies || {})) { if (k === 'shell-quote') vers.add(v.version); walk(v); } };
  walk(j);
  assert.ok(vers.size > 0, 'không thấy shell-quote');
  for (const v of vers) assert.ok(gteSemver(v, '1.11.0'), `chưa vá: ${v}`);
  console.log(`    shell-quote: ${[...vers].join(', ')}`);
});
await check('source-map-js ở range đã vá (>=1.2.2)', () => {
  const j = npmLs('source-map-js');
  const vers = new Set();
  const walk = (n) => { for (const [k, v] of Object.entries(n?.dependencies || {})) { if (k === 'source-map-js') vers.add(v.version); walk(v); } };
  walk(j);
  assert.ok(vers.size > 0, 'không thấy source-map-js');
  for (const v of vers) assert.ok(gteSemver(v, '1.2.2'), `chưa vá: ${v}`);
  console.log(`    source-map-js: ${[...vers].join(', ')}`);
});
await check('newline fixture: quote giữ nguyên 1 token, không thực thi', async () => {
  const proof = join(tmpdir(), `t62-pwned-${process.pid}`);
  const sq = await import('shell-quote');
  const evil = `a\ntouch ${proof}`;
  const q = sq.quote([evil]);
  assert.ok(/^'/.test(q) && /'$/.test(q) && q.includes('\n'), `phải quote nguyên khối: ${JSON.stringify(q).slice(0, 80)}`);
  assert.deepEqual(sq.parse(q), [evil], 'round-trip phải 1 token (shell không tách lệnh)');
  assert.ok(!existsSync(proof), 'KHÔNG được thực thi khi kiểm');
});
await check('vite build tmp xanh + source-map hợp lệ', () => {
  const out = mkdtempSync(join(tmpdir(), 't62-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false', '--sourcemap', 'true'], { cwd: ROOT, encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu index.html');
  const maps = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.map'));
  assert.ok(maps.length > 0, 'thiếu source-map');
  for (const m of maps.slice(0, 3)) {
    const sm = JSON.parse(readFileSync(join(out, 'assets', m), 'utf8'));
    assert.ok(typeof sm.mappings === 'string' && Array.isArray(sm.sources), `map hỏng: ${m}`);
  }
});
await check('vite dev lên ở cổng scratch riêng', async () => {
  const port = await new Promise((resolve, reject) => {
    const tryOne = () => {
      const p = 34500 + Math.floor(Math.random() * 1000);
      const s = net.connect({ host: '127.0.0.1', port: p }, () => { s.destroy(); tryOne(); });
      s.on('error', () => resolve(p));
      s.setTimeout(1500, () => { s.destroy(); resolve(p); });
    };
    setTimeout(() => reject(new Error('no port')), 15000);
    tryOne();
  });
  const dev = spawn('npm', ['run', 'dev', '--workspace=frontend', '--', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let up = false;
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) { up = true; break; }
      } catch {}
      if (dev.exitCode !== null) throw new Error(`vite dev chết sớm (exit ${dev.exitCode})`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, 'vite dev không lên ở cổng riêng');
  } finally {
    dev.kill('SIGKILL');
  }
});
await check('audit: hết 2 advisory dev (không bỏ qua)', () => {
  let j;
  try {
    j = JSON.parse(execFileSync('npm', ['audit', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 180000 }));
  } catch (e) {
    j = JSON.parse(String(e.stdout || '{}'));
  }
  const vulns = j.vulnerabilities || j.advisories || {};
  const ids = Object.keys(vulns);
  assert.ok(!ids.includes('shell-quote'), 'shell-quote còn advisory');
  assert.ok(!ids.includes('source-map-js'), 'source-map-js còn advisory');
  console.log(`    còn lại (cho T63): ${ids.join(', ') || 'sạch'}`);
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
