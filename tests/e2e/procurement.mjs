import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

// Mua hàng & kho v2: MR → duyệt → PO → phát hành → GRN → POST → tồn kho.
// DB scratch riêng; mọi dòng sinh trong bài và bị xoá cùng database.
const s = await scratch({ prefix: 'proc', port: 3518 });
const base = 'http://127.0.0.1:3518';
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

async function api(as, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(as ? { Authorization: `Bearer ${as}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data, headers: res.headers };
}
async function login(email) {
  const r = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'admin123' }) });
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}
const qty = (row) => Number(row?.qty ?? 0);
const stockOf = async (token, pid, warehouseId, code) => {
  const r = await api(token, `/api/projects/${pid}/procurement/stock?warehouse_id=${warehouseId}&material_code=${code}`);
  if (r.status !== 200) console.log(`    [stock ${code}] HTTP ${r.status}: ${JSON.stringify(r.data)}`);
  return r.status === 200 ? qty(r.data[0]) : null;
};

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const pmToken = await login('pm@hbg.com');
  const siteToken = await login('site@hbg.com');
  const procToken = await login('procurement@hbg.com');

  // ── Dự án + thành viên + nhà cung cấp ────────────────────────────────────
  const projectRes = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `PROC-${Date.now()}`, name_vi: 'Dự án kiểm thử mua hàng' }),
  });
  assert.equal(projectRes.status, 201, JSON.stringify(projectRes.data));
  const pid = projectRes.data.id;
  const users = (await s.db.query("SELECT id, email FROM users WHERE email IN ('pm@hbg.com','site@hbg.com','procurement@hbg.com')")).rows;
  for (const user of users) {
    const m = await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: user.id }) });
    assert.ok([200, 201].includes(m.status), `add member ${user.email}: ${m.status}`);
  }
  const tenant = (await s.db.query('SELECT tenant_id FROM users WHERE email = $1', ['admin@hbg.com'])).rows[0].tenant_id;
  const vendor = (await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING id",
    [tenant, `V-${Date.now()}`, 'NCC kiểm thử'],
  )).rows[0];

  // ── Kho ─────────────────────────────────────────────────────────────────
  const warehouse = await api(procToken, `/api/projects/${pid}/procurement/warehouses`, {
    method: 'POST', body: JSON.stringify({ code: `WH-${Date.now()}`, name_vi: 'Kho công trường', type: 'SITE' }),
  });
  check('procurement tạo kho', warehouse.status === 201 && warehouse.data.code?.startsWith('WH-'), `${warehouse.status} ${warehouse.data.code}`);
  const duplicateWarehouse = await api(procToken, `/api/projects/${pid}/procurement/warehouses`, {
    method: 'POST', body: JSON.stringify({ code: warehouse.data.code, name_vi: 'Kho trùng' }),
  });
  check('mã kho trùng → 409', duplicateWarehouse.status === 409, String(duplicateWarehouse.status));
  const siteWarehouse = await api(siteToken, `/api/projects/${pid}/procurement/warehouses`, {
    method: 'POST', body: JSON.stringify({ code: `WH-S-${Date.now()}`, name_vi: 'Kho site tự tạo' }),
  });
  check('site không được tạo kho → 403', siteWarehouse.status === 403, String(siteWarehouse.status));
  const warehouses = await api(siteToken, `/api/projects/${pid}/procurement/warehouses`);
  check('site vẫn đọc được danh sách kho', warehouses.status === 200 && warehouses.data.some((w) => w.id === warehouse.data.id), `${warehouses.status} rows=${warehouses.data.length}`);

  // ── Yêu cầu vật tư (MR) ──────────────────────────────────────────────────
  const mrBody = {
    code: `MR-${Date.now()}`, need_date: '2026-12-15', priority: 'URGENT',
    lines: [
      { material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 100 },
      { material_code: 'XM-PCB40', name_vi: 'Xi măng PCB40', unit: 'bao', qty: 50 },
    ],
  };
  const mr = await api(siteToken, `/api/projects/${pid}/procurement/material-requests`, {
    method: 'POST', body: JSON.stringify(mrBody),
  });
  check('site tạo MR DRAFT 2 dòng', mr.status === 201 && mr.data.status === 'DRAFT' && mr.data.lines.length === 2, `${mr.status} ${mr.data.status} lines=${mr.data.lines?.length}`);
  const emptyLines = await api(siteToken, `/api/projects/${pid}/procurement/material-requests`, {
    method: 'POST', body: JSON.stringify({ code: `MR-E-${Date.now()}`, lines: [] }),
  });
  check('MR không dòng → 422', emptyLines.status === 422 && emptyLines.data.code === 'LINES_REQUIRED', `${emptyLines.status} ${emptyLines.data.code}`);
  const badQty = await api(siteToken, `/api/projects/${pid}/procurement/material-requests`, {
    method: 'POST', body: JSON.stringify({ code: `MR-Q-${Date.now()}`, lines: [{ material_code: 'X', name_vi: 'X', qty: 0 }] }),
  });
  check('MR qty ≤ 0 → 422', badQty.status === 422 && badQty.data.code === 'QTY_INVALID', `${badQty.status} ${badQty.data.code}`);

  const submitted = await api(siteToken, `/api/material-requests/${mr.data.id}/submit`, { method: 'POST' });
  check('site trình MR', submitted.status === 200 && submitted.data.status === 'SUBMITTED', `${submitted.status} ${submitted.data.status}`);
  const siteApprove = await api(siteToken, `/api/material-requests/${mr.data.id}/approve`, { method: 'POST' });
  check('site không được duyệt MR → 403', siteApprove.status === 403, String(siteApprove.status));
  const approved = await api(procToken, `/api/material-requests/${mr.data.id}/approve`, { method: 'POST' });
  check('procurement duyệt MR', approved.status === 200 && approved.data.status === 'APPROVED' && Number(approved.data.approved_by) > 0, `${approved.status} ${approved.data.status}`);

  // Tự duyệt: người tạo không được duyệt MR của chính mình (trừ admin/CEO).
  const ownMr = await api(pmToken, `/api/projects/${pid}/procurement/material-requests`, {
    method: 'POST', body: JSON.stringify({ code: `MR-OWN-${Date.now()}`, lines: [{ material_code: 'OWN', name_vi: 'Tự duyệt', qty: 1 }] }),
  });
  await api(pmToken, `/api/material-requests/${ownMr.data.id}/submit`, { method: 'POST' });
  const selfApprove = await api(pmToken, `/api/material-requests/${ownMr.data.id}/approve`, { method: 'POST' });
  check('người tạo không tự duyệt MR', selfApprove.status === 403 && selfApprove.data.code === 'SELF_APPROVAL_FORBIDDEN', `${selfApprove.status} ${selfApprove.data.code}`);
  const rejected = await api(procToken, `/api/material-requests/${ownMr.data.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: 'Thiếu quy cách' }) });
  check('từ chối MR kèm lý do', rejected.status === 200 && rejected.data.status === 'REJECTED' && rejected.data.rejection_reason === 'Thiếu quy cách', `${rejected.status} ${rejected.data.status}`);

  // ── Đơn đặt hàng (PO) ────────────────────────────────────────────────────
  const poBody = {
    code: `PO-${Date.now()}`, vendor_id: vendor.id, material_request_id: mr.data.id,
    order_date: '2026-12-05', expected_date: '2026-12-12',
    lines: [
      { material_request_line_id: mr.data.lines[0].id, material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 100, unit_price: 10 },
      { material_request_line_id: mr.data.lines[1].id, material_code: 'XM-PCB40', name_vi: 'Xi măng PCB40', unit: 'bao', qty: 50, unit_price: 20 },
    ],
  };
  const po = await api(procToken, `/api/projects/${pid}/procurement/purchase-orders`, {
    method: 'POST', body: JSON.stringify(poBody),
  });
  check('tạo PO từ MR đã duyệt', po.status === 201 && po.data.lines.length === 2 && po.data.material_request_id === mr.data.id, `${po.status} lines=${po.data.lines?.length}`);
  check('PO làm MR chuyển ORDERED', po.data.status === 'DRAFT' && (await api(procToken, `/api/material-requests/${mr.data.id}`)).data.status === 'ORDERED');
  const poOnDraftMr = await api(procToken, `/api/projects/${pid}/procurement/purchase-orders`, {
    method: 'POST', body: JSON.stringify({ code: `PO-BAD-${Date.now()}`, vendor_id: vendor.id, material_request_id: ownMr.data.id, lines: [{ material_code: 'X', name_vi: 'X', qty: 1, unit_price: 1 }] }),
  });
  check('PO từ MR chưa duyệt → 422', poOnDraftMr.status === 422 && poOnDraftMr.data.code === 'MR_NOT_APPROVED', `${poOnDraftMr.status} ${poOnDraftMr.data.code}`);
  const issued = await api(procToken, `/api/purchase-orders/${po.data.id}/issue`, { method: 'POST' });
  check('phát hành PO', issued.status === 200 && issued.data.status === 'ISSUED' && Number(issued.data.issued_by) > 0, `${issued.status} ${issued.data.status}`);
  const patchIssued = await api(procToken, `/api/purchase-orders/${po.data.id}`, { method: 'PATCH', body: JSON.stringify({ note: 'sửa sau khi phát hành' }) });
  check('PO đã phát hành không sửa được → 409', patchIssued.status === 409 && patchIssued.data.code === 'PO_LOCKED', `${patchIssued.status} ${patchIssued.data.code}`);

  // ── Biên nhận (GRN) → tồn kho ────────────────────────────────────────────
  const grnOf = (code, qtyThep, qtyXi) => ({
    code, warehouse_id: warehouse.data.id, received_date: '2026-12-10',
    lines: [
      { purchase_order_line_id: po.data.lines[0].id, qty_received: qtyThep },
      { purchase_order_line_id: po.data.lines[1].id, qty_received: qtyXi },
    ],
  });
  const grn1 = await api(siteToken, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST', body: JSON.stringify(grnOf(`GRN-1-${Date.now()}`, 60, 30)),
  });
  check('tạo GRN DRAFT', grn1.status === 201 && grn1.data.status === 'DRAFT', `${grn1.status} ${grn1.data.status}`);
  const stockBeforePost = await stockOf(procToken, pid, warehouse.data.id, 'THEP-D10');
  check('GRN DRAFT chưa vào tồn kho', stockBeforePost === 0, `stock=${stockBeforePost}`);
  const posted1 = await api(pmToken, `/api/goods-receipts/${grn1.data.id}/post`, { method: 'POST' });
  check('PM ghi sổ GRN', posted1.status === 200 && posted1.data.status === 'POSTED' && Number(posted1.data.posted_by) > 0, `${posted1.status} ${posted1.data.status}`);
  check('tồn kho tăng theo GRN', (await stockOf(procToken, pid, warehouse.data.id, 'THEP-D10')) === 60);

  const overReceipt = await api(siteToken, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST', body: JSON.stringify(grnOf(`GRN-OVER-${Date.now()}`, 50, 0)),
  });
  check('nhận vượt khối lượng → 422', overReceipt.status === 422 && overReceipt.data.code === 'OVER_RECEIPT', `${overReceipt.status} ${overReceipt.data.code}`);

  const grn2 = await api(siteToken, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST', body: JSON.stringify(grnOf(`GRN-2-${Date.now()}`, 40, 20)),
  });
  const posted2 = await api(pmToken, `/api/goods-receipts/${grn2.data.id}/post`, { method: 'POST' });
  check('ghi sổ GRN bổ sung', posted2.status === 200, String(posted2.status));
  const poAfter = await api(procToken, `/api/purchase-orders/${po.data.id}`);
  check('PO chuyển RECEIVED khi đủ hàng', poAfter.data.status === 'RECEIVED', poAfter.data.status);
  check('tồn kho cộng dồn 2 GRN', (await stockOf(procToken, pid, warehouse.data.id, 'THEP-D10')) === 100);

  const extra = await api(siteToken, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST', body: JSON.stringify(grnOf(`GRN-3-${Date.now()}`, 1, 0)),
  });
  check('PO đã nhận đủ → không tạo GRN (422)', extra.status === 422 && extra.data.code === 'PO_NOT_OPEN', `${extra.status} ${extra.data.code}`);

  // ── Huỷ biên nhận đảo tồn kho ────────────────────────────────────────────
  const voided2 = await api(pmToken, `/api/goods-receipts/${grn2.data.id}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Giao nhầm lô' }) });
  check('huỷ GRN đã ghi sổ', voided2.status === 200 && voided2.data.status === 'VOIDED', `${voided2.status} ${voided2.data.status}`);
  check('huỷ GRN đảo tồn kho', (await stockOf(procToken, pid, warehouse.data.id, 'THEP-D10')) === 60);
  const poReverted = await api(procToken, `/api/purchase-orders/${po.data.id}`);
  check('PO lùi về PARTIALLY_RECEIVED', poReverted.data.status === 'PARTIALLY_RECEIVED', poReverted.data.status);

  // ── Xuất kho / điều chỉnh ────────────────────────────────────────────────
  const issue = await api(procToken, `/api/projects/${pid}/procurement/inventory-transactions`, {
    method: 'POST', body: JSON.stringify({ warehouse_id: warehouse.data.id, material_code: 'THEP-D10', txn_type: 'ISSUE', qty: 30, note: 'Xuất thi công' }),
  });
  check('xuất kho 30', issue.status === 201 && Number(issue.data.qty_delta) === -30, `${issue.status} delta=${issue.data.qty_delta}`);
  check('tồn sau xuất = 30', (await stockOf(procToken, pid, warehouse.data.id, 'THEP-D10')) === 30);
  const overIssue = await api(procToken, `/api/projects/${pid}/procurement/inventory-transactions`, {
    method: 'POST', body: JSON.stringify({ warehouse_id: warehouse.data.id, material_code: 'THEP-D10', txn_type: 'ISSUE', qty: 1000 }),
  });
  check('xuất quá tồn → 422', overIssue.status === 422 && overIssue.data.code === 'INSUFFICIENT_STOCK', `${overIssue.status} ${overIssue.data.code}`);
  // B16 (từ bài legacy T10 lifecycle): transition bị 422 phải KHÔNG đổi dòng và KHÔNG ghi
  // audit, và response lỗi phải mang X-Request-ID để tra log. Đo trước/sau, không
  // chỉ đọc mã lỗi.
  const grnBefore = await api(procToken, `/api/goods-receipts/${grn1.data.id}`);
  const auditBefore = (await s.db.query("SELECT count(*)::int n FROM audit_log WHERE resource_type='goods_receipt' AND resource_id=$1", [grn1.data.id])).rows[0].n;
  const voidConsumed = await api(pmToken, `/api/goods-receipts/${grn1.data.id}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Huỷ sau khi đã xuất' }) });
  check('không huỷ GRN khi hàng đã xuất → 422', voidConsumed.status === 422 && voidConsumed.data.code === 'GRN_STOCK_CONSUMED', `${voidConsumed.status} ${voidConsumed.data.code}`);
  const grnAfter = await api(procToken, `/api/goods-receipts/${grn1.data.id}`);
  const auditAfter = (await s.db.query("SELECT count(*)::int n FROM audit_log WHERE resource_type='goods_receipt' AND resource_id=$1", [grn1.data.id])).rows[0].n;
  check('422 không đổi GRN và không ghi audit', grnAfter.data.status === 'POSTED' && grnAfter.data.status === grnBefore.data.status
    && grnAfter.data.voided_at === grnBefore.data.voided_at && auditAfter === auditBefore,
  `status=${grnBefore.data.status}→${grnAfter.data.status} voided_at=${grnAfter.data.voided_at} audit=${auditBefore}→${auditAfter}`);
  check('422 có X-Request-ID', voidConsumed.headers.get('x-request-id') != null, String(voidConsumed.headers.get('x-request-id')));
  // B16 (từ bài legacy T10 lifecycle): vai trò chỉ ĐỌC vật tư không được huỷ GRN → 403.
  const accUser = (await s.db.query("SELECT id FROM users WHERE email = 'accounting@hbg.com'")).rows[0];
  await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: accUser.id }) });
  const accToken = await login('accounting@hbg.com');
  const voidByAccounting = await api(accToken, `/api/goods-receipts/${grn1.data.id}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Không có quyền' }) });
  check('vai trò không có quyền huỷ GRN → 403', voidByAccounting.status === 403, `${voidByAccounting.status} ${voidByAccounting.data.code || ''}`);
  const adjust = await api(procToken, `/api/projects/${pid}/procurement/inventory-transactions`, {
    method: 'POST', body: JSON.stringify({ warehouse_id: warehouse.data.id, material_code: 'THEP-D10', txn_type: 'ADJUSTMENT', qty_delta: 10, note: 'Kiểm kê thừa' }),
  });
  check('điều chỉnh tồn +10', adjust.status === 201 && (await stockOf(procToken, pid, warehouse.data.id, 'THEP-D10')) === 40, `${adjust.status}`);
  const adjustNoNote = await api(procToken, `/api/projects/${pid}/procurement/inventory-transactions`, {
    method: 'POST', body: JSON.stringify({ warehouse_id: warehouse.data.id, material_code: 'THEP-D10', txn_type: 'ADJUSTMENT', qty_delta: -1 }),
  });
  check('điều chỉnh thiếu lý do → 422', adjustNoNote.status === 422 && adjustNoNote.data.code === 'NOTE_REQUIRED', `${adjustNoNote.status} ${adjustNoNote.data.code}`);

  // ── Tổng hợp + phân trang ────────────────────────────────────────────────
  // Một GRN nháp còn treo để summary phải báo việc cần xử lý.
  const pending = await api(siteToken, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST',
    body: JSON.stringify({
      code: `GRN-PENDING-${Date.now()}`, warehouse_id: warehouse.data.id, received_date: '2026-12-11',
      lines: [{ purchase_order_line_id: po.data.lines[0].id, qty_received: 10 }],
    }),
  });
  check('tạo GRN nháp chờ ghi sổ', pending.status === 201, String(pending.status));
  const summary = await api(procToken, `/api/projects/${pid}/procurement/summary`);
  check('summary đếm đúng chứng từ', summary.status === 200 && (summary.data.purchase_orders.RECEIVED || 0) + (summary.data.purchase_orders.PARTIALLY_RECEIVED || 0) === 1, JSON.stringify(summary.data.purchase_orders));
  check('summary giá trị PO', Number(summary.data.po_value) === 2000 && Number(summary.data.received_value) === 1200, `po=${summary.data.po_value} received=${summary.data.received_value}`);
  check('summary nêu việc cần xử lý', summary.data.data_quality.some((row) => row.code === 'GRN_NOT_POSTED' && row.count === 1), JSON.stringify(summary.data.data_quality));
  const list = await api(procToken, `/api/projects/${pid}/procurement/material-requests?limit=1`);
  check('danh sách MR có X-Total-Count', list.status === 200 && list.data.length === 1 && Number(list.headers.get('X-Total-Count')) >= 2, `${list.status} rows=${list.data.length} total=${list.headers.get('X-Total-Count')}`);

  // ── Cách ly dự án ────────────────────────────────────────────────────────
  const otherProject = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `PROC-X-${Date.now()}`, name_vi: 'Dự án khác' }),
  });
  const otherMr = await api(admin, `/api/projects/${otherProject.data.id}/procurement/material-requests`, {
    method: 'POST', body: JSON.stringify({ code: `MR-X-${Date.now()}`, lines: [{ material_code: 'X', name_vi: 'X', qty: 1 }] }),
  });
  const crossList = await api(siteToken, `/api/projects/${otherProject.data.id}/procurement/material-requests`);
  check('MR dự án khác → 404', crossList.status === 404, String(crossList.status));
  const crossById = await api(siteToken, `/api/material-requests/${otherMr.data.id}`);
  check('mở MR dự án khác theo id → 404', crossById.status === 404, String(crossById.status));

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Procurement: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exit(1);
  }
} finally {
  await s.close();
}
