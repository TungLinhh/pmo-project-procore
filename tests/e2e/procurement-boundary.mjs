import '../tools/require-test-target.mjs';
import pg from 'pg';
import { api, loginAs, auth, ok, summary, BASE } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

// Biên API mua hàng & kho (báo cáo vòng 3, mục 5.3 + 7.3):
//   - id path/body không phải số, unit_cost NaN/âm, currency quá dài, qty vượt
//     NUMERIC(18,4), expected_date quá khứ khi thiếu order_date ⇒ 400 có `code`,
//     và DB không đổi;
//   - kho inactive chặn CẢ ISSUE lẫn ADJUSTMENT (mã WAREHOUSE_INACTIVE);
//   - stock/warehouses có phân trang + X-Total-Count khớp count(*);
//   - listWorkItemLinks đọc submittal v2 và trả `sources`;
//   - PO đã nhận một phần đóng được, sai trạng thái 422, sai vai trò 403.
//   node scripts/with-test-db.mjs --task T68 -- node tests/e2e/procurement-boundary.mjs
const tag = `PB-${Date.now()}`;
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const count = async (table, where = '', params = []) => Number((await q(`SELECT count(*)::int AS n FROM ${table} ${where}`, params))[0].n);

const projectIds = `(SELECT id FROM projects WHERE code LIKE '${tag}%')`;
// Con trước cha. Đăng ký ở `exit` để vẫn dọn khi bài chết giữa chừng.
const cleanupRules = [
  ['submittals', `project_id IN ${projectIds}`],
  ['material_submittals', `project_id IN ${projectIds}`],
  ['shop_drawings', `project_id IN ${projectIds}`],
  ['goods_receipt_lines', `goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id IN ${projectIds})`],
  ['goods_receipts', `project_id IN ${projectIds}`],
  ['inventory_transactions', `project_id IN ${projectIds}`],
  ['purchase_order_lines', `purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id IN ${projectIds})`],
  ['purchase_orders', `project_id IN ${projectIds}`],
  ['material_request_lines', `material_request_id IN (SELECT id FROM material_requests WHERE project_id IN ${projectIds})`],
  ['material_requests', `project_id IN ${projectIds}`],
  ['warehouses', `project_id IN ${projectIds}`],
  ['work_items', `project_id IN ${projectIds}`],
  ['zones', `project_id IN ${projectIds}`],
  ['vendors', `code LIKE '${tag}%'`],
  ['project_members', `project_id IN ${projectIds}`],
  ['projects', `code LIKE '${tag}%'`],
];
cleanupRowsOnExit(cleanupRules, { label: 'procurement-boundary' });

const call = (token, method, path, body) => api(path, {
  method,
  headers: auth(token),
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const raw = async (token, method, path, body) => {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, headers: response.headers };
};
const line = (extra = {}) => ({ material_code: `${tag}-MAT`, name_vi: 'Vật tư biên', unit: 'kg', qty: 1, unit_price: 10, ...extra });

try {
  await seedTestAccounts(db);
  const admin = await loginAs('admin@hbg.com');
  const procurement = await loginAs('procurement@hbg.com');
  const accounting = await loginAs('accounting@hbg.com');

  const projectRes = await call(admin, 'POST', '/api/projects', { code: `${tag}-P`, name_vi: 'Dự án biên mua hàng' });
  if (projectRes.status !== 201) throw new Error(`tạo dự án: ${projectRes.status} ${JSON.stringify(projectRes.data)}`);
  const pid = projectRes.data.id;
  const tenantId = (await q('SELECT tenant_id FROM projects WHERE id = $1', [pid]))[0].tenant_id;
  const adminId = (await q("SELECT id FROM users WHERE email = 'admin@hbg.com'"))[0].id;
  for (const email of ['procurement@hbg.com', 'accounting@hbg.com']) {
    const userId = (await q('SELECT id FROM users WHERE email = $1', [email]))[0].id;
    const added = await call(admin, 'POST', `/api/projects/${pid}/members`, { user_id: userId });
    if (![200, 201].includes(added.status)) throw new Error(`thêm thành viên ${email}: ${added.status} ${JSON.stringify(added.data)}`);
  }
  const vendor = (await q(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1,$2,$3,'ACTIVE') RETURNING id",
    [tenantId, `${tag}-V`, 'NCC biên'],
  ))[0];

  // ── Kho + tồn kho để đo phân trang ───────────────────────────────────────
  const warehouse = await call(procurement, 'POST', `/api/projects/${pid}/procurement/warehouses`, {
    code: `${tag}-WH`, name_vi: 'Kho biên', type: 'SITE',
  });
  if (warehouse.status !== 201) throw new Error(`tạo kho: ${warehouse.status} ${JSON.stringify(warehouse.data)}`);
  const whId = warehouse.data.id;
  for (const [code, delta] of [['A', 5], ['B', 3]]) {
    const txn = await call(procurement, 'POST', `/api/projects/${pid}/procurement/inventory-transactions`, {
      warehouse_id: whId, material_code: `${tag}-${code}`, txn_type: 'ADJUSTMENT', qty_delta: delta, note: 'Dựng tồn kho',
    });
    if (txn.status !== 201) throw new Error(`dựng tồn ${code}: ${txn.status} ${JSON.stringify(txn.data)}`);
  }

  const stockTotal = await count('stock_balances', 'WHERE project_id = $1 AND qty <> 0', [pid]);
  const stockPage1 = await raw(procurement, 'GET', `/api/projects/${pid}/procurement/stock?limit=1`);
  const stockPage2 = await raw(procurement, 'GET', `/api/projects/${pid}/procurement/stock?limit=1&offset=1`);
  ok(stockPage1.status === 200 && stockPage1.data.length === 1
    && Number(stockPage1.headers.get('x-total-count')) === stockTotal
    && Number(stockPage2.headers.get('x-total-count')) === stockTotal
    && stockPage2.data[0]?.material_code !== stockPage1.data[0]?.material_code,
  `stock phân trang: limit=1 → ${stockPage1.data.length} dòng, X-Total-Count=${stockPage1.headers.get('x-total-count')} khớp count(*)=${stockTotal}, offset đổi dòng`);

  const warehouseTotal = await count('warehouses', 'WHERE tenant_id = $1 AND (project_id = $2 OR project_id IS NULL)', [tenantId, pid]);
  const warehousePage = await raw(procurement, 'GET', `/api/projects/${pid}/procurement/warehouses?limit=1`);
  ok(warehousePage.status === 200 && warehousePage.data.length === 1
    && Number(warehousePage.headers.get('x-total-count')) === warehouseTotal,
  `warehouses phân trang: limit=1 → ${warehousePage.data.length} dòng, X-Total-Count=${warehousePage.headers.get('x-total-count')} khớp count(*)=${warehouseTotal}`);

  // ── Kho inactive chặn cả ISSUE và ADJUSTMENT ─────────────────────────────
  const warehouse2 = await call(procurement, 'POST', `/api/projects/${pid}/procurement/warehouses`, {
    code: `${tag}-WH2`, name_vi: 'Kho tắt', type: 'SUB',
  });
  const wh2Id = warehouse2.data.id;
  const deactivate = await call(procurement, 'PATCH', `/api/warehouses/${wh2Id}`, { active: 'false' });
  const activeInDb = (await q('SELECT active FROM warehouses WHERE id = $1', [wh2Id]))[0].active;
  ok(deactivate.status === 200 && activeInDb === false,
    `active:"false" TẮT kho, không bật (HTTP ${deactivate.status}, DB active=${activeInDb})`);

  const txnCount = () => count('inventory_transactions', 'WHERE project_id = $1', [pid]);
  const txnBeforeIssue = await txnCount();
  const issueInactive = await call(procurement, 'POST', `/api/projects/${pid}/procurement/inventory-transactions`, {
    warehouse_id: wh2Id, material_code: `${tag}-X`, txn_type: 'ISSUE', qty: 1,
  });
  ok(issueInactive.status === 422 && issueInactive.data.code === 'WAREHOUSE_INACTIVE'
    && (await txnCount()) === txnBeforeIssue,
  `ISSUE vào kho inactive → 422 WAREHOUSE_INACTIVE, không ghi giao dịch (${issueInactive.status} ${issueInactive.data.code})`);

  const txnBeforeAdjust = await txnCount();
  const adjustInactive = await call(procurement, 'POST', `/api/projects/${pid}/procurement/inventory-transactions`, {
    warehouse_id: wh2Id, material_code: `${tag}-X`, txn_type: 'ADJUSTMENT', qty_delta: 1, note: 'Kiểm kê',
  });
  ok(adjustInactive.status === 422 && adjustInactive.data.code === 'WAREHOUSE_INACTIVE'
    && (await txnCount()) === txnBeforeAdjust,
  `ADJUSTMENT vào kho inactive → 422 WAREHOUSE_INACTIVE, không ghi giao dịch (${adjustInactive.status} ${adjustInactive.data.code})`);

  // ── Validate biên: mỗi ca 4xx + code, DB không đổi ───────────────────────
  const poCount = () => count('purchase_orders', 'WHERE project_id = $1', [pid]);
  const mrCount = () => count('material_requests', 'WHERE project_id = $1', [pid]);

  const poBeforeBadPath = await poCount();
  const badPath = await call(admin, 'GET', '/api/purchase-orders/abc');
  ok(badPath.status === 400 && badPath.data.code === 'INVALID_PARAM' && (await poCount()) === poBeforeBadPath,
    `GET /purchase-orders/abc → 400 INVALID_PARAM (${badPath.status} ${badPath.data.code})`);

  const whBeforeBadPath = await count('warehouses', 'WHERE project_id = $1', [pid]);
  const badWarehousePath = await call(admin, 'PATCH', '/api/warehouses/abc', { name_vi: 'x' });
  ok(badWarehousePath.status === 400 && badWarehousePath.data.code === 'INVALID_PARAM'
    && (await count('warehouses', 'WHERE project_id = $1', [pid])) === whBeforeBadPath,
  `PATCH /warehouses/abc → 400 INVALID_PARAM (${badWarehousePath.status} ${badWarehousePath.data.code})`);

  const poBeforeBadVendor = await poCount();
  const badVendor = await call(admin, 'POST', `/api/projects/${pid}/procurement/purchase-orders`, {
    code: `${tag}-BAD-V`, vendor_id: 'abc', lines: [line()],
  });
  ok(badVendor.status === 400 && badVendor.data.code === 'INVALID_PARAM' && (await poCount()) === poBeforeBadVendor,
    `PO vendor_id:"abc" → 400 INVALID_PARAM (${badVendor.status} ${badVendor.data.code})`);

  const mrBeforeBadZone = await mrCount();
  const badZone = await call(admin, 'POST', `/api/projects/${pid}/procurement/material-requests`, {
    code: `${tag}-BAD-Z`, zone_id: 'abc', lines: [line()],
  });
  ok(badZone.status === 400 && badZone.data.code === 'INVALID_PARAM' && (await mrCount()) === mrBeforeBadZone,
    `MR zone_id:"abc" → 400 INVALID_PARAM (${badZone.status} ${badZone.data.code})`);

  const mrBeforeBadBoq = await mrCount();
  const badBoq = await call(admin, 'POST', `/api/projects/${pid}/procurement/material-requests`, {
    code: `${tag}-BAD-BOQ`, lines: [line({ boq_item_id: 'abc' })],
  });
  ok(badBoq.status === 400 && badBoq.data.code === 'INVALID_PARAM' && (await mrCount()) === mrBeforeBadBoq,
    `MR line boq_item_id:"abc" → 400 INVALID_PARAM (${badBoq.status} ${badBoq.data.code})`);

  const txnBeforeCost = await txnCount();
  const badCost = await call(procurement, 'POST', `/api/projects/${pid}/procurement/inventory-transactions`, {
    warehouse_id: whId, material_code: `${tag}-UC`, txn_type: 'ADJUSTMENT', qty_delta: 1, note: 'x', unit_cost: 'abc',
  });
  ok(badCost.status === 400 && badCost.data.code === 'UNIT_COST_INVALID' && (await txnCount()) === txnBeforeCost,
    `unit_cost:"abc" → 400 UNIT_COST_INVALID (${badCost.status} ${badCost.data.code})`);

  const txnBeforeNegCost = await txnCount();
  const negativeCost = await call(procurement, 'POST', `/api/projects/${pid}/procurement/inventory-transactions`, {
    warehouse_id: whId, material_code: `${tag}-UC`, txn_type: 'ADJUSTMENT', qty_delta: 1, note: 'x', unit_cost: -1,
  });
  ok(negativeCost.status === 400 && negativeCost.data.code === 'UNIT_COST_INVALID' && (await txnCount()) === txnBeforeNegCost,
    `unit_cost:-1 → 400 UNIT_COST_INVALID (${negativeCost.status} ${negativeCost.data.code})`);

  const poBeforeCurrency = await poCount();
  const badCurrency = await call(admin, 'POST', `/api/projects/${pid}/procurement/purchase-orders`, {
    code: `${tag}-BAD-CUR`, vendor_id: vendor.id, currency: 'ABCD', lines: [line()],
  });
  ok(badCurrency.status === 400 && badCurrency.data.code === 'CURRENCY_INVALID' && (await poCount()) === poBeforeCurrency,
    `currency:"ABCD" → 400 CURRENCY_INVALID (${badCurrency.status} ${badCurrency.data.code})`);

  const poBeforeQty = await poCount();
  const hugeQty = await call(admin, 'POST', `/api/projects/${pid}/procurement/purchase-orders`, {
    code: `${tag}-BAD-QTY`, vendor_id: vendor.id, lines: [line({ qty: 1e20 })],
  });
  ok(hugeQty.status === 400 && hugeQty.data.code === 'QTY_OUT_OF_RANGE' && (await poCount()) === poBeforeQty,
    `qty:1e20 → 400 QTY_OUT_OF_RANGE (${hugeQty.status} ${hugeQty.data.code})`);

  const poBeforeDate = await poCount();
  const pastExpected = await call(admin, 'POST', `/api/projects/${pid}/procurement/purchase-orders`, {
    code: `${tag}-BAD-DATE`, vendor_id: vendor.id, expected_date: '2000-01-01', lines: [line()],
  });
  ok(pastExpected.status === 400 && pastExpected.data.code === 'EXPECTED_DATE_INVALID' && (await poCount()) === poBeforeDate,
    `expected_date quá khứ khi thiếu order_date → 400 EXPECTED_DATE_INVALID (${pastExpected.status} ${pastExpected.data.code})`);

  // ── Work-item links: submittal v2 là nguồn, legacy bị ẩn ────────────────
  const workItem = await call(admin, 'POST', `/api/projects/${pid}/work-items`, { code: `${tag}-WI`, name_vi: 'Hạng mục biên' });
  const wiId = workItem.data.id;
  const v2Submittal = (await q(
    `INSERT INTO submittals (tenant_id, project_id, work_item_id, type, code, title_vi, status, created_by)
     VALUES ($1,$2,$3,'MATERIAL',$4,'MSB v2','SUBMITTED',$5) RETURNING id`,
    [tenantId, pid, wiId, `${tag}-SUB-V2`, adminId],
  ))[0];
  const legacySubmittal = (await q(
    `INSERT INTO material_submittals (project_id, submittal_code, status, work_item_id)
     VALUES ($1,$2,'SUBMITTED',$3) RETURNING id`,
    [pid, `${tag}-MSB-LEGACY`, wiId],
  ))[0];
  const links = await call(admin, 'GET', `/api/work-items/${wiId}/links`);
  const v2Rows = links.data?.submittals || [];
  ok(links.status === 200 && v2Rows.some((row) => Number(row.id) === Number(v2Submittal.id)),
    `links trả submittal v2 #${v2Submittal.id} (${links.status}, v2 rows=${v2Rows.length})`);
  const materialSource = links.data?.sources?.material_submittals || {};
  ok(materialSource.source === 'v2' && Number(materialSource.hidden_legacy) >= 1
    && (links.data?.material_submittals || []).length === 0,
  `links: nguồn material_submittals=v2, legacy #${legacySubmittal.id} bị ẩn (hidden_legacy=${materialSource.hidden_legacy}, legacy rows=${links.data?.material_submittals?.length})`);

  // ── Đóng PO ─────────────────────────────────────────────────────────────
  let seq = 0;
  const nextCode = (prefix) => `${tag}-${prefix}-${++seq}`;
  const makeMr = async () => {
    const mr = await call(admin, 'POST', `/api/projects/${pid}/procurement/material-requests`, {
      code: nextCode('MR'), lines: [line({ material_code: `${tag}-MR-MAT`, qty: 10 })],
    });
    if (mr.status !== 201) throw new Error(`tạo MR: ${mr.status} ${JSON.stringify(mr.data)}`);
    await call(admin, 'POST', `/api/material-requests/${mr.data.id}/submit`);
    const approved = await call(admin, 'POST', `/api/material-requests/${mr.data.id}/approve`);
    if (approved.status !== 200 || approved.data.status !== 'APPROVED') {
      throw new Error(`duyệt MR: ${approved.status} ${JSON.stringify(approved.data)}`);
    }
    return mr.data;
  };
  const makeIssuedPo = async (mrId = null) => {
    const po = await call(admin, 'POST', `/api/projects/${pid}/procurement/purchase-orders`, {
      code: nextCode('PO'), vendor_id: vendor.id,
      ...(mrId ? { material_request_id: mrId } : {}),
      order_date: '2026-01-05',
      lines: [line({ material_code: `${tag}-PO-MAT`, qty: 10, unit_price: 100 })],
    });
    if (po.status !== 201) throw new Error(`tạo PO: ${po.status} ${JSON.stringify(po.data)}`);
    const issued = await call(admin, 'POST', `/api/purchase-orders/${po.data.id}/issue`);
    if (issued.status !== 200) throw new Error(`phát hành PO: ${issued.status} ${JSON.stringify(issued.data)}`);
    return po.data;
  };

  const closeMr = await makeMr();
  const closePo = await makeIssuedPo(closeMr.id);
  const grn = await call(admin, 'POST', `/api/purchase-orders/${closePo.id}/goods-receipts`, {
    code: nextCode('GRN'), warehouse_id: whId,
    lines: [{ purchase_order_line_id: closePo.lines[0].id, qty_received: 4 }],
  });
  const posted = await call(admin, 'POST', `/api/goods-receipts/${grn.data.id}/post`);
  const partialPo = await call(admin, 'GET', `/api/purchase-orders/${closePo.id}`);
  if (posted.status !== 200 || partialPo.data.status !== 'PARTIALLY_RECEIVED') {
    throw new Error(`dựng PO nhận một phần: post=${posted.status}, status=${partialPo.data.status}`);
  }
  const snapshot = async () => {
    const lines = (await q(
      `SELECT COALESCE(SUM(qty * unit_price), 0) AS value, COALESCE(SUM(qty), 0) AS qty, count(*)::int AS n
         FROM purchase_order_lines WHERE purchase_order_id = $1`, [closePo.id],
    ))[0];
    const mrStatus = (await q('SELECT status FROM material_requests WHERE id = $1', [closeMr.id]))[0].status;
    const received = (await q(
      `SELECT COALESCE(SUM(gl.qty_received), 0) AS n
         FROM goods_receipt_lines gl JOIN goods_receipts g ON g.id = gl.goods_receipt_id
        WHERE g.purchase_order_id = $1 AND g.status = 'POSTED'`, [closePo.id],
    ))[0].n;
    return { lines, mrStatus, received };
  };
  const beforeClose = await snapshot();
  const closed = await call(procurement, 'POST', `/api/purchase-orders/${closePo.id}/close`);
  const afterClose = await snapshot();
  ok(closed.status === 200 && closed.data.status === 'CLOSED',
    `đóng PO PARTIALLY_RECEIVED → CLOSED (${closed.status} ${closed.data.status})`);
  ok(Number(afterClose.lines.value) === Number(beforeClose.lines.value)
    && Number(afterClose.lines.qty) === Number(beforeClose.lines.qty)
    && afterClose.lines.n === beforeClose.lines.n
    && afterClose.mrStatus === beforeClose.mrStatus
    && Number(afterClose.received) === Number(beforeClose.received),
  `đóng PO không lệch giá trị/khối lượng/MR (value ${beforeClose.lines.value}→${afterClose.lines.value}, MR ${beforeClose.mrStatus}→${afterClose.mrStatus})`);

  const openPo = await makeIssuedPo();
  const denied = await call(accounting, 'POST', `/api/purchase-orders/${openPo.id}/close`);
  ok(denied.status === 403, `accounting không có quyền đóng PO → 403 (${denied.status})`);
  const wrongState = await call(procurement, 'POST', `/api/purchase-orders/${openPo.id}/close`);
  ok(wrongState.status === 422 && wrongState.data.code === 'INVALID_TRANSITION',
    `đóng PO ISSUED → 422 INVALID_TRANSITION (${wrongState.status} ${wrongState.data.code})`);
  const openStatus = (await q('SELECT status FROM purchase_orders WHERE id = $1', [openPo.id]))[0].status;
  ok(openStatus === 'ISSUED', `PO vẫn ISSUED sau hai lần bị từ chối (${openStatus})`);
} finally {
  await db.end();
}
summary();
