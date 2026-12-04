import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const stamp = randomUUID();
let tenantId;
let projectId;
let failed = 0;
try {
  tenantId = (await db.query("INSERT INTO tenants(code,name,plan) VALUES($1,'Pagination test','enterprise') RETURNING id", [`PAGE-${stamp}`])).rows[0].id;
  const email = `pagination-${stamp}@example.test`;
  const user = (await db.query("INSERT INTO users(tenant_id,email,name,role,password_hash) VALUES($1,$2,'Pagination','admin',$3) RETURNING id", [tenantId, email, await bcrypt.hash('pagination-password', 4)])).rows[0].id;
  projectId = (await db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,$2,'Pagination test') RETURNING id", [tenantId, `PAGE-${stamp}`])).rows[0].id;
  await db.query("INSERT INTO daily_reports(project_id,report_date) SELECT $1,DATE '2026-01-01'+n FROM generate_series(1,3)n", [projectId]);
  await db.query("INSERT INTO work_items(project_id,code,name_vi) SELECT $1,'PAGE-'||n,'Pagination item' FROM generate_series(1,3)n", [projectId]);
  const contracts = (await db.query("INSERT INTO contracts(project_id,contract_no,signed_date) SELECT $1,'PAGE-'||n,DATE '2026-01-01'+n FROM generate_series(1,3)n RETURNING id", [projectId])).rows;
  for (const [index, contract] of contracts.entries()) await db.query("INSERT INTO invoices(contract_id,invoice_no,invoice_date) VALUES($1,$2,DATE '2026-01-01'+$3::int)", [contract.id, `PAGE-${index}`, index]);
  await db.query("INSERT INTO payments(project_id,paid_at) SELECT $1,TIMESTAMP '2026-01-01'+n*INTERVAL '1 day' FROM generate_series(1,3)n", [projectId]);
  await db.query("INSERT INTO notifications(tenant_id,user_id,title,created_at) SELECT $1,$2,'Pagination test',TIMESTAMP '2026-01-01'+n*INTERVAL '1 day' FROM generate_series(1,3)n", [tenantId, user]);
  const login = await fetch(`${process.env.BASE_URL}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'pagination-password' }) });
  assert.equal(login.status, 200);
  const token = (await login.json()).token;
  const get = async path => {
    const res = await fetch(process.env.BASE_URL + path, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    if (/daily-reports|work-items/.test(path)) assert.equal(res.headers.get('X-Total-Count'), '3', 'total count must describe the entire list');
    return res.json();
  };
  for (const path of [
    `/api/projects/${projectId}/daily-reports`, `/api/projects/${projectId}/work-items`,
    `/api/projects/${projectId}/contracts`, `/api/projects/${projectId}/invoices`,
    `/api/projects/${projectId}/payments`, '/api/notifications',
  ]) {
    const all = await get(path);
    assert.equal(all.length, 3);
    const page = await get(`${path}?limit=1&offset=1`);
    const matches = page.length === 1 && page[0].id === all[1].id;
    console.log(`${matches ? 'PASS' : 'FAIL'} ${path} honors a nonzero offset`);
    if (!matches) failed++;
    if (/daily-reports|work-items/.test(path)) {
      const rest = await get(`${path}?offset=1`);
      const unlimited = rest.length === 2 && rest[0].id === all[1].id;
      console.log(`${unlimited ? 'PASS' : 'FAIL'} ${path} honors offset with its unlimited default`);
      if (!unlimited) failed++;
    }
  }
} finally {
  if (tenantId) {
    await db.query('DELETE FROM notifications WHERE tenant_id=$1', [tenantId]);
    await db.query('DELETE FROM auth_refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE tenant_id=$1)', [tenantId]);
    if (projectId) {
      await db.query('DELETE FROM payments WHERE project_id=$1', [projectId]);
      await db.query('DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id=$1)', [projectId]);
      await db.query('DELETE FROM contracts WHERE project_id=$1', [projectId]);
      await db.query('DELETE FROM work_items WHERE project_id=$1', [projectId]);
      await db.query('DELETE FROM daily_reports WHERE project_id=$1', [projectId]);
      await db.query('DELETE FROM projects WHERE id=$1', [projectId]);
    }
    await db.query('DELETE FROM users WHERE tenant_id=$1', [tenantId]);
    await db.query('DELETE FROM tenants WHERE id=$1', [tenantId]);
  }
  await db.end();
}
if (failed) throw Error(`${failed} pagination regression(s)`);
