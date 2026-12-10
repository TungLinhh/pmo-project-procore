import '../tools/require-test-target.mjs';
// Biên ngày/tiền (BUG_REPORT_ROUND3_VI 6.2 M2, 5.2, 6.6, 7.2, 7.7):
//  - S-curve xếp `paid_at` (timestamptz) theo MÚI GIỜ NGHIỆP VỤ, không theo TZ
//    của tiến trình;
//  - báo cáo in HTML và Excel xuất ngày nghiệp vụ;
//  - payment/transmittal từ chối ngày rác bằng 4xx thay vì 500 (và không cuộn
//    `2026-02-31` sang tháng 3).
//
// Cách phủ hai TZ trong MỘT lượt chạy: bài spawn hai tiến trình con
// (`node --input-type=module -e`) với `TZ=UTC` và `TZ=Asia/Ho_Chi_Minh`; mỗi
// tiến trình gọi thẳng các lib trong repo và in JSON. Nhờ vậy cùng một dữ liệu
// được đọc dưới cả hai múi giờ, không phải chạy cả harness hai lần.
import { spawnSync } from 'node:child_process';
import { api, loginAs, auth, J, ok, summary, psql, ROOT } from './lib.mjs';
import { psqlQuery } from '../tools/env.mjs';

const T = await loginAs('admin@hbg.com');
if (!T) { console.log('NO TOKEN'); process.exit(1); }

const stamp = Date.now();
const CODE = `MDB-${stamp}`;
const INV_NO = `MDB-INV-${stamp}`;
const SUB_CODE = `MDB-SUB-${stamp}`;
let PID = null;

// Dọn theo dự án thử; đăng ký trước mọi assert để `process.exit(1)` giữa chừng
// vẫn dọn (xem tests/e2e/lib-cleanup.mjs về lý do dùng `exit`).
process.on('exit', () => {
  if (!PID) return;
  const statements = [
    `DELETE FROM submittal_transmittals WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`,
    `DELETE FROM submittal_reviews WHERE revision_id IN (SELECT id FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`,
    `DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`,
    `DELETE FROM payments WHERE project_id = ${PID}`,
    `DELETE FROM payment_requests WHERE invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ${PID})`,
    `DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ${PID})`,
    `DELETE FROM contracts WHERE project_id = ${PID}`,
    `DELETE FROM submittals WHERE project_id = ${PID}`,
    `DELETE FROM project_members WHERE project_id = ${PID}`,
    `DELETE FROM zones WHERE project_id = ${PID}`,
    `DELETE FROM audit_log WHERE (context::text LIKE '%"project_id":${PID}%') OR (resource_type = 'projects' AND resource_id = ${PID})`,
    `DELETE FROM projects WHERE id = ${PID}`,
  ];
  for (const sql of statements) {
    try { psqlQuery(sql); } catch (e) { console.error(`[cleanup:money-date-boundary] ${e.message}`); }
  }
});

const proj = await api('/api/projects', { method: 'POST', ...J(T, { code: CODE, name_vi: 'Money/date boundary' }) });
PID = proj.data?.id;
if (!PID) { console.log(`FAIL — tạo dự án: ${JSON.stringify(proj.data).slice(0, 200)}`); process.exit(1); }

const count = (sql) => Number(psql(sql));

// ── 1. Payment chain: ngày rác phải là 4xx, không tạo dòng ──────────────────
const contractNo = `HD-MDB-${stamp}`;
for (const signed of ['2026-02-31', '31/02/2026', 'abc', 'x'.repeat(500)]) {
  const r = await api(`/api/projects/${PID}/contracts`, {
    method: 'POST', ...J(T, { contract_no: `${contractNo}-${signed.length}`, signed_date: signed, total_value: 1000 }),
  });
  ok(r.status >= 400 && r.status < 500,
    `contract signed_date=${JSON.stringify(signed).slice(0, 40)} → 4xx (got ${r.status}, body=${JSON.stringify(r.data).slice(0, 120)})`);
}
ok(count(`SELECT count(*) FROM contracts WHERE project_id = ${PID}`) === 0,
  'không có hợp đồng nào được tạo từ ngày rác');

const contract = await api(`/api/projects/${PID}/contracts`, {
  method: 'POST', ...J(T, { contract_no: contractNo, signed_date: '2026-03-01', total_value: 1000 }),
});
ok(contract.status === 200 && !!contract.data?.id, `hợp đồng hợp lệ tạo được (status=${contract.status})`);
const CID = contract.data?.id;

for (const invDate of ['2026-02-31', 'abc', 'x'.repeat(500)]) {
  const r = await api(`/api/contracts/${CID}/invoices`, {
    method: 'POST', ...J(T, { invoice_no: `INV-BAD-${invDate.length}-${stamp}`, invoice_date: invDate, amount: 1000 }),
  });
  ok(r.status >= 400 && r.status < 500,
    `invoice_date=${JSON.stringify(invDate).slice(0, 40)} → 4xx (got ${r.status}, body=${JSON.stringify(r.data).slice(0, 120)})`);
}
ok(count(`SELECT count(*) FROM invoices WHERE contract_id = ${CID}`) === 0,
  'không có hóa đơn nào được tạo từ ngày rác');

const invoice = await api(`/api/contracts/${CID}/invoices`, {
  method: 'POST', ...J(T, { invoice_no: INV_NO, invoice_date: '2026-03-01', amount: 1000, vat_amount: 0 }),
});
ok(invoice.status === 200 && !!invoice.data?.id, `hóa đơn hợp lệ tạo được (status=${invoice.status})`);
const IID = invoice.data?.id;

for (const [field, value] of [
  ['request_date', '2026-02-31'], ['due_date', 'abc'], ['retention_due_date', '2026-02-31'],
]) {
  const r = await api(`/api/invoices/${IID}/payment-requests`, {
    method: 'POST', ...J(T, { request_no: `PR-BAD-${field}-${stamp}`, amount: 100, [field]: value }),
  });
  ok(r.status >= 400 && r.status < 500,
    `${field}=${JSON.stringify(value)} → 4xx (got ${r.status}, body=${JSON.stringify(r.data).slice(0, 120)})`);
}
ok(count(`SELECT count(*) FROM payment_requests WHERE invoice_id = ${IID}`) === 0,
  'không có yêu cầu thanh toán nào được tạo từ ngày rác');

const pr = await api(`/api/invoices/${IID}/payment-requests`, {
  method: 'POST', ...J(T, { request_no: `PR-${stamp}`, request_date: '2026-03-01', due_date: '2026-03-01', amount: 1000 }),
});
ok(pr.status === 200 && !!pr.data?.id, `yêu cầu thanh toán hợp lệ tạo được (status=${pr.status})`);
const PRID = pr.data?.id;
const approved = await api(`/api/payment-requests/${PRID}`, { method: 'PUT', ...J(T, { status: 'APPROVED' }) });
ok(approved.status === 200, `duyệt yêu cầu thanh toán (status=${approved.status})`);

for (const paid of ['2026-02-31', '31/02/2026', 'abc', 'x'.repeat(500)]) {
  const r = await api(`/api/payment-requests/${PRID}/payments`, {
    method: 'POST', ...J(T, { paid_amount: 1000, paid_date: paid }),
  });
  ok(r.status >= 400 && r.status < 500,
    `paid_date=${JSON.stringify(paid).slice(0, 40)} → 4xx (got ${r.status}, body=${JSON.stringify(r.data).slice(0, 120)})`);
  ok(count(`SELECT count(*) FROM payments WHERE payment_request_id = ${PRID}`) === 0,
    `paid_date=${JSON.stringify(paid).slice(0, 40)} không tạo dòng payment`);
}

// Instant hợp lệ vẫn đi qua và giữ đúng thời điểm (01/03 00:30 giờ VN).
const goodPay = await api(`/api/payment-requests/${PRID}/payments`, {
  method: 'POST', ...J(T, { paid_amount: 1000, paid_date: '2026-02-28T17:30:00Z' }),
});
ok(goodPay.status === 201 && new Date(goodPay.data?.paid_at).toISOString() === '2026-02-28T17:30:00.000Z',
  `paid_date instant hợp lệ → 201, paid_at giữ thời điểm (status=${goodPay.status}, paid_at=${goodPay.data?.paid_at})`);

// ── 2. Transmittal sent_at/received_at rác → 4xx, không tạo dòng ────────────
const sd = await api(`/api/projects/${PID}/submittals`, {
  method: 'POST', ...J(T, { code: SUB_CODE, type: 'SHOP_DRAWING' }),
});
const SID = sd.data?.id;
ok(!!SID, `tạo submittal (status=${sd.status}, body=${JSON.stringify(sd.data).slice(0, 120)})`);
for (const sent of ['abc', '2026-02-31', 'x'.repeat(500)]) {
  const r = await api(`/api/submittals/${SID}/transmittals`, {
    method: 'POST', ...J(T, { direction: 'OUT', counterparty: 'TVGS', sent_at: sent }),
  });
  ok(r.status >= 400 && r.status < 500,
    `transmittal sent_at=${JSON.stringify(sent).slice(0, 40)} → 4xx (got ${r.status}, body=${JSON.stringify(r.data).slice(0, 120)})`);
}
ok(count(`SELECT count(*) FROM submittal_transmittals WHERE submittal_id = ${SID}`) === 0,
  'không có transmittal nào được tạo từ ngày rác');
const goodTr = await api(`/api/submittals/${SID}/transmittals`, {
  method: 'POST', ...J(T, { direction: 'OUT', counterparty: 'TVGS', sent_at: '2026-03-01T00:30:00+07:00' }),
});
ok(goodTr.status === 201, `transmittal sent_at hợp lệ → 201 (got ${goodTr.status})`);

// ── 3. Dữ liệu cho S-curve + báo cáo ────────────────────────────────────────
// Payment đáo hạn 28/02 nhưng trả lúc 01/03 00:30 giờ VN (2026-02-28T17:30Z).
psqlQuery(`INSERT INTO payments (project_id, contract_no, invoice_no, amount, paid_amount, due_date, paid_at, status)
  VALUES (${PID}, 'MDB-C', 'MDB-I', 500000, 500000, '2026-02-28', '2026-02-28T17:30:00Z'::timestamptz, 'PAID')`);
// Shopdrawing: submitted_at là instant 01/03 00:30 giờ VN → sheet Excel đọc qua
// `norm()` (project-report.js) phải ra 01/03, không phải 28/02.
psqlQuery(`UPDATE submittals SET submitted_at = '2026-02-28T17:30:00Z'::timestamptz WHERE id = ${SID}`);

// Tiến trình con với TZ khác nhau, gọi thẳng lib. `TZ` phải đặt trước khi
// import module vì V8 đọc nó lúc khởi tạo.
async function tzProbe() {
  const ROOT = process.env.MDB_ROOT;
  const PID = Number(process.env.MDB_PID);
  const INV = process.env.MDB_INV;
  const SUB = process.env.MDB_SUB;
  const { pathToFileURL } = await import('node:url');
  const { createRequire } = await import('node:module');
  const load = (p) => import(pathToFileURL(`${ROOT}/backend/src/lib/${p}`).href);
  const { collectSCurves } = await load('s-curves.js');
  const { buildProjectPrintHtml } = await load('project-report-html.js');
  const { buildProjectReport } = await load('project-report.js');
  const { closeDb } = await import(pathToFileURL(`${ROOT}/backend/src/db/index.js`).href);
  const XLSX = createRequire(`${ROOT}/package.json`)('xlsx');

  const sc = await collectSCurves(PID);
  const html = await buildProjectPrintHtml(PID, 'vi', false);
  const row = (html.match(new RegExp(`<tr><td>${INV}</td>[\\s\\S]*?</tr>`)) || [''])[0];
  const htmlDate = (row.match(/\d{4}-\d{2}-\d{2}/) || [''])[0];
  const rep = await buildProjectReport(PID);
  const shop = XLSX.utils.sheet_to_json(rep.wb.Sheets.Shopdrawing, { defval: '' });
  const shopRow = shop.find((r) => String(r['Mã BV']) === SUB) || {};
  console.log(JSON.stringify({
    tz: process.env.TZ || '(unset)',
    sCurve: sc.payment?.actual?.labels?.[0] ?? null,
    htmlDate,
    xlsxDate: String(shopRow['KH trình'] ?? ''),
  }));
  await closeDb();
}
const probeCode = `await (${tzProbe.toString()})()`;

function runProbe(tz) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', probeCode], {
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, TZ: tz, MDB_ROOT: ROOT, MDB_PID: String(PID), MDB_INV: INV_NO, MDB_SUB: SUB_CODE },
  });
  if (r.status !== 0) return { error: String(r.stderr || r.stdout || '').trim().slice(-800) };
  try { return JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch { return { error: String(r.stdout).slice(-400) }; }
}

for (const tz of ['UTC', 'Asia/Ho_Chi_Minh']) {
  const p = runProbe(tz);
  if (p.error) { ok(false, `[TZ=${tz}] probe chạy được: ${p.error}`); continue; }
  ok(p.sCurve === '2026-03-01', `[TZ=${tz}] S-curve thực chi: payment 2026-02-28T17:30Z → 2026-03-01 (got ${p.sCurve})`);
  ok(p.htmlDate === '2026-03-01', `[TZ=${tz}] báo cáo in: invoice_date 01/03 (got ${p.htmlDate})`);
  ok(p.xlsxDate === '2026-03-01', `[TZ=${tz}] báo cáo Excel: invoice_date 01/03 (got ${p.xlsxDate})`);
}

summary();
