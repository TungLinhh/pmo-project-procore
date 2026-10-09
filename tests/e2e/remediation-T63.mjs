// T63 — runtime proxy/IP patch/minor (DEP01b: proxy-addr, ip-address).
//   node scripts/with-test-db.mjs --task T63 -- node tests/e2e/remediation-T63.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
const versionsOf = (pkg) => {
  const j = npmLs(pkg);
  const vers = new Set();
  const walk = (n) => { for (const [k, v] of Object.entries(n?.dependencies || {})) { if (k === pkg) vers.add(v.version); walk(v); } };
  walk(j);
  return [...vers];
};

await check('proxy-addr ở range đã vá (>=2.0.8)', () => {
  const vers = versionsOf('proxy-addr');
  assert.ok(vers.length, 'không thấy proxy-addr');
  for (const v of vers) assert.ok(gteSemver(v, '2.0.8'), `chưa vá: ${v}`);
  console.log(`    proxy-addr: ${vers.join(', ')}`);
});
await check('ip-address ở range đã vá (>=10.7.1)', () => {
  const vers = versionsOf('ip-address');
  assert.ok(vers.length, 'không thấy ip-address');
  for (const v of vers) assert.ok(gteSemver(v, '10.7.1'), `chưa vá: ${v}`);
  console.log(`    ip-address: ${vers.join(', ')}`);
});
await check('mapped-v4 tin theo subnet, cross-family không allowlist', async () => {
  const { default: proxyaddr } = await import('proxy-addr');
  const trustV4 = proxyaddr.compile('127.0.0.1');
  assert.equal(trustV4('::ffff:127.0.0.1'), true, 'IPv4-mapped phải tin theo subnet v4');
  assert.equal(trustV4('::1'), false, 'cross-family không allowlist');
  assert.equal(trustV4('9.9.9.9'), false, 'ngoài subnet không tin');
});
await check('ip-address parse đúng họ', async () => {
  const mod = await import('ip-address');
  const { Address4, Address6 } = mod.default || mod;
  assert.ok(Address4.isValid('127.0.0.1'), 'v4 valid');
  const mapped = new Address6('::ffff:127.0.0.1');
  assert.ok(Address6.isValid('::ffff:127.0.0.1'), 'mapped valid');
  assert.ok(mapped.is4(), 'mapped nhận diện v4');
  assert.ok(!new Address6('::1').is4(), '::1 không phải v4');
});
await check('rate-limit giữ max, X-Forwarded-For giả không bypass (mặc định không trust)', async () => {
  const { scratch } = await import('./support/scratch.mjs');
  const port = await new Promise((resolve, reject) => {
    const tryOne = () => {
      const p = 34800 + Math.floor(Math.random() * 800);
      const s = net.connect({ host: '127.0.0.1', port: p }, () => { s.destroy(); tryOne(); });
      s.on('error', () => resolve(p));
      s.setTimeout(1500, () => { s.destroy(); resolve(p); });
    };
    setTimeout(() => reject(new Error('no port')), 15000);
    tryOne();
  });
  const s = await scratch({ port, prefix: 't63_ratelimit' });
  await s.start({ LOGIN_RATE_MAX: '2' });
  try {
    const tryLogin = (xff) => fetch(`${s.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(xff ? { 'X-Forwarded-For': xff } : {}) },
      body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
    }).then((r) => r.status);
    assert.equal(await tryLogin(), 200, 'login 1');
    assert.equal(await tryLogin(), 200, 'login 2');
    assert.equal(await tryLogin(), 429, 'login 3 vượt max phải 429');
    assert.equal(await tryLogin('9.9.9.9'), 429, 'XFF giả không bypass (mặc định không trust proxy)');
  } finally {
    await s.close();
  }
});
await check('JWT/ready/authed-GET giữ nguyên', async () => {
  const r = await fetch(`${process.env.BASE_URL}/api/ready`);
  assert.equal(r.status, 200, `ready: ${r.status}`);
  const login = await (await fetch(`${process.env.BASE_URL}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert.ok(login.token, 'thiếu JWT');
  const list = await fetch(`${process.env.BASE_URL}/api/projects`, { headers: { Authorization: `Bearer ${login.token}` } });
  assert.equal(list.status, 200, `projects: ${list.status}`);
});
await check('audit: sạch cả 5 advisory DEP01 (không bỏ qua)', () => {
  let j;
  try {
    j = JSON.parse(execFileSync('npm', ['audit', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 180000 }));
  } catch (e) {
    j = JSON.parse(String(e.stdout || '{}'));
  }
  const ids = Object.keys(j.vulnerabilities || j.advisories || {});
  for (const id of ['shell-quote', 'proxy-addr', 'ip-address', 'source-map-js', 'concurrently']) {
    assert.ok(!ids.includes(id), `${id} còn advisory`);
  }
  console.log(`    audit còn: ${ids.join(', ') || 'sạch'}`);
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
