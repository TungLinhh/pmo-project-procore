// T13 — payment summary server. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T13 -- node tests/e2e/remediation-T13.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const tag = `T13-${nonce.slice(0, 6).toUpperCase()}`;
const contract = (await owner.query('INSERT INTO contracts (project_id, contract_no) VALUES ($1,$2) RETURNING id', [pid, `${tag}-C1`])).rows[0].id;
const invoice = (await owner.query('INSERT INTO invoices (contract_id, invoice_no) VALUES ($1,$2) RETURNING id', [contract, `${tag}-I1`])).rows[0].id;
let i = 0;
const mkReq = (status, amount, due) => owner.query(
  "INSERT INTO payment_requests (invoice_id, request_no, amount, due_date, status) VALUES ($1,$2,$3,$4,$5)",
  [invoice, `${tag}-R${++i}`, amount, due, status],
);
// 45 PENDING (10 quá hạn) + 2 SUBMITTED amount NULL + 3 APPROVED (1 quá hạn)
// + 1 PAID amount 0 + 4 REJECTED (1 quá hạn — không tính overdue).
for (let k = 0; k < 45; k++) await mkReq('PENDING', (k + 1) * 1000000, k < 10 ? day(-10) : day(30));
await mkReq('SUBMITTED', null, day(30));
await mkReq('SUBMITTED', null, day(30));
await mkReq('APPROVED', 5000000, day(-5));
await mkReq('APPROVED', 6000000, day(30));
await mkReq('APPROVED', 7000000, day(30));
await mkReq('PAID', 0, day(-20));
for (let k = 0; k < 4; k++) await mkReq('REJECTED', 1000000, k === 0 ? day(-10) : day(30));

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const page = async (status, limit, offset) => {
  const r = await fetch(`${BASE}/api/projects/${pid}/payment-requests?status=${status}&limit=${limit}&offset=${offset}`, { headers: { Authorization: `Bearer ${pm}` } });
  return { status: r.status, total: Number(r.headers.get('x-total-count')), rows: await r.json() };
};

await check('45 pending phân trang server 20/20/5, total 45', async () => {
  const p0 = await page('PENDING', 20, 0);
  const p1 = await page('PENDING', 20, 20);
  const p2 = await page('PENDING', 20, 40);
  assert.equal(p0.status, 200);
  assert.equal(p0.total, 45, `total phải 45, got ${p0.total}`);
  assert.equal(p0.rows.length, 20);
  assert.equal(p1.rows.length, 20);
  assert.equal(p2.rows.length, 5, `trang cuối phải 5, got ${p2.rows.length}`);
  assert.equal(p0.total, 45);
});
await check('summary toàn dự án độc lập trang', async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}/payment-requests/summary`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(r.status, 200, `summary: got ${r.status}`);
  const s = await r.json();
  assert.equal(s.buckets.requested.count, 47, `requested phải 47, got ${s.buckets.requested.count}`);
  assert.equal(s.buckets.requested.unknown_amount, 2, '2 unknown amount');
  assert.equal(s.buckets.approved.count, 3);
  assert.equal(s.buckets.paid.count, 1);
  assert.equal(s.buckets.rejected.count, 4);
});
await check('overdue 11, REJECTED quá hạn không tính', async () => {
  const s = await (await fetch(`${BASE}/api/projects/${pid}/payment-requests/summary`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.equal(s.buckets.overdue.count, 11, `overdue phải 11, got ${s.buckets.overdue.count}`);
});
await check('NULL amount có reason (không 0); SUM 0 đã xác nhận hiện 0 VND', async () => {
  const s = await (await fetch(`${BASE}/api/projects/${pid}/payment-requests/summary`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.equal(s.buckets.requested.amount, 1035000000, `requested known sum sai: ${s.buckets.requested.amount}`);
  assert.ok(s.buckets.requested.reason && /unknown/i.test(s.buckets.requested.reason), `thiếu reason unknown: ${s.buckets.requested.reason}`);
  assert.equal(s.buckets.paid.amount, 0, `SUM 0 đã xác nhận phải 0, got ${s.buckets.paid.amount}`);
  const empty = await (await fetch(`${BASE}/api/projects/${pid}/payment-requests/summary?status=PAID`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.ok(empty.buckets, 'summary theo filter phải có buckets');
});
await owner.end();

await check('KPI đọc từ summary server, không page.length', () => {
  const src = readFileSync(new URL('../../frontend/src/hq/Payment.jsx', import.meta.url), 'utf8');
  assert.ok(src.includes('payment-requests/summary'), 'chưa fetch summary');
  assert.ok(/kpiApproved = sumB\('approved'\)/.test(src), 'approved chưa từ summary');
  assert.ok(/kpiOverdue = sumB\('overdue'\)/.test(src), 'overdue chưa từ summary');
  assert.ok(src.includes('pay-kpi-approved') && src.includes('pay-kpi-overdue') && src.includes('pay-kpi-total'), 'thiếu testid KPI');
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't13-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
