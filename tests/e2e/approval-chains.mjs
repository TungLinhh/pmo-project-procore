import '../tools/require-test-target.mjs';
// Approval-chain configuration and role order on fixtures owned by this test.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const stamp = randomUUID();
const password = 'approval-chain-password';
let tenantId;
let failures = 0;
const ok = (condition, message) => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${message}`);
  if (!condition) failures++;
};
async function api(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(process.env.BASE_URL + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, data: await res.json() };
}
try {
  tenantId = (await db.query("INSERT INTO tenants(code,name,plan) VALUES($1,'Approval chain test','enterprise') RETURNING id", [`CH-TEST-${stamp}`])).rows[0].id;
  const accounts = {};
  const hash = await bcrypt.hash(password, 4);
  for (const role of ['admin', 'pm', 'site']) {
    accounts[role] = (await db.query(
      'INSERT INTO users(tenant_id,email,name,role,password_hash) VALUES($1,$2,$3,$4,$5) RETURNING id,email',
      [tenantId, `${role}-${stamp}@example.test`, role, role, hash],
    )).rows[0];
    const login = await api('/api/auth/login', { method: 'POST', body: { email: accounts[role].email, password } });
    assert.equal(login.status, 200);
    accounts[role].token = login.data.token;
  }
  const admin = accounts.admin.token, pm = accounts.pm.token, site = accounts.site.token;
  const project = (await db.query("INSERT INTO projects(tenant_id,code,name_vi,pm_user_id) VALUES($1,$2,'Approval test',$3) RETURNING id", [tenantId, `CH-TEST-${stamp}`, accounts.pm.id])).rows[0].id;
  await db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2),($1,$3)', [project, accounts.pm.id, accounts.site.id]);
  const zone = (await db.query("INSERT INTO zones(project_id,code) VALUES($1,'CH-ZONE') RETURNING id", [project])).rows[0].id;
  const department = (await db.query("INSERT INTO departments(tenant_id,code,name_vi) VALUES($1,'KT','Test department') RETURNING id", [tenantId])).rows[0].id;
  const post = (path, body, token = admin) => api(path, { method: 'POST', body, token });

  const users = await api('/api/admin/users', { token: admin });
  ok(users.status === 200 && users.data.length === 3, 'admin sees exactly the three owned accounts');
  ok(users.data.every(u => !('password_hash' in u)), 'no password_hash leaked');
  ok((await api('/api/admin/users', { token: pm })).status === 403, 'PM cannot read admin user list');
  ok((await api('/api/approval-chains', { token: site })).status === 403, 'site cannot configure approval chains');
  for (const [body, expected, label] of [
    [{ resource_type: 'shop_drawing', levels: [{ level: 1, role: 'KING' }] }, 400, 'unknown role'],
    [{ resource_type: 'teleport', levels: [{ level: 1, role: 'PM' }] }, 400, 'unknown resource'],
    [{ department_id: 2147483647, resource_type: 'shop_drawing', levels: [{ level: 1, role: 'PM' }] }, 404, 'unknown department'],
    [{ resource_type: 'shop_drawing', levels: [1,2,3,4,5,6].map(level => ({ level, role: 'PM' })) }, 400, 'six levels'],
  ]) ok((await post('/api/approval-chains', body)).status === expected, `${label} rejected with ${expected}`);
  const chainBody = { resource_type: 'shop_drawing', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'ADMIN' }] };
  ok((await post('/api/approval-chains', chainBody, pm)).status === 403, 'PM cannot write approval chains');
  const chain = await post('/api/approval-chains', chainBody);
  assert.equal(chain.status, 200);
  ok(chain.data.levels.length === 2, 'default two-level chain saved');

  const makeDrawing = async (code) => {
    const row = await post('/api/shop-drawings', { project_id: project, zone_id: zone, drawing_code: code });
    assert.equal(row.status, 200, JSON.stringify(row.data));
    assert.ok(row.data.id);
    assert.equal((await post(`/api/shop-drawings/${row.data.id}/transition`, { to_status: 'SUBMITTED' })).status, 200);
    return row.data.id;
  };
  const drawing = await makeDrawing('CH-TEST-DEFAULT');
  ok((await post(`/api/shop-drawings/${drawing}/transition`, { to_status: 'APPROVED' })).status === 422, 'default chain blocks direct approval');
  ok((await post(`/api/shop-drawings/${drawing}/approve-level`, { level: 2, response: 'P' })).status === 422, 'L2 cannot precede L1');
  const l1 = await post(`/api/shop-drawings/${drawing}/approve-level`, { level: 1, response: 'P' }, pm);
  ok(l1.status === 200 && l1.data.status === 'SUBMITTED', 'PM passes L1 and drawing remains submitted');
  ok((await post(`/api/shop-drawings/${drawing}/approve-level`, { level: 2, response: 'P' }, pm)).status === 403, 'PM cannot approve the admin level');
  const l2 = await post(`/api/shop-drawings/${drawing}/approve-level`, { level: 2, response: 'P' });
  ok(l2.status === 200 && l2.data.status === 'APPROVED', 'admin completes L2');
  const state = await api(`/api/shop-drawings/${drawing}/approval-state`, { token: admin });
  ok(state.data.chain.length === 2 && state.data.is_fully_approved === true, 'approval state reports the completed chain');
  ok((await api(`/api/approval-chains/${chain.data.id}`, { token: admin, method: 'DELETE' })).status === 200, 'default chain can be deleted');

  const assignment = await api(`/api/projects/${project}`, { token: admin, method: 'PATCH', body: { department_id: department } });
  assert.equal(assignment.status, 200);
  const override = await post('/api/approval-chains', { department_id: department, resource_type: 'shop_drawing', levels: [{ level: 1, role: 'PM' }] });
  assert.equal(override.status, 200);
  const departmentDrawing = await makeDrawing('CH-TEST-DEPARTMENT');
  const direct = await post(`/api/shop-drawings/${departmentDrawing}/transition`, { to_status: 'APPROVED' });
  ok(direct.status === 200 && direct.data.status === 'APPROVED', 'single-level department chain permits direct approval');
} finally {
  if (tenantId) {
    await db.query('DELETE FROM audit_log WHERE tenant_id=$1', [tenantId]);
    await db.query('DELETE FROM auth_refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE tenant_id=$1)', [tenantId]);
    await db.query('DELETE FROM shop_drawings WHERE project_id IN (SELECT id FROM projects WHERE tenant_id=$1)', [tenantId]);
    await db.query('DELETE FROM project_members WHERE project_id IN (SELECT id FROM projects WHERE tenant_id=$1)', [tenantId]);
    await db.query('DELETE FROM zones WHERE project_id IN (SELECT id FROM projects WHERE tenant_id=$1)', [tenantId]);
    await db.query('DELETE FROM projects WHERE tenant_id=$1', [tenantId]);
    await db.query('DELETE FROM approval_chains WHERE tenant_id=$1', [tenantId]);
    await db.query('DELETE FROM users WHERE tenant_id=$1', [tenantId]);
    await db.query('DELETE FROM departments WHERE tenant_id=$1', [tenantId]);
    await db.query('DELETE FROM tenants WHERE id=$1', [tenantId]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM tenants WHERE code=$1', [`CH-TEST-${stamp}`])).rows[0].n, 0);
  }
  await db.end();
}
if (failures) throw new Error(`${failures} approval-chain failure(s)`);
console.log('ALL PASS');
