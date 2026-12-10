import '../tools/require-test-target.mjs';
// P0-5: EVM chuẩn + khoá kỳ. Số kỳ vọng tính tay trong bài:
//   BAC = 100×1000 + 50×2000 = 200.000
//   PV(05/01) = 200.000 × 5/10 ngày = 100.000 (cửa sổ 01/01–10/01, tuyến tính)
//   EV = 25×1000 = 25.000 (verified tới 05/01, cap theo contract_qty)
//   AC = 20.000 (paid_amount, retention 0) => CPI 1,25; CV 5.000; SPI 0,25
//   EAC = 20.000 + (200.000−25.000)/1,25 = 160.000; ETC = 140.000
// Kỳ đã đóng giữ snapshot dù nguồn đổi sau đó.
import { api, loginAs, J, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';

const T = await loginAs('admin@hbg.com');
ok(!!T, 'login admin');
const code = `EVM-${Date.now()}`;
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code, name_vi: 'EVM test' }) });
ok(!!proj.data?.id, `tạo dự án thử (${proj.data?.id || JSON.stringify(proj.data).slice(0, 200)})`);
const PID = proj.data.id;

cleanupRowsOnExit([
  ['payments', `project_id = ${PID}`],
  ['payment_requests', `invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ${PID})`],
  ['invoices', `contract_id IN (SELECT id FROM contracts WHERE project_id = ${PID})`],
  ['contracts', `project_id = ${PID}`],
  ['progress_entries', `project_id = ${PID}`],
  ['activities', `project_id = ${PID}`],
  ['boq_items', `project_id = ${PID}`],
  ['project_period_closes', `project_id = ${PID}`],
  ['audit_log', `context->>'project_id' = '${PID}' OR resource_id = ${PID}`],
  ['project_members', `project_id = ${PID}`],
  ['projects', `id = ${PID}`],
]);

const boq1 = await api(`/api/projects/${PID}/construction/boq-items`, { method: 'POST', ...J(T, { code: 'EV-B1', unit: 'm3', contract_qty: 100, unit_rate: 1000 }) });
const boq2 = await api(`/api/projects/${PID}/construction/boq-items`, { method: 'POST', ...J(T, { code: 'EV-B2', unit: 'kg', contract_qty: 50, unit_rate: 2000 }) });
ok(boq1.status === 201 && boq2.status === 201, `tạo BOQ (status=${boq1.status}/${boq2.status})`);
const act1 = await api(`/api/projects/${PID}/construction/activities`, { method: 'POST', ...J(T, { code: 'EV-A1', boq_item_id: boq1.data.id, planned_start: '2026-01-01', planned_end: '2026-01-10' }) });
const act2 = await api(`/api/projects/${PID}/construction/activities`, { method: 'POST', ...J(T, { code: 'EV-A2', boq_item_id: boq2.data.id, planned_start: '2026-01-01', planned_end: '2026-01-10' }) });
ok(act1.status === 201 && act2.status === 201, `tạo activity cửa sổ 01/01–10/01 (status=${act1.status}/${act2.status})`);

const entry = await api(`/api/projects/${PID}/construction/progress-entries`, { method: 'POST', ...J(T, { boq_item_id: boq1.data.id, activity_id: act1.data.id, entry_date: '2026-01-03', qty: 25 }) });
ok(entry.status === 201, `tạo khối lượng 25 (status=${entry.status})`);
const submitted = await api(`/api/progress-entries/${entry.data.id}/submit`, { method: 'POST', headers: { Authorization: `Bearer ${T}` } });
ok(submitted.status === 200, `trình khối lượng (status=${submitted.status})`);
const verified = await api(`/api/progress-entries/${entry.data.id}/verify`, { method: 'POST', headers: { Authorization: `Bearer ${T}` } });
ok(verified.status === 200 && verified.data?.status === 'VERIFIED', `duyệt khối lượng (status=${verified.status} ${JSON.stringify(verified.data).slice(0, 150)})`);

// verified_at thật là hôm nay — lùi về 04/01 để nằm trong kỳ đo (as_of 05/01).
const owner = getOwnerDb();
await owner.prepare("UPDATE progress_entries SET verified_at = '2026-01-04T00:00:00.000Z' WHERE id = ?").runAsync(entry.data.id);

// Thanh toán 20.000 qua chuỗi hợp đồng thật.
const contract = await api(`/api/projects/${PID}/contracts`, { method: 'POST', ...J(T, { contract_no: 'EV-HD-1', signed_date: '2025-12-01', total_value: 100000000 }) });
const invoice = await api(`/api/contracts/${contract.data.id}/invoices`, { method: 'POST', ...J(T, { invoice_no: 'EV-INV-1', invoice_date: '2026-01-02', amount: 10000000 }) });
const pr = await api(`/api/invoices/${invoice.data.id}/payment-requests`, { method: 'POST', ...J(T, { request_no: 'EV-PR-1', request_date: '2026-01-02', amount: 20000 }) });
ok(pr.status === 200, `tạo PR 20.000 (status=${pr.status})`);
const appr = await api(`/api/payment-requests/${pr.data.id}`, { method: 'PUT', ...J(T, { status: 'APPROVED' }) });
ok(appr.status === 200, `duyệt PR (status=${appr.status})`);
const pay = await api(`/api/payment-requests/${pr.data.id}/payments`, { method: 'POST', ...J(T, { paid_amount: 20000, paid_date: '2026-01-03', paid_method: 'BANK_TRANSFER' }) });
ok(pay.status === 201, `chi 20.000 ngày 03/01 (status=${pay.status} ${JSON.stringify(pay.data).slice(0, 150)})`);

const H = { Authorization: `Bearer ${T}` };
const evm = await api(`/api/projects/${PID}/evm?as_of=2026-01-05`, { headers: H });
ok(evm.status === 200, `GET evm (status=${evm.status})`);
const d = evm.data || {};
ok(d.bac === 200000 && d.pv === 100000 && d.ev === 25000 && d.ac === 20000,
  `BAC/PV/EV/AC đúng số tay (bac=${d.bac} pv=${d.pv} ev=${d.ev} ac=${d.ac})`);
ok(d.cpi === 1.25 && d.spi === 0.25 && d.cv === 5000 && d.sv === -75000,
  `CPI/SPI/CV/SV (cpi=${d.cpi} spi=${d.spi} cv=${d.cv} sv=${d.sv})`);
ok(d.eac === 160000 && d.etc === 140000 && d.pct_complete === 12.5,
  `EAC/ETC/%complete (eac=${d.eac} etc=${d.etc} pct=${d.pct_complete})`);
ok(d.ac_basis === 'paid_amount_cash' && d.period_closed === false, 'nhãn ac_basis cash + chưa đóng kỳ');

// Đóng kỳ 05/01, rồi sửa nguồn: qty verified 25 -> 35. Kỳ đóng giữ nguyên.
const closed = await api(`/api/projects/${PID}/evm/close`, { method: 'POST', ...J(T, { as_of: '2026-01-05' }) });
ok(closed.status === 200 && closed.data?.period_closed === true && closed.data?.ev === 25000,
  `đóng kỳ 05/01 (closed=${closed.data?.period_closed} ev=${closed.data?.ev})`);
await owner.prepare('UPDATE progress_entries SET qty = 35 WHERE id = ?').runAsync(entry.data.id);
const afterClose = await api(`/api/projects/${PID}/evm?as_of=2026-01-05`, { headers: H });
ok(afterClose.data?.period_closed === true && afterClose.data?.ev === 25000,
  `kỳ đã đóng giữ snapshot EV=25.000 dù nguồn đổi (ev=${afterClose.data?.ev})`);
const nextDay = await api(`/api/projects/${PID}/evm?as_of=2026-01-06`, { headers: H });
ok(nextDay.data?.period_closed === false && nextDay.data?.ev === 35000 && nextDay.data?.pv === 120000,
  `kỳ mở 06/01 tính lại EV=35.000 PV=120.000 (ev=${nextDay.data?.ev} pv=${nextDay.data?.pv})`);

await closeDb();
summary();
