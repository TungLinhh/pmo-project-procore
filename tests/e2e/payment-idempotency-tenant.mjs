import '../tools/require-test-target.mjs';
// B16: Idempotency-Key của payment là duy nhất theo PROJECT, không toàn cục.
// Unique toàn cục cũ chặn chéo tenant: key do client sinh (UUID theo tab) dùng ở
// tenant B đụng payment của tenant A dù RLS che dòng đó. Vì mỗi project thuộc
// đúng một tenant, (project_id, idempotency_key) là đủ.
//   (a) replay cùng tenant cùng key  -> 200, cùng dòng, không tạo thêm
//   (b) tenant B dùng CÙNG key        -> 2xx, payment của B, toàn cục có 2 dòng
//   (c) cùng project, key cho PR khác -> 409 kèm code
//   (d) đua hai request cùng key      -> một 201 + một 200 replay, tổng 1 dòng
//   (e) metadata DB: index project-scoped có, index toàn cục đã bị bỏ
// Chạy dưới harness (có fixture tenant thứ hai):
//   node scripts/with-test-db.mjs --task T81 -- node tests/e2e/payment-idempotency-tenant.mjs
import pg from 'pg';
import { apiBase } from '../tools/env.mjs';

let pass = 0, fail = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); cond ? pass++ : fail++; };

const BASE = apiBase();
const nonce = process.env.TEST_NONCE;
if (!nonce) {
  console.error('cần TEST_NONCE + fixture tenant thứ hai: chạy qua scripts/with-test-db.mjs');
  process.exit(2);
}

const call = async (token, path, { method = 'GET', key, body } = {}) => {
  const r = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: r.status, data };
};
const login = async (email) => (await call(null, '/auth/login', { method: 'POST', body: { email, password: 'admin123' } })).data?.token;

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const projectA = (await owner.query(`SELECT id FROM projects WHERE code = $1`, [`TEST-NONCE-${nonce}`])).rows[0]?.id;
const projectB = (await owner.query(`SELECT id FROM projects WHERE code = $1`, [`TEST2-NONCE-${nonce}`])).rows[0]?.id;
const tokenA = await login('admin@hbg.com');
const tokenB = await login(`admin2-${nonce}@test.local`);
ok(!!projectA && !!projectB, `hai project của hai tenant (${projectA}/${projectB})`);
ok(!!tokenA && !!tokenB, 'admin hai tenant đăng nhập được');

// Dựng contract -> invoice -> PR -> APPROVED trên một project.
const makeApprovedPR = async (token, projectId, tag) => {
  const c = await call(token, `/projects/${projectId}/contracts`, { method: 'POST', body: { contract_no: `IDEM-C-${tag}`, contract_name: 'idem', total_value: 1000 } });
  const i = await call(token, `/contracts/${c.data?.id}/invoices`, { method: 'POST', body: { invoice_no: `IDEM-I-${tag}`, amount: 1000, vat_amount: 0 } });
  const pr = await call(token, `/invoices/${i.data?.id}/payment-requests`, { method: 'POST', body: { request_no: `IDEM-PR-${tag}`, amount: 1000 } });
  const ap = await call(token, `/payment-requests/${pr.data?.id}`, { method: 'PUT', body: { status: 'APPROVED' } });
  if (!c.data?.id || !i.data?.id || !pr.data?.id || ap.status !== 200) {
    throw new Error(`không dựng được PR ${tag}: ${c.status}/${i.status}/${pr.status}/${ap.status}`);
  }
  return pr.data.id;
};

const KEY = `idem-tenant-${nonce}`;
let payA = null;
try {
  // (a) tenant A tạo payment bằng key X, gửi lại y hệt -> replay 200 cùng dòng.
  const prA1 = await makeApprovedPR(tokenA, projectA, 'A1');
  payA = await call(tokenA, `/payment-requests/${prA1}/payments`, { method: 'POST', key: KEY, body: { paid_amount: 1000 } });
  ok(payA.status === 201 && !!payA.data?.id, `(a) tạo payment tenant A -> 201 (got ${payA.status})`);
  const replayA = await call(tokenA, `/payment-requests/${prA1}/payments`, { method: 'POST', key: KEY, body: { paid_amount: 1000 } });
  const rowsA = await owner.query(`SELECT count(*)::int AS n FROM payments WHERE project_id = $1 AND idempotency_key = $2`, [projectA, KEY]);
  ok(replayA.status === 200 && replayA.data?.id === payA.data?.id, `(a) replay cùng key -> 200 cùng dòng (got ${replayA.status}/${replayA.data?.id} vs ${payA.data?.id})`);
  ok(rowsA.rows[0].n === 1, `(a) replay không tạo dòng mới (got ${rowsA.rows[0].n})`);

  // (b) tenant B dùng CÙNG key X cho payment của chính họ -> phải thành công.
  const prB1 = await makeApprovedPR(tokenB, projectB, 'B1');
  const payB = await call(tokenB, `/payment-requests/${prB1}/payments`, { method: 'POST', key: KEY, body: { paid_amount: 1000 } });
  ok(payB.status === 201 && !!payB.data?.id, `(b) CÙNG key ở tenant B -> 2xx (got ${payB.status} ${JSON.stringify(payB.data).slice(0, 160)})`);
  ok(payB.data?.project_id === projectB && payB.data?.id !== payA.data?.id, `(b) payment của B (project ${payB.data?.project_id} ≠ ${payA.data?.project_id}, id ${payB.data?.id} ≠ ${payA.data?.id})`);
  const globalRows = await owner.query(`SELECT count(*)::int AS n, array_agg(DISTINCT project_id ORDER BY project_id) AS projects FROM payments WHERE idempotency_key = $1`, [KEY]);
  ok(globalRows.rows[0].n === 2 && globalRows.rows[0].projects.length === 2,
    `(b) toàn cục 2 dòng cho cùng key ở 2 project (got ${globalRows.rows[0].n} rows, projects ${JSON.stringify(globalRows.rows[0].projects)})`);

  // (c) cùng tenant/project, key X cho payment request KHÁC -> 409 kèm code.
  const prA2 = await makeApprovedPR(tokenA, projectA, 'A2');
  const reuse = await call(tokenA, `/payment-requests/${prA2}/payments`, { method: 'POST', key: KEY, body: { paid_amount: 1000 } });
  ok(reuse.status === 409 && reuse.data?.code === 'IDEMPOTENCY_KEY_REUSED',
    `(c) key X cho PR khác trong cùng project -> 409 + code (got ${reuse.status} ${JSON.stringify(reuse.data).slice(0, 160)})`);

  // (d) đua: hai request song song cùng tenant cùng key -> một tạo, một replay.
  const KEY2 = `${KEY}-race`;
  const prA3 = await makeApprovedPR(tokenA, projectA, 'A3');
  const pay = () => call(tokenA, `/payment-requests/${prA3}/payments`, { method: 'POST', key: KEY2, body: { paid_amount: 1000 } });
  const [r1, r2] = await Promise.all([pay(), pay()]);
  const statuses = [r1.status, r2.status].sort((x, y) => x - y);
  const raceRows = await owner.query(`SELECT count(*)::int AS n FROM payments WHERE project_id = $1 AND idempotency_key = $2`, [projectA, KEY2]);
  ok(statuses[0] === 200 && statuses[1] === 201, `(d) đua cùng key -> 200 + 201 (got ${r1.status}/${r2.status})`);
  ok(r1.data?.id && r1.data.id === r2.data?.id, `(d) cùng một payment (${r1.data?.id}/${r2.data?.id})`);
  ok(raceRows.rows[0].n === 1, `(d) tổng 1 dòng (got ${raceRows.rows[0].n})`);

  // (e) metadata DB: index theo project còn, index toàn cục đã bỏ.
  const idx = await owner.query(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'payments' AND indexname IN ('payments_idem_uq', 'payments_idem_project_uq') ORDER BY indexname`);
  const names = idx.rows.map((r) => r.indexname);
  const def = idx.rows.find((r) => r.indexname === 'payments_idem_project_uq')?.indexdef || '';
  ok(names.includes('payments_idem_project_uq') && !names.includes('payments_idem_uq'),
    `(e) chỉ còn index project-scoped (got ${JSON.stringify(names)})`);
  ok(/\(project_id, idempotency_key\)/.test(def) && /idempotency_key IS NOT NULL/.test(def),
    `(e) index đúng cột + partial (${def})`);
} catch (e) {
  ok(false, `ngoại lệ: ${e.message}`);
} finally {
  try {
    for (const sql of [
      'DELETE FROM payments WHERE project_id = ANY($1::int[])',
      'DELETE FROM payment_requests WHERE invoice_id IN (SELECT id FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ANY($1::int[])))',
      'DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ANY($1::int[]))',
      'DELETE FROM contracts WHERE project_id = ANY($1::int[])',
    ]) await owner.query(sql, [[projectA, projectB]]);
  } finally {
    await owner.end();
  }
}

console.log(`\n${fail ? `${fail} FAILURE(S)` : 'ALL PASS'} (${pass} pass, ${fail} fail)`);
process.exit(fail ? 1 : 0);
