// Money crosses the real PostgreSQL -> API -> JavaScript boundary on an owned DB.
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestProject } from '../tools/fixture-data.mjs';
const s = await scratch({ prefix: 'money_numeric', port: 3718 });
try {
  const { projectId } = await seedTestProject(s.db, { projectCode: 'SYNTHETIC-MONEY', itemCount: 1, drawingCount: 1, materialCount: 1 });
  await s.db.query("INSERT INTO ar_lines(project_id,source_sheet,kind,amount) VALUES($1,'SYNTHETIC-MONEY','invoice',1234.56)", [projectId]);
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const loginResponse = await fetch(s.base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
  assert.equal(loginResponse.status, 200);
  const { token } = await loginResponse.json();
  assert(token);
  const get = async path => {
    const response = await fetch(s.base + path, { headers: { Authorization: `Bearer ${token}` } });
    const rows = await response.json();
    assert.equal(response.status, 200, `${path}: ${JSON.stringify(rows)}`);
    assert(Array.isArray(rows), `${path} must return a list`);
    return rows;
  };
  const contracts = await get(`/api/projects/${projectId}/contracts`);
  assert.equal(contracts.length, 3);
  const invoices = (await Promise.all(contracts.map(c => get(`/api/contracts/${c.id}/invoices`)))).flat();
  const prs = await get(`/api/projects/${projectId}/payment-requests?limit=500`);
  const ar = await get(`/api/projects/${projectId}/ar-lines?limit=500`);
  assert.equal(invoices.length, 3); assert.equal(prs.length, 3); assert.equal(ar.length, 1);
  assert.equal(ar[0].amount, 1234.56, 'The decimal is a number with its original value');
  const amounts = [...contracts.map(c => c.total_value), ...invoices.flatMap(i => [i.amount, i.vat_amount]), ...prs.flatMap(p => [p.amount, p.retention_amount]), ...ar.map(l => l.amount)];
  for (const amount of amounts) assert(typeof amount === 'number' && Number.isFinite(amount), `Invalid money value: ${String(amount)}`);
  const sql = (await s.db.query('SELECT SUM(pr.amount) total FROM payment_requests pr JOIN invoices i ON i.id=pr.invoice_id JOIN contracts c ON c.id=i.contract_id WHERE c.project_id=$1', [projectId])).rows[0];
  assert(Math.abs(prs.reduce((sum, p) => sum + p.amount, 0) - Number(sql.total)) < 1, 'JavaScript sum matches SQL sum');
  console.log(`PASS: ${amounts.length} numeric money fields, exact decimal and SQL reconciliation`);
} finally { await s.close(); }
