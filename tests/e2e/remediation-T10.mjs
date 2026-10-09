// T10 — backend lifecycle evidence guard. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T10 -- node tests/e2e/remediation-T10.mjs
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
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const code = `T10-SYN-${nonce.slice(0, 6).toUpperCase()}`;
await owner.query("INSERT INTO materials (project_id, material_code, name_vi, procurement_status) VALUES ($1,$2,'T10 vat tu','MSB_APPROVED') ON CONFLICT DO NOTHING", [pid, code]);
const mat = (await owner.query('SELECT id FROM materials WHERE project_id = $1 AND material_code = $2', [pid, code])).rows[0];

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const tech = await login('technical@hbg.com');
const outsider = await login(`admin2-${nonce}@test.local`);
const lifecycle = async (token, id, body) => {
  const r = await fetch(`${BASE}/api/materials/${id}/lifecycle`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data, reqId: r.headers.get('x-request-id') };
};
const rowOf = async () => (await owner.query('SELECT procurement_status, po_number, acceptance_result FROM materials WHERE id = $1', [mat.id])).rows[0];
const auditCount = async () => Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type='material' AND resource_id=$1", [mat.id])).rows[0].n);

await check('thiếu PO → 422, row/audit không đổi, có mã yêu cầu', async () => {
  const beforeRow = await rowOf();
  const beforeAudit = await auditCount();
  const r = await lifecycle(pm, mat.id, { to_status: 'PO_ISSUED', expected_status: 'MSB_APPROVED' });
  assert.equal(r.status, 422, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
  assert.ok(r.reqId, 'thiếu X-Request-ID');
  assert.deepEqual(await rowOf(), beforeRow, 'row bị đổi dù 422');
  assert.equal(await auditCount(), beforeAudit, 'audit bị ghi dù 422');
});
await check('PO rỗng/khoảng trắng → 422', async () => {
  const r = await lifecycle(pm, mat.id, { to_status: 'PO_ISSUED', expected_status: 'MSB_APPROVED', po_number: '   ' });
  assert.equal(r.status, 422, `got ${r.status}`);
});
await check('PO tay persist đúng input', async () => {
  const r = await lifecycle(pm, mat.id, { to_status: 'PO_ISSUED', expected_status: 'MSB_APPROVED', po_number: 'PO-T10-001' });
  assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
  assert.equal((await rowOf()).po_number, 'PO-T10-001');
});
await check('thiếu result → 422, row/audit không đổi', async () => {
  for (const to of ['IN_TRANSIT', 'DELIVERED']) {
    const cur = (await rowOf()).procurement_status;
    const r = await lifecycle(pm, mat.id, { to_status: to, expected_status: cur });
    assert.equal(r.status, 200, `${to}: got ${r.status}`);
  }
  const beforeRow = await rowOf();
  const beforeAudit = await auditCount();
  const r = await lifecycle(pm, mat.id, { to_status: 'ACCEPTED', expected_status: 'DELIVERED' });
  assert.equal(r.status, 422, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
  assert.ok(r.reqId, 'thiếu X-Request-ID');
  assert.deepEqual(await rowOf(), beforeRow, 'row bị đổi dù 422');
  assert.equal(await auditCount(), beforeAudit, 'audit bị ghi dù 422');
});
await check('FAIL tay persist đúng input', async () => {
  const r = await lifecycle(pm, mat.id, { to_status: 'ACCEPTED', expected_status: 'DELIVERED', acceptance_result: 'FAIL', note: 'T10 bb' });
  assert.equal(r.status, 200, `got ${r.status}`);
  assert.equal((await rowOf()).acceptance_result, 'FAIL');
});
await check('expected_status cũ → 409', async () => {
  const r = await lifecycle(pm, mat.id, { to_status: 'PO_ISSUED', expected_status: 'MSB_APPROVED', po_number: 'PO-T10-002' });
  assert.equal(r.status, 409, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
});
await check('role không phép 403', async () => {
  const r = await lifecycle(tech, mat.id, { to_status: 'PO_ISSUED', expected_status: 'ACCEPTED', po_number: 'PO-T10-003' });
  assert.equal(r.status, 403, `got ${r.status}`);
});
await check('tenant khác 404', async () => {
  const r = await lifecycle(outsider, mat.id, { to_status: 'PO_ISSUED', expected_status: 'ACCEPTED', po_number: 'PO-T10-004' });
  assert.equal(r.status, 404, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
});
await owner.end();

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
