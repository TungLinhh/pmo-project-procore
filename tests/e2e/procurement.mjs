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
  const issued = await api(pmToken, `/api/purchase-orders/${po.data.id}/issue`, { method: 'POST' });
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

  // ── Kho: chặn vượt trần, điều chỉnh âm, sai số NUMERIC ───────────────────
  // Ba lỗi cùng gốc: kiểm theo từng dòng, so sánh bằng float, và chỉ chặn tồn
  // âm ở nhánh ISSUE. PO phụ không gắn MR, dùng chung kho của dự án.
  let seq = 0;
  const nextCode = (prefix) => `${prefix}-${Date.now()}-${++seq}`;
  const makeIssuedPo = async (lines) => {
    const created = await api(procToken, `/api/projects/${pid}/procurement/purchase-orders`, {
      method: 'POST', body: JSON.stringify({ code: nextCode('PO-K'), vendor_id: vendor.id, order_date: '2026-12-05', lines }),
    });
    assert.equal(created.status, 201, `tạo PO phụ: ${JSON.stringify(created.data)}`);
    // Bốn mắt phát hành PO: người tạo (procurement) không tự phát hành — PM phát hành.
    const issuedPo = await api(pmToken, `/api/purchase-orders/${created.data.id}/issue`, { method: 'POST' });
    assert.equal(issuedPo.status, 200, `phát hành PO phụ: ${JSON.stringify(issuedPo.data)}`);
    return created.data;
  };
  const createGrn = (poId, lines) => api(siteToken, `/api/purchase-orders/${poId}/goods-receipts`, {
    method: 'POST',
    body: JSON.stringify({ code: nextCode('GRN-K'), warehouse_id: warehouse.data.id, received_date: '2026-12-10', lines }),
  });

  // 1. Hai dòng cùng PO line trong MỘT GRN: 6 + 6 trên PO line 10 phải bị chặn.
  const poCap = await makeIssuedPo([{ material_code: 'CAP-10', name_vi: 'Kiểm trần', unit: 'kg', qty: 10, unit_price: 1 }]);
  const capLine = poCap.lines[0].id;
  const grnOver = await createGrn(poCap.id, [
    { purchase_order_line_id: capLine, qty_received: 6 },
    { purchase_order_line_id: capLine, qty_received: 6 },
  ]);
  check('hai dòng GRN cùng PO line vượt trần → 422', grnOver.status === 422 && grnOver.data.code === 'OVER_RECEIPT', `${grnOver.status} ${grnOver.data.code}`);
  const capGrns = await api(procToken, `/api/projects/${pid}/procurement/goods-receipts?purchase_order_id=${poCap.id}`);
  check('GRN vượt trần không được tạo', capGrns.data.length === 0, `rows=${capGrns.data.length}`);
  check('GRN vượt trần không sinh tồn kho', (await stockOf(procToken, pid, warehouse.data.id, 'CAP-10')) === 0);
  check('PO chưa nhận vẫn ISSUED', (await api(procToken, `/api/purchase-orders/${poCap.id}`)).data.status === 'ISSUED');

  // Đường ghi sổ vẫn phải chặn GRN cũ (dữ liệu tạo trước khi vá) có hai dòng
  // cùng PO line vượt trần.
  const adminId = (await s.db.query("SELECT id FROM users WHERE email = 'admin@hbg.com'")).rows[0].id;
  const legacyGrn = (await s.db.query(
    `INSERT INTO goods_receipts (tenant_id, project_id, purchase_order_id, warehouse_id, code, received_date, received_by, created_by)
     VALUES ($1,$2,$3,$4,$5,'2026-12-10',$6,$6) RETURNING id`,
    [tenant, pid, poCap.id, warehouse.data.id, nextCode('GRN-LEGACY'), adminId],
  )).rows[0];
  for (const q of [6, 6]) {
    await s.db.query(
      `INSERT INTO goods_receipt_lines (tenant_id, goods_receipt_id, purchase_order_line_id, qty_received)
       VALUES ($1,$2,$3,$4)`,
      [tenant, legacyGrn.id, capLine, q],
    );
  }
  const postLegacy = await api(pmToken, `/api/goods-receipts/${legacyGrn.id}/post`, { method: 'POST' });
  check('ghi sổ GRN hai dòng cùng PO line vượt trần → 422', postLegacy.status === 422 && postLegacy.data.code === 'OVER_RECEIPT', `${postLegacy.status} ${postLegacy.data.code}`);
  check('PO vẫn ISSUED sau ghi sổ bị chặn', (await api(procToken, `/api/purchase-orders/${poCap.id}`)).data.status === 'ISSUED');

  // 2. ADJUSTMENT âm không được đưa tồn xuống dưới 0.
  const negativeAdjust = await api(procToken, `/api/projects/${pid}/procurement/inventory-transactions`, {
    method: 'POST', body: JSON.stringify({ warehouse_id: warehouse.data.id, material_code: 'ADJ-ZERO', txn_type: 'ADJUSTMENT', qty_delta: -5, note: 'Kiểm kê thiếu' }),
  });
  check('điều chỉnh âm khi tồn 0 → 422', negativeAdjust.status === 422 && negativeAdjust.data.code === 'INSUFFICIENT_STOCK', `${negativeAdjust.status} ${negativeAdjust.data.code}`);
  check('tồn vẫn 0 sau điều chỉnh bị chặn', (await stockOf(procToken, pid, warehouse.data.id, 'ADJ-ZERO')) === 0);

  // 3. NUMERIC(18,4) về JS float: 0.1 + 0.2 không được vượt 0.3.
  const poFloat = await makeIssuedPo([{ material_code: 'FLOAT-A', name_vi: 'Thép lẻ', unit: 'kg', qty: 0.3, unit_price: 1 }]);
  const floatLine = poFloat.lines[0].id;
  const float1 = await createGrn(poFloat.id, [{ purchase_order_line_id: floatLine, qty_received: 0.1 }]);
  check('nhận 0.1 trên PO 0.3 → 201', float1.status === 201, `${float1.status} ${float1.data.code || ''}`);
  await api(pmToken, `/api/goods-receipts/${float1.data.id}/post`, { method: 'POST' });
  const float2 = await createGrn(poFloat.id, [{ purchase_order_line_id: floatLine, qty_received: 0.2 }]);
  check('nhận tiếp 0.2 trên PO 0.3 → 201, không 422 oan', float2.status === 201, `${float2.status} ${float2.data.code || ''}`);
  if (float2.status === 201) await api(pmToken, `/api/goods-receipts/${float2.data.id}/post`, { method: 'POST' });
  check('tồn đúng 0.3', (await stockOf(procToken, pid, warehouse.data.id, 'FLOAT-A')) === 0.3);
  // 0.1 + 0.2 cộng bằng Number ra 0.30000000000000004 ⇒ so float thô làm PO đủ
  // hàng không bao giờ chuyển RECEIVED. Trạng thái PO là hệ quả người dùng thấy.
  const floatPo = await api(procToken, `/api/purchase-orders/${poFloat.id}`);
  check('PO 0.3 nhận đủ 0.1 + 0.2 chuyển RECEIVED', floatPo.data.status === 'RECEIVED', floatPo.data.status);

  // Huỷ GRN: tổng đảo của nhiều dòng cùng mã (0.1 + 0.2) không được lớn hơn tồn
  // 0.3 chỉ vì sai số float.
  const poVoidFloat = await makeIssuedPo([{ material_code: 'FLOAT-B', name_vi: 'Thép lẻ 2', unit: 'kg', qty: 0.3, unit_price: 1 }]);
  const voidLine = poVoidFloat.lines[0].id;
  const floatGrn = await createGrn(poVoidFloat.id, [
    { purchase_order_line_id: voidLine, qty_received: 0.1 },
    { purchase_order_line_id: voidLine, qty_received: 0.2 },
  ]);
  check('GRN 0.1 + 0.2 trên PO 0.3 tạo được', floatGrn.status === 201, `${floatGrn.status} ${floatGrn.data.code || ''}`);
  const floatPost = await api(pmToken, `/api/goods-receipts/${floatGrn.data.id}/post`, { method: 'POST' });
  check('ghi sổ GRN 0.1 + 0.2', floatPost.status === 200, `${floatPost.status} ${floatPost.data.code || ''}`);
  const floatVoid = await api(pmToken, `/api/goods-receipts/${floatGrn.data.id}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Nhập nhầm' }) });
  check('huỷ GRN khi tồn vừa đủ → không GRN_STOCK_CONSUMED oan', floatVoid.status === 200, `${floatVoid.status} ${floatVoid.data.code || ''}`);

  // ── PO đang duyệt: khoá nội dung + approve/cancel không deadlock ─────────
  // Chain 2 cấp để sau khi duyệt cấp 1 PO vẫn DRAFT: đúng trạng thái "đang chờ
  // duyệt" mà PATCH từng sửa được. Cấp 1 và 2 đều PROCUREMENT để mọi request
  // trong bài này dùng cùng một token và đều chạm được bước khoá.
  const poChain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'purchase_order', levels: [{ level: 1, role: 'PROCUREMENT' }, { level: 2, role: 'PROCUREMENT' }] }),
  });
  check('cấu hình chain PO 2 cấp', poChain.status === 200, `${poChain.status} ${poChain.data.code || ''}`);

  const makeDraftPo = async (lines) => {
    const created = await api(procToken, `/api/projects/${pid}/procurement/purchase-orders`, {
      method: 'POST',
      body: JSON.stringify({ code: nextCode('PO-LOCK'), vendor_id: vendor.id, order_date: '2026-12-05', lines }),
    });
    assert.equal(created.status, 201, `tạo PO khoá: ${JSON.stringify(created.data)}`);
    return created.data;
  };

  const poLock = await makeDraftPo([{ material_code: 'LOCK-A', name_vi: 'Khoá duyệt', unit: 'kg', qty: 5, unit_price: 10 }]);
  const issueLevel1 = await api(procToken, `/api/purchase-orders/${poLock.id}/issue`, { method: 'POST' });
  check('PO còn DRAFT sau cấp 1/2 (đang chờ duyệt)', issueLevel1.status === 200 && issueLevel1.data.status === 'DRAFT'
    && issueLevel1.data.approval?.status === 'PENDING',
  `${issueLevel1.status} ${issueLevel1.data.status} approval=${issueLevel1.data.approval?.status}`);

  const patchLines = await api(procToken, `/api/purchase-orders/${poLock.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ lines: [{ material_code: 'LOCK-A', name_vi: 'Khoá duyệt', unit: 'kg', qty: 999, unit_price: 777 }] }),
  });
  check('PO đang chờ duyệt: sửa dòng (qty/giá) → 409 PO_LOCKED_FOR_APPROVAL',
    patchLines.status === 409 && patchLines.data.code === 'PO_LOCKED_FOR_APPROVAL',
    `${patchLines.status} ${patchLines.data.code || ''}`);
  const vendor2 = (await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING id",
    [tenant, `V2-${Date.now()}`, 'NCC thứ hai'],
  )).rows[0];
  const patchVendor = await api(procToken, `/api/purchase-orders/${poLock.id}`, {
    method: 'PATCH', body: JSON.stringify({ vendor_id: vendor2.id }),
  });
  check('PO đang chờ duyệt: đổi vendor → 409 PO_LOCKED_FOR_APPROVAL',
    patchVendor.status === 409 && patchVendor.data.code === 'PO_LOCKED_FOR_APPROVAL',
    `${patchVendor.status} ${patchVendor.data.code || ''}`);
  const patchNote = await api(procToken, `/api/purchase-orders/${poLock.id}`, {
    method: 'PATCH', body: JSON.stringify({ note: 'Ghi chú không đổi nội dung duyệt' }),
  });
  check('PO đang chờ duyệt: sửa ghi chú vẫn được', patchNote.status === 200
    && patchNote.data.note === 'Ghi chú không đổi nội dung duyệt', `${patchNote.status} ${patchNote.data.code || ''}`);
  const poLockAfter = await api(procToken, `/api/purchase-orders/${poLock.id}`);
  check('PO bị chặn không đổi qty/giá/vendor', Number(poLockAfter.data.lines[0].qty) === 5
    && Number(poLockAfter.data.lines[0].unit_price) === 10 && poLockAfter.data.vendor_id === vendor.id,
  `qty=${poLockAfter.data.lines[0].qty} giá=${poLockAfter.data.lines[0].unit_price} vendor=${poLockAfter.data.vendor_id}`);

  // Đóng vòng duyệt trực tiếp: đường huỷ thật cũng huỷ PO nên PO không quay lại
  // DRAFT được; đóng instance để chứng minh cổng khoá gắn với approval PENDING.
  await s.db.query(
    `UPDATE approval_instances SET status = 'CANCELLED', closed_at = now()
      WHERE resource_type = 'purchase_order' AND resource_id = $1 AND status = 'PENDING'`,
    [poLock.id],
  );
  const patchAfterClose = await api(procToken, `/api/purchase-orders/${poLock.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ lines: [{ material_code: 'LOCK-A', name_vi: 'Khoá duyệt', unit: 'kg', qty: 6, unit_price: 11 }] }),
  });
  check('hết chờ duyệt: sửa lại được (200)', patchAfterClose.status === 200
    && Number(patchAfterClose.data.lines[0].qty) === 6, `${patchAfterClose.status} ${patchAfterClose.data.code || ''}`);

  // Xen kẽ approve/cancel trên cùng một PO. Hai transaction từng khoá
  // purchase_orders và approval_instances theo thứ tự ngược nhau → Postgres
  // `deadlock detected` (500). Không được có 500; trạng thái cuối phải nhất quán.
  const raceProblems = [];
  for (let round = 1; round <= 5; round++) {
    const poRace = await makeDraftPo([{ material_code: `RACE-${round}`, name_vi: 'Đua duyệt', unit: 'kg', qty: 1, unit_price: 1 }]);
    const opened = await api(procToken, `/api/purchase-orders/${poRace.id}/issue`, { method: 'POST' });
    assert.equal(opened.status, 200, `mở vòng duyệt: ${JSON.stringify(opened.data)}`);
    const settled = await Promise.allSettled([
      api(procToken, `/api/purchase-orders/${poRace.id}/issue`, { method: 'POST' }),
      api(procToken, `/api/purchase-orders/${poRace.id}/cancel`, { method: 'POST' }),
    ]);
    const responses = settled.map((r) => (r.status === 'fulfilled' ? r.value : { status: 0, data: String(r.reason) }));
    for (const r of responses) {
      if (r.status >= 500 || /deadlock/i.test(JSON.stringify(r.data))) {
        raceProblems.push(`vòng ${round}: ${r.status} ${JSON.stringify(r.data).slice(0, 140)}`);
      }
    }
    const finalPo = await api(procToken, `/api/purchase-orders/${poRace.id}`);
    const approvalStatus = finalPo.data.approval?.status;
    const consistent = (finalPo.data.status === 'ISSUED' && approvalStatus === 'APPROVED')
      || (finalPo.data.status === 'CANCELLED' && approvalStatus === 'CANCELLED');
    if (!consistent) raceProblems.push(`vòng ${round}: cuối ${finalPo.data.status}/${approvalStatus}`);
  }
  check('xen kẽ approve/cancel 5 vòng: không 500/deadlock, trạng thái cuối nhất quán',
    raceProblems.length === 0, raceProblems.join(' ; '));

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

  // ── Vòng 5: N4 lines [null] -> 422 (khong 500); N5 dong khong link khong lach tran MR ──
  const nullLineGrn = await api(siteToken, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST', body: JSON.stringify({ code: `GRN-NULL-${Date.now()}`, warehouse_id: warehouse.data.id, received_date: '2026-12-10', lines: [null] }),
  });
  check('GRN lines [null] -> 422 khong 500', nullLineGrn.status === 422 && nullLineGrn.data.code === 'LINE_INVALID', `${nullLineGrn.status} ${nullLineGrn.data.code}`);

  const mrCap = await api(siteToken, `/api/projects/${pid}/procurement/material-requests`, {
    method: 'POST', body: JSON.stringify({ code: `MR-CAP-${Date.now()}`, lines: [{ material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 10 }] }),
  });
  await api(siteToken, `/api/material-requests/${mrCap.data.id}/submit`, { method: 'POST' });
  await api(procToken, `/api/material-requests/${mrCap.data.id}/approve`, { method: 'POST' });
  const poBypass = await api(procToken, `/api/projects/${pid}/procurement/purchase-orders`, {
    method: 'POST', body: JSON.stringify({ code: `PO-BYPASS-${Date.now()}`, vendor_id: vendor.id, material_request_id: mrCap.data.id, order_date: '2026-12-05', lines: [{ material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 99999, unit_price: 10 }] }),
  });
  check('PO dong khong link vuot tran MR -> 422', poBypass.status === 422 && poBypass.data.code === 'PO_QTY_EXCEEDS_MR', `${poBypass.status} ${poBypass.data.code}`);

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Procurement: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exit(1);
  }
} finally {
  await s.close();
}
