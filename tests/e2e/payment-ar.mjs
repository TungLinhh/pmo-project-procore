import '../tools/require-test-target.mjs';
// Payment AR: parse + commit '1. Bãi Tràm.xlsx' (real file) → ar_contracts/ar_lines,
// isolated from AP tables. Idempotent re-commit. Encrypted AR file must throw cleanly.
// Run: DATABASE_URL=postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo node tests/e2e/payment-ar.mjs
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo';
const { parse, commit } = await import('../../backend/src/services/ingest/payment_ar.js');
const { getDb, closeDb } = await import('../../backend/src/db/index.js');

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const AR_DIR = process.env.BTE_AR_DIR || '';
const { existsSync, mkdtempSync } = await import('node:fs');
// T57: synthetic-first. Thiếu corpus thật thì chạy workbook tổng hợp trong thư
// mục tạm với ô kỳ vọng độc lập — KHÔNG SKIP im lặng. Nhánh corpus thật là
// optional và ghi NOT_RUN riêng (không tính PASS).
const REAL_AR = AR_DIR && existsSync(`${AR_DIR}/1. Bãi Tràm.xlsx`);
let syntheticExpected = null;
let arFile = `${AR_DIR}/1. Bãi Tràm.xlsx`;
if (!REAL_AR) {
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { writeSyntheticArWorkbook } = await import('../tools/remediation-fixtures.mjs');
  const built = await writeSyntheticArWorkbook(mkdtempSync(join(tmpdir(), 't57-ar-')));
  arFile = built.path;
  syntheticExpected = built.expected;
  console.log('NOT_RUN — real BTE AR corpus absent; synthetic workbook with independent expected cells');
}

const parsed = await parse(arFile, 1);
const kinds = parsed.sheets.map(s => `${s.sheet}:${s.kind}`);
ok(parsed.sheets.some(s => s.kind === 'summary'), `summary sheet parsed (${kinds.join(' | ')})`);
ok(parsed.sheets.some(s => s.kind === 'detail'), 'detail sheets parsed');
ok(!parsed.sheets.some(s => /^foxz$/i.test(s.sheet)), 'foxz placeholder skipped');
const sumSheet = parsed.sheets.find(s => s.kind === 'summary');
const E = syntheticExpected
  ? { name: 'Dự án SYN', contract: 3500000, paid: 1000000, invoiced: 2500000, due: 2500000 }
  : { name: 'Bãi Tràm', contract: 42715968210, paid: 10131808530, invoiced: 10943115456, due: 4142810848.3 };
const baiTram = sumSheet.rows.find(r => (r.project_name || '').includes(E.name));
ok(!!baiTram, `summary row found (${E.name})`);
ok(Number(baiTram.contract_value) === E.contract, `contract value (got ${baiTram?.contract_value})`);
ok(Number(baiTram.paid_value) === E.paid, `paid value (got ${baiTram?.paid_value})`);
ok(Number(baiTram.invoiced_value) === E.invoiced, `invoiced value (got ${baiTram?.invoiced_value})`);
ok(Number(baiTram.due_now_value) === E.due, `due-now value (got ${baiTram?.due_now_value})`);
// T57: detail chứng minh 1000000 + 2500000 = 3500000, ngày exact (synthetic).
if (syntheticExpected) {
  const lines = parsed.sheets.find(s => s.kind === 'detail')?.rows || [];
  const inv = lines.find(r => r.kind === 'invoice');
  const pay = lines.find(r => r.kind === 'payment');
  const con = lines.find(r => r.kind === 'contract');
  ok(con?.ref_no === syntheticExpected.refNo && con?.ref_date === syntheticExpected.refDate, `contract ref/date exact (got ${con?.ref_no}/${con?.ref_date})`);
  ok(inv?.amount === 1000000 && inv?.ref_date === syntheticExpected.invoiceDate, `invoice exact (got ${inv?.amount}/${inv?.ref_date})`);
  ok(pay?.amount === 2500000 && pay?.ref_date === syntheticExpected.paymentDate, `payment exact (got ${pay?.amount}/${pay?.ref_date})`);
  ok(Number(con?.amount) === Number(inv?.amount) + Number(pay?.amount), '1000000+2500000=3500000');
}

const db = getDb();
const proj = await db.prepare(`INSERT INTO projects (tenant_id, code, name_vi) VALUES (1, 'PAYAR-${Date.now()}', 'x') RETURNING id`).getAsync();
const r1 = await commit(parsed, proj.id, null, null);
ok(r1.errors === 0, `commit clean (ok=${r1.ok} errors=${r1.errors} ${JSON.stringify(r1.items).slice(0, 160)})`);
const nContracts = await db.prepare('SELECT COUNT(*) as c FROM ar_contracts WHERE project_id = ?').getAsync(proj.id);
ok(Number(nContracts.c) === sumSheet.rows.length, `ar_contracts rows (${nContracts.c})`);
const nLines = await db.prepare('SELECT COUNT(*) as c FROM ar_lines WHERE project_id = ?').getAsync(proj.id);
ok(Number(nLines.c) > 0, `ar_lines rows (${nLines.c})`);
const wantRef = syntheticExpected ? syntheticExpected.refNo : '06/HBG/BAITRAM.ES/2019';
const wantAmt = syntheticExpected ? syntheticExpected.contractValue : 42715968210;
const btContract = await db.prepare(`SELECT ref_no, amount FROM ar_lines WHERE project_id = ? AND kind = 'contract' AND ref_no = ?`).getAsync(proj.id, wantRef);
ok(btContract && Number(btContract.amount) === wantAmt, `contract line kept (got ${btContract?.ref_no}/${btContract?.amount})`);
// AP tables untouched
const apCount = await db.prepare(`SELECT (SELECT COUNT(*) FROM contracts WHERE project_id = ?) + (SELECT COUNT(*) FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ?)) as c`).getAsync(proj.id, proj.id);
ok(Number(apCount.c) === 0, 'AP chain untouched by AR commit');

// idempotent re-commit
const r2 = await commit(parsed, proj.id, null, null);
const nC2 = await db.prepare('SELECT COUNT(*) as c FROM ar_contracts WHERE project_id = ?').getAsync(proj.id);
const nL2 = await db.prepare('SELECT COUNT(*) as c FROM ar_lines WHERE project_id = ?').getAsync(proj.id);
ok(Number(nC2.c) === Number(nContracts.c) && Number(nL2.c) === Number(nLines.c), `re-commit stable (${nC2.c}/${nL2.c})`);

// encrypted AR file cannot be parsed — must throw, never silent-zero (real corpus only)
if (REAL_AR) {
  let threw = false;
  try { await parse(`${AR_DIR}/Tiến độ thanh toán các khu vực.xlsx`, 1); } catch { threw = true; }
  ok(threw, 'encrypted AR file throws (needs password, excluded by design)');
} else {
  console.log('NOT_RUN — encrypted-file probe needs the real corpus');
}

// MPM monthly-HSTT sheet → dossier lines (not forced into invoice grain; real corpus only)
if (!REAL_AR) {
  console.log('NOT_RUN — MPM monthly probe needs the real corpus');
} else {
const mpm = await parse(`${AR_DIR}/HBG-BTE-MPM-01.1.xlsx`, 1);
const mSheet = mpm.sheets.find(s => s.kind === 'monthly');
ok(!!mSheet && mSheet.rows.length >= 12, `monthly sheet parsed (${mSheet?.rows.length} dossier rows)`);
const mRep = await commit(mpm, proj.id, null, null);
ok(mRep.errors === 0, `monthly commit clean (ok=${mRep.ok})`);
const nDos = await db.prepare(`SELECT COUNT(*) as c FROM ar_lines WHERE project_id = ? AND kind = 'dossier'`).getAsync(proj.id);
ok(Number(nDos.c) === mSheet.rows.length, `dossier lines persisted (${nDos.c})`);
const oct = await db.prepare(`SELECT amount FROM ar_lines WHERE project_id = ? AND kind = 'dossier' AND label LIKE '%Tháng 10%'`).getAsync(proj.id);
ok(oct && Number(oct.amount) === 5072449241, `Tháng 10 paid value (got ${oct?.amount})`);
}

// ---- Payment chain API: idempotency replay + duplicate request_no ----
// Hai lỗi đã kiểm chứng: (1) hai POST đồng thời cùng Idempotency-Key nhận 409
// thay vì replay 200; (2) request_no trùng trả 500 thay vì 409.
const { apiBase } = await import('../tools/env.mjs');
const BASE = apiBase();
const api = async (token, path, opts = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: res.status, data };
};

const login = await api(null, '/api/auth/login', {
  method: 'POST', body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
});
const token = login.data?.token;
ok(!!token, `payment API admin login (status=${login.status})`);

if (token) {
  const stamp = Date.now();
  let foreignKey = null;
  try {
    const contract = await api(token, `/api/projects/${proj.id}/contracts`, { method: 'POST', body: JSON.stringify({
      contract_no: `PAYAR-C-${stamp}`, contract_name: 'Payment guards', total_value: 1000000,
    }) });
    ok(contract.status === 200 && !!contract.data?.id, `payment contract created (${contract.status} ${JSON.stringify(contract.data).slice(0, 140)})`);
    const contractId = contract.data?.id;
    const invoice = await api(token, `/api/contracts/${contractId}/invoices`, { method: 'POST', body: JSON.stringify({
      invoice_no: `PAYAR-I-${stamp}`, invoice_date: '2026-01-10', amount: 1000000, vat_amount: 0,
    }) });
    ok(invoice.status === 200 && !!invoice.data?.id, `payment invoice created (${invoice.status})`);
    const invoiceId = invoice.data?.id;

    // (2) request_no trùng trên cùng invoice = UNIQUE preq_invoice_no_idx.
    const dupNo = `PR-DUP-${stamp}`;
    const first = await api(token, `/api/invoices/${invoiceId}/payment-requests`, { method: 'POST', body: JSON.stringify({ request_no: dupNo, amount: 100000 }) });
    ok(first.status === 200 && !!first.data?.id, `first request_no accepted (${first.status})`);
    const dup = await api(token, `/api/invoices/${invoiceId}/payment-requests`, { method: 'POST', body: JSON.stringify({ request_no: dupNo, amount: 100000 }) });
    ok(dup.status === 409, `duplicate request_no -> 409 (got ${dup.status} ${JSON.stringify(dup.data).slice(0, 160)})`);
    ok(dup.data?.code === 'DUPLICATE_REQUEST_NO', `duplicate request_no code (got ${JSON.stringify(dup.data).slice(0, 160)})`);

    // (1) hai POST đồng thời cùng Idempotency-Key: một 201, một 200 replay.
    const racePR = await api(token, `/api/invoices/${invoiceId}/payment-requests`, { method: 'POST', body: JSON.stringify({ request_no: `PR-IDEM-${stamp}`, amount: 200000 }) });
    ok(racePR.status === 200 && !!racePR.data?.id, `idempotency PR created (${racePR.status})`);
    await api(token, `/api/payment-requests/${racePR.data?.id}`, { method: 'PUT', body: JSON.stringify({ status: 'APPROVED' }) });
    const key = `payar-idem-${stamp}`;
    const pay = () => api(token, `/api/payment-requests/${racePR.data.id}/payments`, {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ paid_amount: 200000 }),
    });
    const [a, b] = await Promise.all([pay(), pay()]);
    const codes = [a.status, b.status].sort((x, y) => x - y);
    ok(codes[0] === 200 && codes[1] === 201, `concurrent same key: one 201 + one 200 (got ${a.status}/${b.status})`);
    ok(!!a.data?.id && a.data.id === b.data?.id, `concurrent same key: same payment id (${a.data?.id}/${b.data?.id})`);
    const paymentId = a.data?.id ?? b.data?.id;
    const rowCount = await db.prepare('SELECT COUNT(*)::int AS c FROM payments WHERE payment_request_id = ?').getAsync(racePR.data.id);
    ok(Number(rowCount.c) === 1, `concurrent same key: one payment row (got ${rowCount.c})`);
    const keyCount = await db.prepare('SELECT COUNT(*)::int AS c FROM payments WHERE idempotency_key = ?').getAsync(key);
    ok(Number(keyCount.c) === 1, `concurrent same key: one idempotency row (got ${keyCount.c})`);
    const auditCount = await db.prepare(`SELECT COUNT(*)::int AS c FROM audit_log WHERE resource_type = 'payment' AND resource_id = ?`).getAsync(paymentId);
    ok(Number(auditCount.c) === 1, `concurrent same key: one audit row (got ${auditCount.c})`);
    const prAfter = await api(token, `/api/payment-requests/${racePR.data.id}`);
    ok(prAfter.data?.status === 'PAID', `payment request PAID once (got ${prAfter.data?.status})`);
    const replay = await pay();
    ok(replay.status === 200 && replay.data?.id === paymentId, `sequential replay 200 same row (got ${replay.status}/${replay.data?.id})`);

    // Key chéo tenant: payment của tenant khác giữ key. RLS che dòng đó nên
    // pre-check không thấy; idempotency khoá theo PROJECT nên tenant này vẫn
    // thanh toán được (B16: 409 toàn cục trước đây là lỗi, không phải mong đợi).
    const tenant2Project = await db.prepare(
      `SELECT p.id FROM projects p JOIN tenants t ON t.id = p.tenant_id WHERE t.code LIKE 't2-%' ORDER BY p.id LIMIT 1`
    ).getAsync();
    if (!tenant2Project) {
      console.log('NOT_RUN — cross-tenant key needs the second-tenant fixture project');
    } else {
      const crossPR = await api(token, `/api/invoices/${invoiceId}/payment-requests`, { method: 'POST', body: JSON.stringify({ request_no: `PR-CROSS-${stamp}`, amount: 300000 }) });
      await api(token, `/api/payment-requests/${crossPR.data?.id}`, { method: 'PUT', body: JSON.stringify({ status: 'APPROVED' }) });
      foreignKey = `payar-foreign-${stamp}`;
      await db.prepare(`INSERT INTO payments (project_id, idempotency_key, status, paid_amount) VALUES (?, ?, 'PAID', 1)`)
        .runAsync(tenant2Project.id, foreignKey);
      const cross = await api(token, `/api/payment-requests/${crossPR.data.id}/payments`, {
        method: 'POST', headers: { 'Idempotency-Key': foreignKey }, body: JSON.stringify({ paid_amount: 300000 }),
      });
      // B16: trước đây khẳng định 409 là đúng, đó là lỗi (unique toàn cục) — nay khoá theo project.
      ok(cross.status === 201, `cross-tenant key -> 2xx, payment of this tenant created (got ${cross.status} ${JSON.stringify(cross.data).slice(0, 160)})`);
      const crossAfter = await api(token, `/api/payment-requests/${crossPR.data.id}`);
      ok(crossAfter.data?.status === 'PAID', `cross-tenant key pays this tenant's PR (got ${crossAfter.data?.status})`);
    }
  } finally {
    // Dọn chuỗi thanh toán của dự án tạm; không để FK chặn DELETE project bên dưới.
    if (foreignKey) await db.prepare('DELETE FROM payments WHERE idempotency_key = ?').runAsync(foreignKey);
    for (const sql of [
      'DELETE FROM payments WHERE project_id = ?',
      'DELETE FROM payment_requests WHERE invoice_id IN (SELECT id FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ?))',
      'DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ?)',
      'DELETE FROM contracts WHERE project_id = ?',
    ]) await db.prepare(sql).runAsync(proj.id);
  }
}

// cleanup
await db.prepare('DELETE FROM ar_lines WHERE project_id = ?').runAsync(proj.id);
await db.prepare('DELETE FROM ar_contracts WHERE project_id = ?').runAsync(proj.id);
await db.prepare('DELETE FROM projects WHERE id = ?').runAsync(proj.id);
await closeDb();

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
