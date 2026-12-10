import '../tools/require-test-target.mjs';
// M2 (WP9): tiền và khối lượng không bao giờ so sánh bằng float.
//
// Ba ca, mỗi ca từng sai theo một kiểu khác nhau:
//   1. release retention: `held - released` bằng float, `0.3 - 0.1` là
//      0.19999999999999998 nên lần release 0.2 bị từ chối dù còn đúng 0.2.
//   2. lead-time: cộng `qty` nhận bằng float, `0.7 + 0.1` là 0.7999999999999999
//      nên dòng PO qty 0.8 không bao giờ "đủ" ⇒ pending, avg_days null.
//   3. qty NUMERIC(18,4): 0.00004 lọt kiểm `> 0` rồi Postgres làm tròn về 0.0000
//      và CHECK ném 500 thay vì 4xx tường minh.
//
// Ca 1 và 3 đi qua HTTP thật; ca 2 gọi hàm thuần mà route dùng.
import { api, loginAs, J, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

const CODE = `MONEY-${Date.now()}`;
const projectScope = `project_id IN (SELECT id FROM projects WHERE code LIKE 'MONEY-%')`;
cleanupRowsOnExit([
  ['inventory_transactions', projectScope],
  ['goods_receipt_lines', `goods_receipt_id IN (SELECT id FROM goods_receipts WHERE ${projectScope})`],
  ['goods_receipts', projectScope],
  ['purchase_order_lines', `purchase_order_id IN (SELECT id FROM purchase_orders WHERE ${projectScope})`],
  ['purchase_orders', projectScope],
  ['material_request_lines', `material_request_id IN (SELECT id FROM material_requests WHERE ${projectScope})`],
  ['material_requests', projectScope],
  ['warehouses', projectScope],
  ['payments', projectScope],
  ['payment_requests', `invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id JOIN projects p ON p.id = c.project_id WHERE p.code LIKE 'MONEY-%')`],
  ['invoices', `contract_id IN (SELECT id FROM contracts WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'MONEY-%'))`],
  ['contracts', `project_id IN (SELECT id FROM projects WHERE code LIKE 'MONEY-%')`],
  ['projects', `code LIKE 'MONEY-%'`],
], { label: 'money-precision' });

const T = await loginAs('admin@hbg.com');
if (!T) { console.log('NO TOKEN'); process.exit(1); }
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code: CODE, name_vi: 'Money precision' }) });
const PID = proj.data?.id;
if (!PID) { console.log(`FAIL — create project: ${JSON.stringify(proj.data).slice(0, 200)}`); process.exit(1); }
ok(true, `project ${PID} (${CODE})`);

// ── Ca 1: release retention 0.1 rồi 0.2 trên khoản giữ 0.3 ──────────────────
const contract = await api(`/api/projects/${PID}/contracts`, { method: 'POST', ...J(T, { contract_no: `HD-${CODE}`, total_value: 1000 }) });
const invoice = await api(`/api/contracts/${contract.data?.id}/invoices`, { method: 'POST', ...J(T, { invoice_no: `INV-${CODE}`, amount: 1000 }) });
const pr = await api(`/api/invoices/${invoice.data?.id}/payment-requests`, { method: 'POST', ...J(T, { request_no: `PR-${CODE}`, amount: 1, retention_amount: 0.3 }) });
ok(contract.status === 200 && invoice.status === 200 && pr.status === 200, `chain contract→invoice→PR (${contract.status}/${invoice.status}/${pr.status})`);
const PRID = pr.data?.id;
await api(`/api/payment-requests/${PRID}`, { method: 'PUT', ...J(T, { status: 'APPROVED' }) });
const pay = await api(`/api/payment-requests/${PRID}/payments`, { method: 'POST', ...J(T, { paid_amount: 1, retention_held: 0.3 }) });
ok(pay.status === 201, `payment PAID (status=${pay.status})`);
const rel1 = await api(`/api/payment-requests/${PRID}/retention/release`, { method: 'POST', ...J(T, { released_amount: 0.1 }) });
ok(rel1.status === 200, `release 0.1/0.3 (status=${rel1.status})`);
const rel2 = await api(`/api/payment-requests/${PRID}/retention/release`, { method: 'POST', ...J(T, { released_amount: 0.2 }) });
ok(rel2.status === 200 && rel2.data?.retention_status === 'RELEASED',
  `release nốt 0.2 phải trọn khoản giữ 0.3 (status=${rel2.status}, retention_status=${rel2.data?.retention_status}, error=${JSON.stringify(rel2.data?.error || '')})`);

// ── Ca 2: lead-time cộng khối lượng nhận bằng micros ─────────────────────
const { aggregateLeadTime } = await import('../../backend/src/lib/lead-time.js');
const agg = aggregateLeadTime(
  [{ id: 1, qty: 0.8, start_date: '2026-01-01' }],
  [
    { po_line_id: 1, grn_id: 1, id: 1, received_date: '2026-01-03', qty: 0.7 },
    { po_line_id: 1, grn_id: 2, id: 2, received_date: '2026-01-05', qty: 0.1 },
  ],
);
ok(agg.measured_lines === 1 && agg.avg_days === 4,
  `lead-time 0.7 + 0.1 đủ 0.8 (measured=${agg.measured_lines}, avg_days=${agg.avg_days}, pending=${agg.pending_lines})`);

// ── Ca 3: qty làm tròn về 0 dưới NUMERIC(18,4) phải là 4xx, không 500 ─────
const mr = await api(`/api/projects/${PID}/procurement/material-requests`, {
  method: 'POST', ...J(T, { code: `MR-${CODE}`, lines: [{ material_code: 'M-1', name_vi: 'Vật tư', qty: 0.00004 }] }),
});
ok(mr.status === 422 && mr.data?.code === 'QTY_INVALID',
  `MR qty 0.00004 (NUMERIC(18,4) → 0.0000) phải 422 QTY_INVALID (status=${mr.status}, code=${mr.data?.code || '-'}, error=${JSON.stringify(mr.data?.error || '').slice(0, 120)})`);

const wh = await api(`/api/projects/${PID}/procurement/warehouses`, { method: 'POST', ...J(T, { code: `WH-${CODE}`, name_vi: 'Kho test' }) });
const inv = await api(`/api/projects/${PID}/procurement/inventory-transactions`, {
  method: 'POST', ...J(T, { warehouse_id: wh.data?.id, material_code: 'M-1', txn_type: 'ADJUSTMENT', qty_delta: 0.00004, note: 'precision test' }),
});
ok(inv.status === 422, `inventory qty_delta 0.00004 phải 422, không 500 (status=${inv.status}, error=${JSON.stringify(inv.data?.error || '').slice(0, 120)})`);

summary();
