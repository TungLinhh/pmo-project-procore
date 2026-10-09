// T06 — mapping executive GET (PERM01). Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T06 -- node tests/e2e/remediation-T06.mjs
import assert from 'node:assert/strict';
import pg from 'pg';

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
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project (harness fixture)');
await owner.end();

const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'admin123' }),
  });
  assert.equal(r.status, 200, `login ${email}: HTTP ${r.status}`);
  return (await r.json()).token;
};
const get = async (token, path) => {
  const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  let body = null;
  try { body = await r.json(); } catch {}
  return { status: r.status, body };
};
const bodies = [];
const PATHS = ['digest?model_off=1', 'timeline', 'holds'].map((p) => `/api/projects/${pid}/executive/${p}`);

const ceo = await login('ceo@hbg.com');
const pm = await login('pm@hbg.com');
const site = await login('site@hbg.com');
const admin = await login('admin@hbg.com');
const outsider = await login(`admin2-${nonce}@test.local`);

for (const p of PATHS) {
  const r = await get(ceo, p);
  bodies.push(JSON.stringify(r.body));
  await check(`CEO 200 ${p}`, () => assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`));
}
for (const p of PATHS) {
  const r = await get(pm, p);
  bodies.push(JSON.stringify(r.body));
  await check(`PM member 200 ${p}`, () => assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`));
}
for (const p of PATHS) {
  const r = await get(site, p);
  bodies.push(JSON.stringify(r.body));
  await check(`site matrix-403 (not missing-mapping) ${p}`, () => {
    assert.equal(r.status, 403, `site control.read=false phải 403, got ${r.status}`);
    assert.ok(!JSON.stringify(r.body).includes('no permission rule'), `phải là lý do matrix, got: ${JSON.stringify(r.body).slice(0, 160)}`);
  });
}
for (const p of PATHS) {
  const r = await get(outsider, p);
  await check(`tenant khác 404 ${p}`, () => assert.equal(r.status, 404, `got ${r.status}`));
}
{
  const r = await get(admin, '/api/projects/999999/executive/digest?model_off=1');
  await check('sai dự án 404', () => assert.equal(r.status, 404, `got ${r.status}`));
}
await check('không còn "no permission rule" ở 3 GET', () => {
  assert.ok(!bodies.some((b) => b.includes('no permission rule')), 'vẫn còn mapping thiếu');
});
{
  const post = await fetch(`${BASE}/api/projects/${pid}/executive/digest`, {
    method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: '{}',
  });
  await check('write không map vẫn 403/404 JSON (không wildcard)', () => {
    assert.ok([403, 404].includes(post.status), `got ${post.status}`);
    const ct = post.headers.get('content-type') || '';
    assert.ok(ct.includes('json'), `phải JSON, got ${ct}`);
  });
  const w = await fetch(`${BASE}/api/projects/${pid}/pillar-gates`, {
    method: 'PUT', headers: { Authorization: `Bearer ${site}`, 'Content-Type': 'application/json' }, body: '{}',
  });
  await check('site PUT control.write vẫn 403', () => assert.equal(w.status, 403, `got ${w.status}`));
}

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
