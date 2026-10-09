// T07 — mapping history/snapshot reads (PERM02). Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T07 -- node tests/e2e/remediation-T07.mjs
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
const call = async (token, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data, ct: r.headers.get('content-type') || '' };
};
const bodies = [];
const rec = (r) => bodies.push(JSON.stringify(r.data));

const ceo = await login('ceo@hbg.com');
const pm = await login('pm@hbg.com');
const site = await login('site@hbg.com');
const admin = await login('admin@hbg.com');
const outsider = await login(`admin2-${nonce}@test.local`);

// Tạo một snapshot thật (admin) để GET theo id có hợp đồng thật.
const created = await call(admin, 'POST', `/api/projects/${pid}/snapshots`, { reason: 'T07 mapping probe' });
await check('POST snapshot admin 201 (làm fixture id)', () => assert.equal(created.status, 201, `got ${created.status}: ${JSON.stringify(created.data).slice(0, 200)}`));
const snapId = created.data?.id;
assert.ok(snapId, 'thiếu snapshot id');

for (const [who, token, want] of [['ceo', ceo, 200], ['pm-member', pm, 200]]) {
  for (const p of [`/api/projects/${pid}/history`, `/api/projects/${pid}/snapshots`, `/api/projects/${pid}/snapshots/${snapId}`]) {
    const r = await call(token, 'GET', p);
    rec(r);
    await check(`${who} GET 200 ${p.split('/').pop()}`, () => assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 200)}`));
  }
}
await check('snapshot shape có id + hash', () => {
  assert.equal(created.data.id, snapId);
  assert.ok(created.data.content_hash || created.data.hash_valid !== undefined, 'thiếu trường hash');
});
{
  const r = await call(pm, 'GET', `/api/projects/${pid}/answer-evidence/999999`);
  rec(r);
  await check('member GET evidence thiếu → 404 JSON (qua mapping tới handler)', () => {
    assert.equal(r.status, 404, `got ${r.status}`);
    assert.ok(r.ct.includes('json'), `phải JSON: ${r.ct}`);
  });
}
{
  const r = await call(pm, 'GET', '/api/project-history/coverage');
  rec(r);
  await check('member GET coverage 200', () => {
    assert.equal(r.status, 200, `got ${r.status}`);
    assert.ok(Array.isArray(r.data), 'coverage phải là mảng');
  });
}
for (const p of [`/api/projects/${pid}/history`, `/api/projects/${pid}/snapshots`]) {
  const r = await call(site, 'GET', p);
  rec(r);
  await check(`site GET 403 lý do thật ${p.split('/').pop()}`, () => {
    assert.equal(r.status, 403, `got ${r.status}`);
    assert.ok(!JSON.stringify(r.data).includes('no permission rule'), `phải lý do matrix/local: ${JSON.stringify(r.data).slice(0, 160)}`);
  });
}
for (const p of [`/api/projects/${pid}/history`, `/api/projects/${pid}/snapshots`, `/api/projects/${pid}/snapshots/${snapId}`]) {
  const r = await call(outsider, 'GET', p);
  await check(`tenant khác 404 ${p.split('/').pop()}`, () => assert.equal(r.status, 404, `got ${r.status}`));
}
{
  const r = await call(outsider, 'GET', '/api/project-history/coverage');
  await check('coverage tenant2 không lọt marker tenant1', () => {
    assert.equal(r.status, 200, `got ${r.status}`);
    assert.ok(!(r.data || []).some((x) => x.project_id === pid), 'lọt project tenant khác');
  });
}
{
  const r = await call(site, 'POST', `/api/projects/${pid}/snapshots`, { reason: 'site capture' });
  await check('site POST snapshot 403', () => assert.equal(r.status, 403, `got ${r.status}`));
}
{
  const r = await call(admin, 'GET', `/api/projects/${pid}/history-nope`);
  await check('API lạ fail-closed JSON 404', () => {
    assert.equal(r.status, 404, `got ${r.status}`);
    assert.ok(r.ct.includes('json'), `phải JSON không SPA: ${r.ct}`);
  });
}
await check('không còn "no permission rule" ở history reads', () => {
  assert.ok(!bodies.some((b) => b.includes('no permission rule')), 'vẫn còn mapping thiếu');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
