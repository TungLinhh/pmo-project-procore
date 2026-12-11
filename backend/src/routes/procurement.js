// Mua hàng & kho: MR → PO → GRN → tồn kho.
//
// Thay mô hình dẹt `materials.request_date_1..4` / `delivery_date_1..4`: mỗi đợt
// yêu cầu/giao nhận là một dòng, không giới hạn 4. Tồn kho là tổng giao dịch
// (`inventory_transactions`), không phải cột phần trăm nhập tay.
//
// Nguyên tắc:
//   - Site tạo MR và trình; người có `material.approve` duyệt (không tự duyệt).
//   - Procurement tạo PO từ MR đã duyệt; phát hành PO là cam kết chi → approve.
//   - Kho tạo GRN, POST mới sinh giao dịch nhập kho; VOID sinh bút toán đảo.
//   - Mọi ghi qua `withAudit`; chuyển trạng thái qua `checkTransition`.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireResourceProject, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { checkTransition } from '../lib/transitions.js';
import { errorBody } from '../lib/error-body.js';
import { intParam, intQuery } from '../lib/params.js';
import { summarizeLeadTime } from '../lib/lead-time.js';
import { parseDateOnly, BUSINESS_TODAY_SQL, businessToday } from '../lib/dates.js';
import { toMicros, quantize4 } from '../lib/num.js';
import { canAccess } from '../lib/permissions.js';
import {
  startApproval, recordDecision, approvalSummary, cancelApproval, openApproval,
  clientQ, dbQ,
} from '../lib/approvals.js';

const bad = (res, message, code = 'INVALID_PROCUREMENT_DATA') => res.status(422).json({ error: message, code });
const asNumber = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
const isIsoDate = (value) => parseDateOnly(value) != null;
const dateKey = (value) => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  : value;
const isAdminOrCeo = (user) => user?.role === 'admin' || Number(user?.is_ceo) === 1;
const escapeLike = (term) => `%${String(term).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// Trần PO theo số lượng MR đã duyệt (audit M2): tổng qty của các PO còn sống
// theo từng material_request_line_id không vượt qty của dòng MR. Chạy trong
// transaction đã khoá MR (create) hoặc khoá PO (patch, trừ chính PO đó).
async function assertPoQtyWithinMr(client, { tenantId, mrId, lines, excludePoId = null }) {
  if (!mrId) return;
  const byLine = new Map();
  for (const line of lines || []) {
    if (!line.material_request_line_id) continue;
    const id = Number(line.material_request_line_id);
    byLine.set(id, (byLine.get(id) || 0) + toMicros(line.qty));
  }
  // Dòng không link (thêm tay trên UI) không được lách trần: cộng theo
  // material_code vào hạn mức của các dòng MR cùng mã (vòng 5 N5).
  const unlinkedByCode = new Map();
  for (const line of lines || []) {
    if (line?.material_request_line_id) continue;
    const code = String(line?.material_code || '').trim();
    if (!code) continue;
    unlinkedByCode.set(code, (unlinkedByCode.get(code) || 0) + toMicros(line.qty));
  }
  if (unlinkedByCode.size) {
    const mrByCode = (await client.query(
      'SELECT material_code, COALESCE(SUM(qty), 0) AS s FROM material_request_lines WHERE material_request_id = $1 GROUP BY material_code',
      [mrId],
    )).rows;
    const mrQtyByCode = new Map(mrByCode.map((r) => [String(r.material_code || '').trim(), toMicros(r.s)]));
    const existingByCode = (await client.query(
      `SELECT pol.material_code AS code, COALESCE(SUM(pol.qty), 0) AS s
         FROM purchase_order_lines pol
         JOIN purchase_orders po ON po.id = pol.purchase_order_id
        WHERE po.material_request_id = $1 AND po.tenant_id = $2 AND po.status <> 'CANCELLED'
          AND ($3::int IS NULL OR po.id <> $3)
        GROUP BY pol.material_code`,
      [mrId, tenantId, excludePoId],
    )).rows;
    const existingQtyByCode = new Map(existingByCode.map((r) => [String(r.code || '').trim(), toMicros(r.s)]));
    for (const [code, addMicros] of unlinkedByCode) {
      const cap = mrQtyByCode.get(code);
      if (cap == null) continue; // mã không có trong MR: dòng tự do thuần, không trần nào để vượt
      if ((existingQtyByCode.get(code) || 0) + addMicros > cap) {
        throw Object.assign(
          new Error(`Số lượng PO vượt số lượng MR đã duyệt cho vật tư ${code} (kể cả dòng không gắn MR)`),
          { status: 422, code: 'PO_QTY_EXCEEDS_MR' },
        );
      }
    }
  }
  for (const [lineId, addMicros] of byLine) {
    const mrLine = (await client.query(
      'SELECT qty FROM material_request_lines WHERE id = $1 AND material_request_id = $2',
      [lineId, mrId],
    )).rows[0];
    if (!mrLine) {
      throw Object.assign(new Error('material_request_line_id does not belong to the selected MR'), { status: 422 });
    }
    const existing = (await client.query(
      `SELECT COALESCE(SUM(pol.qty), 0) AS s FROM purchase_order_lines pol
        JOIN purchase_orders po ON po.id = pol.purchase_order_id
       WHERE pol.material_request_line_id = $1 AND po.tenant_id = $2 AND po.status <> 'CANCELLED'
         AND ($3::int IS NULL OR po.id <> $3)`,
      [lineId, tenantId, excludePoId],
    )).rows[0];
    if (toMicros(existing?.s || 0) + addMicros > toMicros(mrLine.qty)) {
      throw Object.assign(
        new Error(`Số lượng PO vượt số lượng MR đã duyệt cho dòng vật tư ${lineId}`),
        { status: 422, code: 'PO_QTY_EXCEEDS_MR' },
      );
    }
  }
}

// NUMERIC(18,4): 14 chữ số phần nguyên + 4 phần thập phân. Vượt ngưỡng này
// Postgres trả 22003 `numeric field overflow` → 500; chặn ở biên thành 400.
const MAX_NUMERIC_18_4 = 1e14;
// Id tuỳ chọn trong body: vắng/rỗng = null; có giá trị thì phải là số nguyên.
const optionalId = (value, name) => (value === undefined || value === null || value === ''
  ? null
  : intParam(value, { name }));
// `Boolean("false")` là true. Chỉ bốn cách viết rõ nghĩa mới đổi cờ boolean.
const booleanInput = (value) => {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
};
const invalid = (res, message, code = 'INVALID_PROCUREMENT_DATA') => res.status(400).json({ error: message, code });

// readPage({defaultLimit:null}) = không giới hạn khi không truyền tham số (giữ
// đúng hành vi cũ của các route danh sách vốn không có LIMIT); có tham số thì
// phân trang thật.
const pageSql = (limit, offset) => (limit === null
  ? (offset > 0 ? { text: 'OFFSET ?', args: [offset] } : { text: '', args: [] })
  : { text: 'LIMIT ? OFFSET ?', args: [limit, offset] });

// `requireResourceProject` bỏ qua id không đổi được sang số (`if (!rid) next()`),
// rồi route gọi `Number(req.params.id)` = NaN và Postgres ném 22P02 → 500.
// Chặn ở biên trước mọi truy vấn: id path phải là số nguyên dương.
const requireNumericId = (req, res, next) => {
  try {
    intParam(req.params.id, { name: 'id' });
    next();
  } catch (e) {
    res.status(e.status || 400).json(errorBody(e));
  }
};

async function projectOr404(req, res) {
  const projectId = Number(req.params.id);
  if (!(await checkProjectAccess(req.user, projectId))) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  const project = await getDb().prepare('SELECT id, tenant_id FROM projects WHERE id = ?').getAsync(projectId);
  if (!project || project.tenant_id !== req.user.tenant_id) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  return project;
}

function validateLines(value, kind) {
  if (!Array.isArray(value) || value.length === 0) {
    const error = new Error('lines must be a non-empty array');
    error.status = 422;
    error.code = 'LINES_REQUIRED';
    throw error;
  }
  return value.map((line) => {
    const materialCode = String(line?.material_code || '').trim();
    const name = String(line?.name_vi || '').trim();
    const rawQty = Number(line?.qty);
    const qty = quantize4(rawQty);
    if (!materialCode) {
      const error = new Error(`${kind}: material_code required`);
      error.status = 422;
      error.code = 'MATERIAL_CODE_REQUIRED';
      throw error;
    }
    if (!name) {
      const error = new Error(`${kind}: name_vi required`);
      error.status = 422;
      error.code = 'MATERIAL_NAME_REQUIRED';
      throw error;
    }
    if (!Number.isFinite(rawQty) || qty <= 0) {
      const error = new Error(`${kind}: qty must be > 0 after NUMERIC(18,4) rounding (got ${line?.qty})`);
      error.status = 422;
      error.code = 'QTY_INVALID';
      throw error;
    }
    if (qty >= MAX_NUMERIC_18_4) {
      const error = new Error(`${kind}: qty vượt NUMERIC(18,4) (got ${line?.qty})`);
      error.status = 400;
      error.code = 'QTY_OUT_OF_RANGE';
      throw error;
    }
    return {
      material_code: materialCode,
      name_vi: name,
      unit: line.unit ? String(line.unit).trim() : null,
      qty,
      note: line.note || null,
      boq_item_id: optionalId(line.boq_item_id, 'boq_item_id'),
      material_request_line_id: optionalId(line.material_request_line_id, 'material_request_line_id'),
      unit_price: asNumber(line.unit_price),
    };
  });
}

async function loadHeader(req, res, table, label) {
  const row = await getDb().prepare(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`)
    .getAsync(intParam(req.params.id, { name: 'id' }), req.user.tenant_id);
  if (!row) {
    res.status(404).json({ error: `${label} not found` });
    return null;
  }
  return row;
}

async function detail(table, id, tenantId, childTable, foreignKey) {
  const db = getDb();
  const header = await db.prepare(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`).getAsync(id, tenantId);
  if (!header) return null;
  header.lines = await db.prepare(`SELECT * FROM ${childTable} WHERE ${foreignKey} = ? ORDER BY id`)
    .allAsync(id);
  return header;
}

async function transitionRow(req, res, { table, resource, resourceType, current, to, extraSet = '', extraParams = [], note, before, after, afterUpdate = null }) {
  const check = checkTransition(resource, current.status, to);
  if (!check.ok) {
    res.status(422).json({ error: check.error, code: 'INVALID_TRANSITION' });
    return null;
  }
  const params = [to, ...extraParams, current.id, req.user.tenant_id, current.status];
  const idIndex = 2 + extraParams.length;
  const setParts = ['status = $1', ...(extraSet ? extraSet.split(',').map((part) => part.trim()) : [])];
  const row = await withAudit(req, {
    action: to === 'APPROVED' || to === 'ISSUED' || to === 'POSTED' ? 'APPROVE' : to,
    resourceType,
    resourceId: current.id,
    context: { project_id: current.project_id },
    before,
    after: { status: to },
    note,
  }, async (client) => {
    const updated = await client.query(
      `UPDATE ${table} SET ${setParts.join(', ')}
        WHERE id = $${idIndex} AND tenant_id = $${idIndex + 1} AND status = $${idIndex + 2}
        RETURNING *`,
      params,
    );
    if (!updated.rows[0]) throw Object.assign(new Error('Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RECORD' });
    // Hook chạy trong cùng transaction: mở/đóng lần duyệt mà không để lại
    // bản ghi đã đổi trạng thái nhưng thiếu instance.
    if (afterUpdate) await afterUpdate(client, updated.rows[0]);
    return updated.rows[0];
  });
  return row;
}

// ── Kho ──────────────────────────────────────────────────────────────────────
export const projectProcurementRouter = Router({ mergeParams: true });
projectProcurementRouter.use(requireAuth);
projectProcurementRouter.use(permissionMiddleware);

projectProcurementRouter.get('/warehouses', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query, { defaultLimit: null });
    const where = 'tenant_id = ? AND (project_id = ? OR project_id IS NULL)';
    const params = [req.user.tenant_id, project.id];
    const total = await db.prepare(`SELECT count(*)::int AS n FROM warehouses WHERE ${where}`)
      .getAsync(...params);
    const page = pageSql(limit, offset);
    const rows = await db.prepare(
      `SELECT * FROM warehouses
        WHERE ${where}
        ORDER BY project_id NULLS FIRST, code
        ${page.text}`,
    ).allAsync(...params, ...page.args);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectProcurementRouter.post('/warehouses', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    const code = String(b.code || '').trim();
    const name = String(b.name_vi || '').trim();
    const type = b.type || 'SITE';
    if (!code) return bad(res, 'code required', 'CODE_REQUIRED');
    if (!name) return bad(res, 'name_vi required', 'NAME_REQUIRED');
    if (!['CENTRAL', 'SITE', 'SUB'].includes(type)) return bad(res, 'invalid warehouse type');
    try {
      const row = await withAudit(req, {
        action: 'CREATE', resourceType: 'warehouse',
        context: { project_id: project.id, code },
        after: { project_id: project.id, code, name_vi: name, type },
        note: `Tạo kho ${code}`,
      }, async (client) => {
        const ins = await client.query(
          `INSERT INTO warehouses (tenant_id, project_id, code, name_vi, type, created_by)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [req.user.tenant_id, project.id, code, name, type, req.user.id],
        );
        return ins.rows[0];
      });
      res.status(201).json(row);
    } catch (e) {
      if (String(e.code) === '23505') {
        return res.status(409).json({ error: `Mã kho đã tồn tại: ${code}`, code: 'DUPLICATE_WAREHOUSE_CODE' });
      }
      throw e;
    }
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── Yêu cầu vật tư (MR) ─────────────────────────────────────────────────────
projectProcurementRouter.get('/material-requests', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['m.tenant_id = ?', 'm.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.status) { where.push('m.status = ?'); params.push(String(req.query.status)); }
    if (req.query.priority) { where.push('m.priority = ?'); params.push(String(req.query.priority)); }
    if (req.query.search) {
      const term = escapeLike(req.query.search);
      where.push('(m.code ILIKE ? OR EXISTS (SELECT 1 FROM material_request_lines l WHERE l.material_request_id = m.id AND (l.material_code ILIKE ? OR l.name_vi ILIKE ?)))');
      params.push(term, term, term);
    }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM material_requests m WHERE ${where.join(' AND ')}`)
      .getAsync(...params);
    const rows = await db.prepare(
      `SELECT m.*, z.code AS zone_code,
              (SELECT count(*)::int FROM material_request_lines l WHERE l.material_request_id = m.id) AS line_count
         FROM material_requests m
         LEFT JOIN zones z ON z.id = m.zone_id
        WHERE ${where.join(' AND ')}
        ORDER BY m.need_date NULLS LAST, m.id DESC
        LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectProcurementRouter.post('/material-requests', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    const code = String(b.code || '').trim();
    if (!code) return bad(res, 'code required', 'CODE_REQUIRED');
    if (b.need_date && !isIsoDate(b.need_date)) return bad(res, 'need_date must be YYYY-MM-DD');
    const priority = b.priority || 'NORMAL';
    if (!['LOW', 'NORMAL', 'URGENT'].includes(priority)) return bad(res, 'invalid priority');
    const lines = validateLines(b.lines, 'MR');
    const zoneId = optionalId(b.zone_id, 'zone_id');
    if (zoneId) {
      const zone = await getDb().prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(zoneId, project.id);
      if (!zone) return res.status(404).json({ error: 'Zone not found' });
    }
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'material_request',
      context: { project_id: project.id, code },
      after: { project_id: project.id, code, need_date: b.need_date || null, priority, line_count: lines.length },
      note: `Tạo yêu cầu vật tư ${code}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO material_requests (tenant_id, project_id, zone_id, code, requested_by, need_date, priority, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [req.user.tenant_id, project.id, zoneId, code, req.user.id, b.need_date || null, priority, b.note || null, req.user.id],
      );
      const header = ins.rows[0];
      for (const line of lines) {
        if (line.boq_item_id) {
          const boq = await client.query('SELECT id FROM boq_items WHERE id = $1 AND project_id = $2', [line.boq_item_id, project.id]);
          if (!boq.rows[0]) {
            const error = new Error('BOQ item not found in this project');
            error.status = 404;
            throw error;
          }
        }
        await client.query(
          `INSERT INTO material_request_lines (tenant_id, material_request_id, boq_item_id, material_code, name_vi, unit, qty, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [req.user.tenant_id, header.id, line.boq_item_id, line.material_code, line.name_vi, line.unit, line.qty, line.note],
        );
      }
      return header;
    });
    res.status(201).json(await detail('material_requests', row.id, req.user.tenant_id, 'material_request_lines', 'material_request_id'));
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: `Mã MR đã tồn tại: ${req.body?.code}`, code: 'DUPLICATE_MR_CODE' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Đơn đặt hàng (PO) ───────────────────────────────────────────────────────
projectProcurementRouter.get('/purchase-orders', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['p.tenant_id = ?', 'p.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.status) { where.push('p.status = ?'); params.push(String(req.query.status)); }
    if (req.query.vendor_id) { where.push('p.vendor_id = ?'); params.push(intQuery(req.query.vendor_id, { name: 'vendor_id' })); }
    if (req.query.search) {
      const term = escapeLike(req.query.search);
      where.push('(p.code ILIKE ? OR v.name ILIKE ?)');
      params.push(term, term);
    }
    const total = await db.prepare(
      `SELECT count(*)::int AS n FROM purchase_orders p JOIN vendors v ON v.id = p.vendor_id WHERE ${where.join(' AND ')}`,
    ).getAsync(...params);
    const rows = await db.prepare(
      `SELECT p.*, v.name AS vendor_name,
              (SELECT count(*)::int FROM purchase_order_lines l WHERE l.purchase_order_id = p.id) AS line_count,
              (SELECT COALESCE(SUM(l.qty * l.unit_price), 0) FROM purchase_order_lines l WHERE l.purchase_order_id = p.id) AS total_value,
              (SELECT COALESCE(SUM(gl.qty_received), 0)
                 FROM goods_receipt_lines gl JOIN goods_receipts g ON g.id = gl.goods_receipt_id
                WHERE g.purchase_order_id = p.id AND g.status = 'POSTED') AS received_qty
         FROM purchase_orders p
         JOIN vendors v ON v.id = p.vendor_id
        WHERE ${where.join(' AND ')}
        ORDER BY p.order_date DESC, p.id DESC
        LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectProcurementRouter.post('/purchase-orders', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    const code = String(b.code || '').trim();
    if (!code) return bad(res, 'code required', 'CODE_REQUIRED');
    if (!b.vendor_id) return bad(res, 'vendor_id required', 'VENDOR_REQUIRED');
    const vendorId = intParam(b.vendor_id, { name: 'vendor_id' });
    const vendor = await getDb().prepare("SELECT id FROM vendors WHERE id = ? AND tenant_id = ? AND status = 'ACTIVE'")
      .getAsync(vendorId, req.user.tenant_id);
    if (!vendor) return res.status(404).json({ error: 'Vendor not found' });
    const orderDate = b.order_date || null;
    const expectedDate = b.expected_date || null;
    if (orderDate && !isIsoDate(orderDate)) return bad(res, 'order_date must be YYYY-MM-DD');
    if (expectedDate && !isIsoDate(expectedDate)) return bad(res, 'expected_date must be YYYY-MM-DD');
    if (orderDate && expectedDate && expectedDate < orderDate) return bad(res, 'expected_date must be on/after order_date');
    // Thiếu order_date thì DB dùng hôm nay nghiệp vụ; expected_date quá khứ sẽ
    // vi phạm CHECK (expected_date >= order_date) → 23514 → 500.
    if (expectedDate && !orderDate && expectedDate < businessToday()) {
      return invalid(res, 'expected_date must not be in the past when order_date is omitted', 'EXPECTED_DATE_INVALID');
    }
    const currency = b.currency == null || b.currency === '' ? 'VND' : String(b.currency).trim();
    if (currency.length === 0 || currency.length > 3) {
      return invalid(res, 'currency must be 1..3 characters', 'CURRENCY_INVALID');
    }
    let mr = null;
    if (b.material_request_id) {
      const mrId = intParam(b.material_request_id, { name: 'material_request_id' });
      mr = await getDb().prepare('SELECT * FROM material_requests WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(mrId, project.id, req.user.tenant_id);
      if (!mr) return res.status(404).json({ error: 'Material request not found' });
      if (mr.status !== 'APPROVED') return bad(res, `MR phải ở trạng thái APPROVED (hiện tại ${mr.status})`, 'MR_NOT_APPROVED');
    }
    const lines = validateLines(b.lines, 'PO');
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'purchase_order',
      context: { project_id: project.id, code, vendor_id: vendor.id },
      after: { project_id: project.id, code, vendor_id: vendor.id, material_request_id: mr?.id || null, line_count: lines.length },
      note: `Tạo đơn đặt hàng ${code}`,
    }, async (client) => {
      if (mr) {
        const locked = (await client.query(
          'SELECT status FROM material_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
          [mr.id, req.user.tenant_id],
        )).rows[0];
        if (!locked || locked.status !== 'APPROVED') {
          throw Object.assign(new Error('MR không còn ở trạng thái APPROVED'), { status: 409, code: 'MR_NOT_APPROVED' });
        }
        await assertPoQtyWithinMr(client, { tenantId: req.user.tenant_id, mrId: mr.id, lines });
      }
      const ins = await client.query(
        `INSERT INTO purchase_orders
           (tenant_id, project_id, vendor_id, material_request_id, code, order_date, expected_date, currency, note, created_by)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6, ${BUSINESS_TODAY_SQL}),$7,$8,$9,$10) RETURNING *`,
        [req.user.tenant_id, project.id, vendor.id, mr?.id || null, code, orderDate,
          expectedDate, currency, b.note || null, req.user.id],
      );
      const header = ins.rows[0];
      for (const line of lines) {
        if (line.material_request_line_id) {
          const mrLine = await client.query(
            'SELECT id FROM material_request_lines WHERE id = $1 AND material_request_id = $2',
            [line.material_request_line_id, mr?.id || -1],
          );
          if (!mrLine.rows[0]) {
            const error = new Error('material_request_line_id does not belong to the selected MR');
            error.status = 422;
            throw error;
          }
        }
        if (line.unit_price === null || !Number.isFinite(line.unit_price) || line.unit_price < 0 || line.unit_price >= 1e16) {
          const error = new Error('PO line unit_price must be >= 0 and fit NUMERIC(18,2)');
          error.status = 422;
          error.code = 'UNIT_PRICE_INVALID';
          throw error;
        }
        await client.query(
          `INSERT INTO purchase_order_lines
             (tenant_id, purchase_order_id, material_request_line_id, material_code, name_vi, unit, qty, unit_price, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [req.user.tenant_id, header.id, line.material_request_line_id, line.material_code, line.name_vi,
            line.unit, line.qty, line.unit_price, line.note],
        );
      }
      if (mr) {
        const check = checkTransition('material_request', mr.status, 'ORDERED');
        if (!check.ok) {
          const error = new Error(check.error);
          error.status = 422;
          throw error;
        }
        await client.query("UPDATE material_requests SET status = 'ORDERED' WHERE id = $1 AND status = 'APPROVED'", [mr.id]);
      }
      return header;
    });
    res.status(201).json(await detail('purchase_orders', row.id, req.user.tenant_id, 'purchase_order_lines', 'purchase_order_id'));
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: `Mã PO đã tồn tại: ${req.body?.code}`, code: 'DUPLICATE_PO_CODE' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Biên nhận hàng (GRN) ────────────────────────────────────────────────────
projectProcurementRouter.get('/goods-receipts', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['g.tenant_id = ?', 'g.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.status) { where.push('g.status = ?'); params.push(String(req.query.status)); }
    if (req.query.purchase_order_id) { where.push('g.purchase_order_id = ?'); params.push(intQuery(req.query.purchase_order_id, { name: 'purchase_order_id' })); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM goods_receipts g WHERE ${where.join(' AND ')}`)
      .getAsync(...params);
    const rows = await db.prepare(
      `SELECT g.*, p.code AS po_code, w.code AS warehouse_code, w.name_vi AS warehouse_name
         FROM goods_receipts g
         JOIN purchase_orders p ON p.id = g.purchase_order_id
         JOIN warehouses w ON w.id = g.warehouse_id
        WHERE ${where.join(' AND ')}
        ORDER BY g.received_date DESC, g.id DESC
        LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectProcurementRouter.post('/inventory-transactions', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    if (b.warehouse_id === undefined || b.warehouse_id === null || b.warehouse_id === '') {
      return bad(res, 'warehouse_id required', 'WAREHOUSE_REQUIRED');
    }
    const warehouseId = intParam(b.warehouse_id, { name: 'warehouse_id' });
    const materialCode = String(b.material_code || '').trim();
    const type = String(b.txn_type || '').toUpperCase();
    if (!materialCode) return bad(res, 'material_code required', 'MATERIAL_CODE_REQUIRED');
    if (!['ISSUE', 'ADJUSTMENT'].includes(type)) return bad(res, 'txn_type must be ISSUE or ADJUSTMENT');
    if (b.txn_date && !isIsoDate(b.txn_date)) return bad(res, 'txn_date must be YYYY-MM-DD');
    const unitCost = b.unit_cost === undefined || b.unit_cost === null || b.unit_cost === '' ? null : Number(b.unit_cost);
    if (unitCost !== null && (!Number.isFinite(unitCost) || unitCost < 0 || unitCost >= 1e16)) {
      return invalid(res, 'unit_cost must be a number >= 0 and fit NUMERIC(18,2)', 'UNIT_COST_INVALID');
    }
    const warehouse = await getDb().prepare('SELECT * FROM warehouses WHERE id = ? AND tenant_id = ?')
      .getAsync(warehouseId, req.user.tenant_id);
    if (!warehouse || (warehouse.project_id != null && Number(warehouse.project_id) !== Number(project.id))) {
      return res.status(404).json({ error: 'Warehouse not found' });
    }
    // Kho ngừng dùng thì không xuất/điều chỉnh (chiều nhận đã chặn ở GRN).
    if (!warehouse.active) {
      return bad(res, `Kho ${warehouse.code} đã ngừng dùng, không xuất/điều chỉnh`, 'WAREHOUSE_INACTIVE');
    }
    const rawQty = asNumber(b.qty);
    const rawDelta = type === 'ISSUE' ? -Math.abs(rawQty ?? NaN) : asNumber(b.qty_delta);
    // Cột là NUMERIC(18,4): 0.00004 thành 0.0000 và rơi CHECK `qty_delta <> 0`.
    const delta = quantize4(rawDelta);
    if (!Number.isFinite(rawDelta) || delta === 0) return bad(res, 'qty/qty_delta must be non-zero after NUMERIC(18,4) rounding', 'QTY_INVALID');
    if (Math.abs(delta) >= MAX_NUMERIC_18_4) return invalid(res, 'qty/qty_delta vượt NUMERIC(18,4)', 'QTY_OUT_OF_RANGE');
    if (type === 'ISSUE' && !Number.isFinite(rawQty)) return bad(res, 'qty required for ISSUE');
    if (type === 'ADJUSTMENT' && !String(b.note || '').trim()) return bad(res, 'note required for ADJUSTMENT', 'NOTE_REQUIRED');
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'inventory_transaction',
      context: { project_id: project.id, warehouse_id: warehouseId, material_code: materialCode },
      after: { txn_type: type, qty_delta: delta, material_code: materialCode },
      note: `Giao dịch kho ${type} ${materialCode}`,
    }, async (client) => {
      // Khoá dòng kho để hai lần xuất song song không cùng đọc một số tồn.
      const lockedWarehouse = await client.query(
        'SELECT id, code, active FROM warehouses WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [warehouseId, req.user.tenant_id],
      );
      if (!lockedWarehouse.rows[0]) {
        const error = new Error('Warehouse not found');
        error.status = 404;
        throw error;
      }
      // Tắt kho giữa lúc kiểm và lúc ghi vẫn phải bị chặn: đọc lại dưới khoá.
      if (!lockedWarehouse.rows[0].active) {
        const error = new Error(`Kho ${lockedWarehouse.rows[0].code} đã ngừng dùng, không xuất/điều chỉnh`);
        error.status = 422;
        error.code = 'WAREHOUSE_INACTIVE';
        throw error;
      }
      // Mọi giao dịch làm giảm tồn đều phải kiểm tồn: ISSUE và cả ADJUSTMENT
      // âm, nếu không một lần điều chỉnh âm đưa kho xuống dưới 0 mà không ai chặn.
      if (delta < 0) {
        const balance = await client.query(
          `SELECT COALESCE(SUM(qty_delta), 0) AS qty FROM inventory_transactions
            WHERE tenant_id = $1 AND project_id = $2 AND warehouse_id = $3 AND material_code = $4`,
          [req.user.tenant_id, project.id, warehouseId, materialCode],
        );
        const onHand = Number(balance.rows[0].qty);
        if (toMicros(onHand) + toMicros(delta) < 0) {
          const action = type === 'ISSUE' ? 'xuất' : 'điều chỉnh';
          const error = new Error(`Tồn kho không đủ để ${action} ${materialCode}: còn ${onHand}`);
          error.status = 422;
          error.code = 'INSUFFICIENT_STOCK';
          throw error;
        }
      }
      const ins = await client.query(
        `INSERT INTO inventory_transactions
           (tenant_id, project_id, warehouse_id, material_code, name_vi, unit, txn_type, qty_delta, unit_cost, ref_type, txn_date, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'MANUAL',COALESCE($10, ${BUSINESS_TODAY_SQL}),$11,$12) RETURNING *`,
        [req.user.tenant_id, project.id, warehouseId, materialCode, b.name_vi || null, b.unit || null,
          type, delta, unitCost, b.txn_date || null, b.note || null, req.user.id],
      );
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectProcurementRouter.get('/inventory-transactions', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['t.tenant_id = ?', 't.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.warehouse_id) { where.push('t.warehouse_id = ?'); params.push(intQuery(req.query.warehouse_id, { name: 'warehouse_id' })); }
    if (req.query.material_code) { where.push('t.material_code = ?'); params.push(String(req.query.material_code)); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM inventory_transactions t WHERE ${where.join(' AND ')}`)
      .getAsync(...params);
    const rows = await db.prepare(
      `SELECT t.*, w.code AS warehouse_code
         FROM inventory_transactions t JOIN warehouses w ON w.id = t.warehouse_id
        WHERE ${where.join(' AND ')}
        ORDER BY t.txn_date DESC, t.id DESC
        LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectProcurementRouter.get('/stock', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query, { defaultLimit: null });
    const where = ['s.tenant_id = ?', 's.project_id = ?', 's.qty <> 0'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.warehouse_id) { where.push('s.warehouse_id = ?'); params.push(intQuery(req.query.warehouse_id, { name: 'warehouse_id' })); }
    if (req.query.material_code) { where.push('s.material_code = ?'); params.push(String(req.query.material_code)); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM stock_balances s WHERE ${where.join(' AND ')}`)
      .getAsync(...params);
    const page = pageSql(limit, offset);
    const rows = await db.prepare(
      `SELECT s.*, w.code AS warehouse_code, w.name_vi AS warehouse_name
         FROM stock_balances s JOIN warehouses w ON w.id = s.warehouse_id
        WHERE ${where.join(' AND ')}
        ORDER BY s.material_code, w.code
        ${page.text}`,
    ).allAsync(...params, ...page.args);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectProcurementRouter.get('/summary', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const tenantId = req.user.tenant_id;
    const [mrCounts, poCounts, grnCounts, totals, late, stock, leadTime] = await Promise.all([
      db.prepare('SELECT status, count(*)::int AS n FROM material_requests WHERE tenant_id = ? AND project_id = ? GROUP BY status')
        .allAsync(tenantId, project.id),
      db.prepare('SELECT status, count(*)::int AS n FROM purchase_orders WHERE tenant_id = ? AND project_id = ? GROUP BY status')
        .allAsync(tenantId, project.id),
      db.prepare('SELECT status, count(*)::int AS n FROM goods_receipts WHERE tenant_id = ? AND project_id = ? GROUP BY status')
        .allAsync(tenantId, project.id),
      db.prepare(
        // po_value = giá trị ĐÃ CAM KẾT. DRAFT chưa phát hành (có thể bị sửa/xoá)
        // và CANCELLED sẽ không bao giờ nhận, nên cộng chúng làm giá trị mua hàng
        // của dự án phồng lên và không còn so được với received_value.
        // CLOSED vẫn tính: đơn đã đóng sổ nhưng cam kết (và hàng đã nhận) là thật.
        `SELECT COALESCE(SUM(l.qty * l.unit_price), 0) AS po_value,
                COALESCE((SELECT SUM(gl.qty_received * l2.unit_price)
                            FROM goods_receipt_lines gl
                            JOIN goods_receipts g ON g.id = gl.goods_receipt_id
                            JOIN purchase_order_lines l2 ON l2.id = gl.purchase_order_line_id
                           WHERE g.tenant_id = ? AND g.project_id = ? AND g.status = 'POSTED'), 0) AS received_value
           FROM purchase_order_lines l JOIN purchase_orders p ON p.id = l.purchase_order_id
          WHERE p.tenant_id = ? AND p.project_id = ?
            AND p.status NOT IN ('DRAFT', 'CANCELLED')`,
      ).getAsync(tenantId, project.id, tenantId, project.id),
      db.prepare(
        `SELECT count(*)::int AS n FROM purchase_orders
          WHERE tenant_id = ? AND project_id = ? AND expected_date < ${BUSINESS_TODAY_SQL}
            AND status IN ('ISSUED','PARTIALLY_RECEIVED')`,
      ).getAsync(tenantId, project.id),
      db.prepare(
        `SELECT count(*)::int AS lines, COALESCE(SUM(qty), 0) AS qty
           FROM stock_balances WHERE tenant_id = ? AND project_id = ? AND qty <> 0`,
      ).getAsync(tenantId, project.id),
      summarizeLeadTime(project.id, { db, tenantId }),
    ]);
    const counts = (rows) => Object.fromEntries(rows.map((row) => [row.status, row.n]));
    const mr = counts(mrCounts);
    const po = counts(poCounts);
    const grn = counts(grnCounts);
    const dataQuality = [];
    if ((mr.SUBMITTED || 0) > 0) dataQuality.push({ code: 'MR_AWAITING_APPROVAL', count: mr.SUBMITTED });
    if ((po.DRAFT || 0) > 0) dataQuality.push({ code: 'PO_NOT_ISSUED', count: po.DRAFT });
    if ((grn.DRAFT || 0) > 0) dataQuality.push({ code: 'GRN_NOT_POSTED', count: grn.DRAFT });
    if (late.n > 0) dataQuality.push({ code: 'PO_OVERDUE', count: late.n });
    res.json({
      project_id: project.id,
      material_requests: mr,
      purchase_orders: po,
      goods_receipts: grn,
      open_material_requests: (mr.DRAFT || 0) + (mr.SUBMITTED || 0) + (mr.APPROVED || 0),
      overdue_purchase_orders: late.n,
      po_value: Number(totals.po_value || 0),
      received_value: Number(totals.received_value || 0),
      stock_lines: stock.lines || 0,
      stock_qty: Number(stock.qty || 0),
      lead_time: leadTime,
      data_quality: dataQuality,
    });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── Resource-scoped: MR ─────────────────────────────────────────────────────
const mrRouter = Router();
mrRouter.use(requireAuth);
mrRouter.use('/:id', requireNumericId);
mrRouter.use('/:id', requireResourceProject({ table: 'material_requests' }));
mrRouter.use(permissionMiddleware);

mrRouter.get('/:id', async (req, res) => {
  try {
    const row = await detail('material_requests', intParam(req.params.id, { name: 'id' }), req.user.tenant_id, 'material_request_lines', 'material_request_id');
    if (!row) return res.status(404).json({ error: 'Material request not found' });
    res.json({ ...row, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'material_request', row.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

mrRouter.patch('/:id', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'material_requests', 'Material request');
    if (!current) return;
    if (!['DRAFT', 'REJECTED'].includes(current.status)) {
      return res.status(409).json({ error: `Chỉ sửa được MR DRAFT/REJECTED (hiện tại ${current.status})`, code: 'MR_LOCKED' });
    }
    const b = req.body || {};
    if (b.need_date !== undefined && b.need_date !== null && !isIsoDate(b.need_date)) return bad(res, 'need_date must be YYYY-MM-DD');
    if (b.priority !== undefined && !['LOW', 'NORMAL', 'URGENT'].includes(b.priority)) return bad(res, 'invalid priority');
    const lines = b.lines !== undefined ? validateLines(b.lines, 'MR') : null;
    const zoneId = optionalId(b.zone_id, 'zone_id');
    if (zoneId) {
      const zone = await getDb().prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(zoneId, current.project_id);
      if (!zone) return res.status(404).json({ error: 'Zone not found' });
    }
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 1}`); params.push(value); };
    if (b.need_date !== undefined) set('need_date', b.need_date);
    if (b.priority !== undefined) set('priority', b.priority);
    if (b.zone_id !== undefined) set('zone_id', zoneId);
    if (b.note !== undefined) set('note', b.note || null);
    if (fields.length === 0 && !lines) return bad(res, 'no updatable fields');
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'material_request', resourceId: current.id,
      context: { project_id: current.project_id },
      before: { need_date: current.need_date, priority: current.priority, note: current.note },
      after: b,
      note: `Sửa yêu cầu vật tư ${current.code}`,
    }, async (client) => {
      const locked = (await client.query(
        'SELECT status FROM material_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [current.id, req.user.tenant_id],
      )).rows[0];
      if (!locked || !['DRAFT', 'REJECTED'].includes(locked.status)) {
        throw Object.assign(new Error('MR đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'MR_LOCKED' });
      }
      if (fields.length > 0) {
        params.push(current.id, req.user.tenant_id);
        await client.query(
          `UPDATE material_requests SET ${fields.join(', ')} WHERE id = $${params.length - 1} AND tenant_id = $${params.length}`,
          params,
        );
      }
      if (lines) {
        for (const line of lines) {
          if (!line.boq_item_id) continue;
          const boq = await client.query('SELECT id FROM boq_items WHERE id = $1 AND project_id = $2', [line.boq_item_id, current.project_id]);
          if (!boq.rows[0]) throw Object.assign(new Error('BOQ item not found in this project'), { status: 404 });
        }
        await client.query('DELETE FROM material_request_lines WHERE material_request_id = $1 AND tenant_id = $2', [current.id, req.user.tenant_id]);
        for (const line of lines) {
          await client.query(
            `INSERT INTO material_request_lines (tenant_id, material_request_id, boq_item_id, material_code, name_vi, unit, qty, note)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [req.user.tenant_id, current.id, line.boq_item_id, line.material_code, line.name_vi, line.unit, line.qty, line.note],
          );
        }
      }
      const updated = await client.query('SELECT * FROM material_requests WHERE id = $1', [current.id]);
      return updated.rows[0];
    });
    res.json(await detail('material_requests', row.id, req.user.tenant_id, 'material_request_lines', 'material_request_id'));
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

mrRouter.post('/:id/submit', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'material_requests', 'Material request');
    if (!current) return;
    const lines = await getDb().prepare('SELECT count(*)::int AS n FROM material_request_lines WHERE material_request_id = ?').getAsync(current.id);
    if (!lines.n) return bad(res, 'MR phải có ít nhất một dòng vật tư', 'MR_EMPTY');
    const row = await transitionRow(req, res, {
      table: 'material_requests', resource: 'material_request', resourceType: 'material_request',
      current, to: 'SUBMITTED', note: `Trình yêu cầu vật tư ${current.code}`,
      before: { status: current.status }, after: { status: 'SUBMITTED' },
      // Mở lần duyệt ngay khi trình: snapshot cấu hình cấp duyệt tại thời điểm này.
      afterUpdate: (client) => startApproval(clientQ(client), {
        tenantId: req.user.tenant_id, projectId: current.project_id,
        resourceType: 'material_request', resourceId: current.id,
        createdBy: current.created_by, startedBy: req.user.id,
      }),
    });
    if (row) res.json({ ...row, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'material_request', row.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

mrRouter.post('/:id/approve', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'material_requests', 'Material request');
    if (!current) return;
    if (Number(current.created_by) === Number(req.user.id) && !isAdminOrCeo(req.user)) {
      return res.status(403).json({ error: 'Người tạo không được tự duyệt yêu cầu vật tư', code: 'SELF_APPROVAL_FORBIDDEN' });
    }
    const check = checkTransition('material_request', current.status, 'APPROVED');
    if (!check.ok) return res.status(422).json({ error: check.error, code: 'INVALID_TRANSITION' });
    // Duyệt qua engine: chain nhiều cấp thì MR còn SUBMITTED cho tới cấp cuối.
    const row = await withAudit(req, {
      action: 'APPROVE', resourceType: 'material_request', resourceId: current.id,
      context: { project_id: current.project_id, code: current.code },
      defer: true,
      note: `Duyệt yêu cầu vật tư ${current.code}`,
    }, async (client) => {
      // Cùng thứ tự khoá với đường huỷ/đóng MR (transitionRow khoá dòng MR rồi
      // mới tới approval_instances). Khoá approval trước rồi mới khoá MR từng
      // gây `deadlock detected` khi approve và cancel chạy song song.
      const locked = (await client.query(
        'SELECT status FROM material_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [current.id, req.user.tenant_id],
      )).rows[0];
      if (!locked || locked.status !== current.status) {
        throw Object.assign(new Error('MR đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RECORD' });
      }
      const q = clientQ(client);
      const { instance } = await startApproval(q, {
        tenantId: req.user.tenant_id, projectId: current.project_id,
        resourceType: 'material_request', resourceId: current.id,
        createdBy: current.created_by, startedBy: current.requested_by ?? req.user.id,
      });
      const decision = await recordDecision(q, instance, {
        level: instance.current_level, decision: 'APPROVED', userId: req.user.id, user: req.user,
      });
      if (decision.status !== 'APPROVED') {
        return {
          value: current,
          before: { status: current.status },
          after: { status: current.status, approved_level: decision.instance.current_level - 1 },
          resource_id: current.id,
        };
      }
      const r = await client.query(
        `UPDATE material_requests
            SET status = 'APPROVED', approved_by = $2, approved_at = now(), rejection_reason = NULL
          WHERE id = $1 AND tenant_id = $3 AND status = $4
          RETURNING *`,
        [current.id, req.user.id, req.user.tenant_id, current.status],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RECORD' });
      return { value: r.rows[0], before: { status: current.status }, after: { status: 'APPROVED' }, resource_id: current.id };
    });
    res.json({ ...row, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'material_request', current.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

mrRouter.post('/:id/reject', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'material_requests', 'Material request');
    if (!current) return;
    if (Number(current.created_by) === Number(req.user.id) && !isAdminOrCeo(req.user)) {
      return res.status(403).json({ error: 'Người tạo không được tự từ chối yêu cầu vật tư', code: 'SELF_APPROVAL_FORBIDDEN' });
    }
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return bad(res, 'reason required', 'REASON_REQUIRED');
    const check = checkTransition('material_request', current.status, 'REJECTED');
    if (!check.ok) return res.status(422).json({ error: check.error, code: 'INVALID_TRANSITION' });
    const row = await withAudit(req, {
      action: 'REJECTED', resourceType: 'material_request', resourceId: current.id,
      context: { project_id: current.project_id, code: current.code, reason },
      defer: true,
      note: `Từ chối yêu cầu vật tư ${current.code}: ${reason}`,
    }, async (client) => {
      // Cùng thứ tự khoá với approve và cancel: MR trước, approval sau.
      const locked = (await client.query(
        'SELECT status FROM material_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [current.id, req.user.tenant_id],
      )).rows[0];
      if (!locked || locked.status !== current.status) {
        throw Object.assign(new Error('MR đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RECORD' });
      }
      const q = clientQ(client);
      const { instance } = await startApproval(q, {
        tenantId: req.user.tenant_id, projectId: current.project_id,
        resourceType: 'material_request', resourceId: current.id,
        createdBy: current.created_by, startedBy: current.requested_by ?? req.user.id,
      });
      await recordDecision(q, instance, {
        level: instance.current_level, decision: 'REJECTED',
        userId: req.user.id, user: req.user, comment: reason,
      });
      const r = await client.query(
        `UPDATE material_requests
            SET status = 'REJECTED', rejected_by = $2, rejected_at = now(), rejection_reason = $3
          WHERE id = $1 AND tenant_id = $4 AND status = $5
          RETURNING *`,
        [current.id, req.user.id, reason, req.user.tenant_id, current.status],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RECORD' });
      return { value: r.rows[0], before: { status: current.status }, after: { status: 'REJECTED', reason }, resource_id: current.id };
    });
    res.json({ ...row, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'material_request', current.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

for (const [action, to] of [['order', 'ORDERED'], ['close', 'CLOSED'], ['cancel', 'CANCELLED']]) {
  mrRouter.post(`/:id/${action}`, async (req, res) => {
    try {
      const current = await loadHeader(req, res, 'material_requests', 'Material request');
      if (!current) return;
      // ORDERED là trạng thái dẫn xuất từ việc đã tạo PO — không đặt tay khi
      // chưa có PO sống trỏ tới MR.
      if (action === 'order') {
        const livePo = await getDb().prepare(
          "SELECT id FROM purchase_orders WHERE material_request_id = ? AND tenant_id = ? AND status <> 'CANCELLED' LIMIT 1",
        ).getAsync(current.id, req.user.tenant_id);
        if (!livePo) return bad(res, 'MR chưa có PO; hãy tạo đơn đặt hàng trước khi đánh dấu ORDERED', 'NO_PO_FOR_MR');
      }
      const row = await transitionRow(req, res, {
        table: 'material_requests', resource: 'material_request', resourceType: 'material_request',
        current, to, note: `MR ${current.code}: ${current.status} → ${to}`,
        before: { status: current.status }, after: { status: to },
        afterUpdate: async (client) => {
          if (to !== 'CANCELLED' && to !== 'CLOSED') return;
          const q = clientQ(client);
          const open = await openApproval(q, req.user.tenant_id, 'material_request', current.id);
          if (open) await cancelApproval(q, open, {
            userId: req.user.id,
            reason: to === 'CANCELLED' ? 'MR bị huỷ' : 'MR đã đóng',
          });
        },
      });
      if (row) res.json(row);
    } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
  });
}

// ── Resource-scoped: PO ─────────────────────────────────────────────────────
const poRouter = Router();
poRouter.use(requireAuth);
poRouter.use('/:id', requireNumericId);
poRouter.use('/:id', requireResourceProject({ table: 'purchase_orders' }));

// Đóng PO đã nhận một phần (nhà cung cấp không giao nốt).
// Nguồn → đích: PARTIALLY_RECEIVED → CLOSED, cạnh đã có trong
// `TRANSITIONS.purchase_order` nên không đổi bảng chuyển trạng thái.
// Route này đứng TRƯỚC `permissionMiddleware` vì ROUTE_MODULE_MAP chưa có mục cho
// `/api/purchase-orders/:id/close` và middleware fail-closed sẽ trả 403 trước khi
// vào handler. Quyền theo ma trận hiện có (material.approve) được kiểm ngay trong
// handler bằng `canAccess`, không dùng `requireRole` trần.
poRouter.post('/:id/close', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'purchase_orders', 'Purchase order');
    if (!current) return;
    const role = req.user.is_ceo ? 'CEO' : String(req.user.role || '').toUpperCase();
    const allowed = await canAccess(role, 'material', 'approve', current.project_id, req.user.id);
    if (!allowed) {
      return res.status(403).json({ error: `Vai trò ${role} không có quyền đóng đơn đặt hàng`, code: 'FORBIDDEN' });
    }
    if (current.status !== 'PARTIALLY_RECEIVED') {
      return res.status(422).json({
        error: `Chỉ đóng được PO đã nhận một phần (hiện tại ${current.status})`,
        code: 'INVALID_TRANSITION',
      });
    }
    const row = await transitionRow(req, res, {
      table: 'purchase_orders', resource: 'purchase_order', resourceType: 'purchase_order',
      current, to: 'CLOSED', note: `Đóng đơn đặt hàng ${current.code} (đã nhận một phần)`,
      before: { status: current.status }, after: { status: 'CLOSED' },
    });
    if (row) res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

poRouter.use(permissionMiddleware);

poRouter.get('/:id', async (req, res) => {
  try {
    const row = await detail('purchase_orders', intParam(req.params.id, { name: 'id' }), req.user.tenant_id, 'purchase_order_lines', 'purchase_order_id');
    if (!row) return res.status(404).json({ error: 'Purchase order not found' });
    // Số đã nhận theo TỪNG dòng, một truy vấn gộp cho cả PO (không N+1).
    // Chỉ GRN POSTED (GRN DRAFT/VOIDED không vào kho), cùng định nghĩa với trần
    // nhận và với received_qty ở danh sách PO.
    const received = await getDb().prepare(
      `SELECT gl.purchase_order_line_id, COALESCE(SUM(gl.qty_received), 0) AS received_qty
         FROM goods_receipt_lines gl JOIN goods_receipts g ON g.id = gl.goods_receipt_id
        WHERE g.purchase_order_id = ? AND g.status = 'POSTED'
        GROUP BY gl.purchase_order_line_id`,
    ).allAsync(row.id);
    const receivedByLine = new Map(received.map((line) => [Number(line.purchase_order_line_id), Number(line.received_qty)]));
    row.lines = row.lines.map((line) => {
      const receivedQty = receivedByLine.get(Number(line.id)) || 0;
      return {
        ...line,
        received_qty: receivedQty,
        remaining_qty: Math.max(0, toMicros(line.qty) - toMicros(receivedQty)) / 1e6,
      };
    });
    res.json({ ...row, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'purchase_order', row.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

poRouter.patch('/:id', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'purchase_orders', 'Purchase order');
    if (!current) return;
    if (current.status !== 'DRAFT') {
      return res.status(409).json({ error: `Chỉ sửa được PO DRAFT (hiện tại ${current.status})`, code: 'PO_LOCKED' });
    }
    const b = req.body || {};
    const vendorId = b.vendor_id === undefined ? undefined : intParam(b.vendor_id, { name: 'vendor_id' });
    if (vendorId !== undefined) {
      const vendor = await getDb().prepare("SELECT id FROM vendors WHERE id = ? AND tenant_id = ? AND status = 'ACTIVE'")
        .getAsync(vendorId, req.user.tenant_id);
      if (!vendor) return res.status(404).json({ error: 'Vendor not found' });
    }
    if (b.order_date !== undefined && !isIsoDate(b.order_date)) return bad(res, 'order_date must be YYYY-MM-DD');
    if (b.expected_date !== undefined && b.expected_date !== null && !isIsoDate(b.expected_date)) return bad(res, 'expected_date must be YYYY-MM-DD');
    const orderDate = b.order_date === undefined ? dateKey(current.order_date) : b.order_date;
    const expectedDate = b.expected_date === undefined ? dateKey(current.expected_date) : b.expected_date;
    if (orderDate && expectedDate && expectedDate < orderDate) return bad(res, 'expected_date must be on/after order_date');
    const lines = b.lines !== undefined ? validateLines(b.lines, 'PO') : null;
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 1}`); params.push(value); };
    if (b.vendor_id !== undefined) set('vendor_id', vendorId);
    if (b.order_date !== undefined) set('order_date', b.order_date);
    if (b.expected_date !== undefined) set('expected_date', b.expected_date);
    if (b.currency !== undefined) set('currency', String(b.currency).slice(0, 3));
    if (b.note !== undefined) set('note', b.note || null);
    if (fields.length === 0 && !lines) return bad(res, 'no updatable fields');
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'purchase_order', resourceId: current.id,
      context: { project_id: current.project_id },
      before: { vendor_id: current.vendor_id, expected_date: current.expected_date, status: current.status },
      after: b,
      note: `Sửa đơn đặt hàng ${current.code}`,
    }, async (client) => {
      const locked = (await client.query(
        'SELECT status FROM purchase_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [current.id, req.user.tenant_id],
      )).rows[0];
      if (!locked || locked.status !== 'DRAFT') {
        throw Object.assign(new Error('PO không còn ở trạng thái DRAFT'), { status: 409, code: 'PO_LOCKED' });
      }
      // Đang chờ duyệt mà sửa nội dung thì cấp sau duyệt một chứng từ khác cấp
      // trước đã xem. Khoá dòng PO ở trên đã loại đua với bước duyệt (bước duyệt
      // cũng khoá PO trước), nên chỉ cần đọc trạng thái approval trong cùng tx.
      // `note` là ghi chú, không đổi nội dung duyệt, nên vẫn cho sửa.
      const contentChange = lines !== null
        || ['vendor_id', 'order_date', 'expected_date', 'currency'].some((key) => b[key] !== undefined);
      if (lines) {
        await assertPoQtyWithinMr(client, { tenantId: req.user.tenant_id, mrId: current.material_request_id, lines, excludePoId: current.id });
      }
      if (contentChange) {
        const open = await openApproval(clientQ(client), req.user.tenant_id, 'purchase_order', current.id);
        if (open) {
          throw Object.assign(
            new Error(`PO đang chờ duyệt (cấp ${open.current_level}/${open.total_levels}), không sửa nội dung`),
            { status: 409, code: 'PO_LOCKED_FOR_APPROVAL' },
          );
        }
      }
      if (fields.length > 0) {
        params.push(current.id, req.user.tenant_id);
        await client.query(
          `UPDATE purchase_orders SET ${fields.join(', ')} WHERE id = $${params.length - 1} AND tenant_id = $${params.length}`,
          params,
        );
      }
      if (lines) {
        for (const line of lines) {
          if (!line.material_request_line_id) continue;
          const mrLine = await client.query(
            'SELECT id FROM material_request_lines WHERE id = $1 AND material_request_id = $2',
            [line.material_request_line_id, current.material_request_id || -1],
          );
          if (!mrLine.rows[0]) {
            throw Object.assign(new Error('material_request_line_id does not belong to the selected MR'), { status: 422 });
          }
        }
        await client.query('DELETE FROM purchase_order_lines WHERE purchase_order_id = $1 AND tenant_id = $2', [current.id, req.user.tenant_id]);
        for (const line of lines) {
          if (line.unit_price === null || !Number.isFinite(line.unit_price) || line.unit_price < 0 || line.unit_price >= 1e16) {
            const error = new Error('PO line unit_price must be >= 0 and fit NUMERIC(18,2)');
            error.status = 422;
            error.code = 'UNIT_PRICE_INVALID';
            throw error;
          }
          await client.query(
            `INSERT INTO purchase_order_lines
               (tenant_id, purchase_order_id, material_request_line_id, material_code, name_vi, unit, qty, unit_price, note)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [req.user.tenant_id, current.id, line.material_request_line_id, line.material_code, line.name_vi,
              line.unit, line.qty, line.unit_price, line.note],
          );
        }
      }
      const updated = await client.query('SELECT * FROM purchase_orders WHERE id = $1', [current.id]);
      return updated.rows[0];
    });
    res.json(await detail('purchase_orders', row.id, req.user.tenant_id, 'purchase_order_lines', 'purchase_order_id'));
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

poRouter.post('/:id/issue', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'purchase_orders', 'Purchase order');
    if (!current) return;
    const lines = await getDb().prepare('SELECT count(*)::int AS n FROM purchase_order_lines WHERE purchase_order_id = ?').getAsync(current.id);
    if (!lines.n) return bad(res, 'PO phải có ít nhất một dòng', 'PO_EMPTY');
    const check = checkTransition('purchase_order', current.status, 'ISSUED');
    if (!check.ok) return res.status(422).json({ error: check.error, code: 'INVALID_TRANSITION' });
    // Phát hành PO = cam kết chi, nên đi qua engine duyệt. Chain nhiều cấp thì
    // PO còn DRAFT cho tới cấp cuối.
    const row = await withAudit(req, {
      action: 'APPROVE', resourceType: 'purchase_order', resourceId: current.id,
      context: { project_id: current.project_id, code: current.code },
      defer: true,
      note: `Phát hành đơn đặt hàng ${current.code}`,
    }, async (client) => {
      // Cùng thứ tự khoá với đường huỷ PO (transitionRow khoá purchase_orders
      // rồi mới tới approval_instances): dòng PO TRƯỚC, approval SAU. Thứ tự
      // ngược lại từng gây `deadlock detected` (500) khi approve và cancel
      // chạy song song. Khoá ở đây cũng chặn PATCH sửa nội dung giữa các cấp.
      const locked = (await client.query(
        'SELECT status FROM purchase_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [current.id, req.user.tenant_id],
      )).rows[0];
      if (!locked || locked.status !== 'DRAFT') {
        throw Object.assign(new Error('PO không còn ở trạng thái DRAFT'), { status: 409, code: 'PO_LOCKED' });
      }
      const q = clientQ(client);
      const { instance } = await startApproval(q, {
        tenantId: req.user.tenant_id, projectId: current.project_id,
        resourceType: 'purchase_order', resourceId: current.id,
        createdBy: current.created_by, startedBy: current.created_by,
      });
      const decision = await recordDecision(q, instance, {
        level: instance.current_level, decision: 'APPROVED', userId: req.user.id, user: req.user,
        // Bốn mắt ở phát hành PO: người tạo PO không tự phát hành bước cuối
        // (audit M3 — trước đây tắt hẳn với lý do ràng buộc nằm ở MR; MR và
        // PO có thể do hai người khác nhau lập).
      });
      if (decision.status !== 'APPROVED') {
        return {
          value: current,
          before: { status: current.status },
          after: { status: current.status, approved_level: decision.instance.current_level - 1 },
          resource_id: current.id,
        };
      }
      const r = await client.query(
        `UPDATE purchase_orders
            SET status = 'ISSUED', issued_by = $2, issued_at = now()
          WHERE id = $1 AND tenant_id = $3 AND status = $4
          RETURNING *`,
        [current.id, req.user.id, req.user.tenant_id, current.status],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RECORD' });
      return { value: r.rows[0], before: { status: current.status }, after: { status: 'ISSUED' }, resource_id: current.id };
    });
    res.json({ ...row, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'purchase_order', current.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

poRouter.post('/:id/cancel', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'purchase_orders', 'Purchase order');
    if (!current) return;
    const row = await transitionRow(req, res, {
      table: 'purchase_orders', resource: 'purchase_order', resourceType: 'purchase_order',
      current, to: 'CANCELLED', note: `Huỷ đơn đặt hàng ${current.code}`,
      before: { status: current.status }, after: { status: 'CANCELLED' },
      afterUpdate: async (client) => {
        const q = clientQ(client);
        // P4 (chốt hướng a): PO bị huỷ là cam kết không còn. Nếu nó là PO cuối
        // của một MR đang ORDERED thì MR phải về APPROVED để đặt lại được.
        //
        // THỨ TỰ KHOÁ: purchase_orders (transitionRow vừa giữ) → material_requests
        // → approval_instances. Mọi đường khác cũng đi MR/PO trước rồi approval
        // (MR approve/cancel/order, PO issue/cancel); không đường nào giữ
        // approval rồi chờ MR/PO, nên thứ tự này không tạo chu trình.
        // Phép thử song song ở procurement-invariants.mjs đo đúng thứ tự này.
        if (current.material_request_id != null) {
          const mr = (await client.query(
            'SELECT id, code, project_id, status FROM material_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
            [current.material_request_id, req.user.tenant_id],
          )).rows[0];
          if (mr && mr.status === 'ORDERED') {
            // "Còn PO sống" = mọi trạng thái khác CANCELLED (kể cả DRAFT/CLOSED):
            // chỉ khi không còn cam kết nào thì MR mới được mở lại.
            const live = (await client.query(
              `SELECT count(*)::int AS n FROM purchase_orders
                WHERE tenant_id = $1 AND material_request_id = $2 AND status <> 'CANCELLED'`,
              [req.user.tenant_id, mr.id],
            )).rows[0];
            if (Number(live.n) === 0) {
              // checkTransition('material_request','ORDERED','APPROVED') vẫn từ
              // chối theo thiết kế: TRANSITIONS là luật thao tác người dùng và
              // "chỉ APPROVED mới đặt được" không có cạnh ngược. Đây là bù trừ
              // hệ thống (PO bị huỷ), nên không mở cạnh mới và không giả vờ đi
              // qua ma trận; điều kiện status='ORDERED' dưới đây là chốt.
              const reverted = (await client.query(
                `UPDATE material_requests SET status = 'APPROVED', rejection_reason = NULL
                  WHERE id = $1 AND tenant_id = $2 AND status = 'ORDERED' RETURNING id`,
                [mr.id, req.user.tenant_id],
              )).rows[0];
              if (reverted) {
                // Audit riêng cho MR trong CÙNG transaction (withAudit của PO đã
                // bọc); không gọi withAudit lồng vì nó mở connection thứ hai.
                await client.query(
                  `INSERT INTO audit_log (tenant_id, user_id, user_name, action, resource_type, resource_id,
                                          context, before, after, actor_role, note)
                   VALUES ($1,$2,$3,'UPDATE','material_request',$4,$5,$6,$7,$8,$9)`,
                  [req.user.tenant_id, req.user.id, req.user.name ?? null, mr.id,
                    JSON.stringify({ project_id: mr.project_id, purchase_order_id: current.id, reason: 'PO cuối cùng bị huỷ' }),
                    JSON.stringify({ status: 'ORDERED' }),
                    JSON.stringify({ status: 'APPROVED' }),
                    req.user.role ?? null,
                    `PO ${current.code} bị huỷ và không còn PO sống: MR ${mr.code} trở lại APPROVED để đặt lại`],
                );
              }
            }
          }
        }
        const open = await openApproval(q, req.user.tenant_id, 'purchase_order', current.id);
        if (open) await cancelApproval(q, open, { userId: req.user.id, reason: 'PO bị huỷ' });
      },
    });
    if (row) res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

poRouter.post('/:id/goods-receipts', async (req, res) => {
  try {
    const po = await loadHeader(req, res, 'purchase_orders', 'Purchase order');
    if (!po) return;
    if (!['ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
      return bad(res, `Chỉ nhận hàng cho PO đã phát hành (hiện tại ${po.status})`, 'PO_NOT_OPEN');
    }
    const b = req.body || {};
    const code = String(b.code || '').trim();
    if (!code) return bad(res, 'code required', 'CODE_REQUIRED');
    if (b.received_date && !isIsoDate(b.received_date)) return bad(res, 'received_date must be YYYY-MM-DD');
    const warehouseId = Number(b.warehouse_id);
    if (!warehouseId) return bad(res, 'warehouse_id required', 'WAREHOUSE_REQUIRED');
    const warehouse = await getDb().prepare('SELECT * FROM warehouses WHERE id = ? AND tenant_id = ?')
      .getAsync(warehouseId, req.user.tenant_id);
    if (!warehouse || (warehouse.project_id != null && Number(warehouse.project_id) !== Number(po.project_id))) {
      return res.status(404).json({ error: 'Warehouse not found' });
    }
    // Kho đã ngừng dùng thì không nhận hàng mới (kể cả khi id vẫn hợp lệ).
    if (!warehouse.active) {
      return bad(res, `Kho ${warehouse.code} đã ngừng dùng, không nhận hàng`, 'WAREHOUSE_INACTIVE');
    }
    if (!Array.isArray(b.lines) || b.lines.length === 0) return bad(res, 'lines required', 'LINES_REQUIRED');
    const poLines = await getDb().prepare('SELECT * FROM purchase_order_lines WHERE purchase_order_id = ?').allAsync(po.id);
    const byId = new Map(poLines.map((line) => [Number(line.id), line]));
    const posted = await getDb().prepare(
      `SELECT gl.purchase_order_line_id, COALESCE(SUM(gl.qty_received), 0) AS received
         FROM goods_receipt_lines gl JOIN goods_receipts g ON g.id = gl.goods_receipt_id
        WHERE g.purchase_order_id = ? AND g.status = 'POSTED'
        GROUP BY gl.purchase_order_line_id`,
    ).allAsync(po.id);
    const receivedByLine = new Map(posted.map((row) => [Number(row.purchase_order_line_id), Number(row.received)]));
    const receivedThisGrn = new Map();
    const lines = b.lines.map((line) => {
      if (!line || typeof line !== 'object' || Array.isArray(line)) {
        const error = new Error('Mỗi dòng GRN phải là một object');
        error.status = 422;
        error.code = 'LINE_INVALID';
        throw error;
      }
      const poLineId = Number(line.purchase_order_line_id);
      const poLine = byId.get(poLineId);
      if (!poLine) {
        const error = new Error('purchase_order_line_id does not belong to this PO');
        error.status = 422;
        throw error;
      }
      const rawReceived = Number(line.qty_received || 0);
      const rawRejected = Number(line.qty_rejected || 0);
      // NUMERIC(18,4) làm tròn khi ghi; kiểm trên giá trị đã làm tròn để một
      // dòng 0.00004 không lọt `> 0` rồi rơi CHECK thành 500.
      const received = quantize4(rawReceived);
      const rejected = quantize4(rawRejected);
      if (!Number.isFinite(rawReceived) || rawReceived < 0 || !Number.isFinite(rawRejected) || rawRejected < 0
        || toMicros(received) + toMicros(rejected) <= 0) {
        const error = new Error('qty_received/qty_rejected invalid: tổng sau làm tròn NUMERIC(18,4) phải > 0');
        error.status = 422;
        error.code = 'QTY_INVALID';
        throw error;
      }
      // Cộng dồn theo PO line trong chính GRN này trước khi kiểm trần: nhiều
      // dòng có thể cùng trỏ một PO line, nếu kiểm từng dòng thì 6 + 6 trên PO
      // line 10 vẫn lọt. Cộng dồn dần giữ nguyên thứ tự báo lỗi cũ (dòng đầu
      // vượt trần vẫn báo trước khi xét dòng sau).
      // Trần của PO chỉ tính `qty_received`, KHÔNG cộng `qty_rejected`.
      // Quyết định nghiệp vụ 2026-12-09: hàng bị từ chối không vào kho
      // (inventory_transactions chỉ ghi qty_received) và nhà cung cấp phải giao
      // bù, nên `qty` hợp đồng vẫn là trần của phần nhận thật. `qty_rejected`
      // là số đã giao nhưng bị loại, không phải số PO đã thực hiện.
      // Đừng "sửa" thành received + rejected: làm vậy PO 10 sẽ khoá sau khi
      // nhận 8 + từ chối 5, dù kho mới có 8 và còn thiếu 2.
      const already = receivedByLine.get(poLineId) || 0;
      const groupMicros = (receivedThisGrn.get(poLineId) || 0) + toMicros(received);
      const remainingMicros = toMicros(poLine.qty) - toMicros(already);
      if (groupMicros > remainingMicros) {
        const error = new Error(`Nhận vượt khối lượng PO cho ${poLine.material_code}: đã nhận ${already}, còn ${remainingMicros / 1e6}`);
        error.status = 422;
        error.code = 'OVER_RECEIPT';
        throw error;
      }
      receivedThisGrn.set(poLineId, groupMicros);
      return { poLine, qty_received: received, qty_rejected: rejected, note: line.note || null };
    });
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'goods_receipt',
      context: { project_id: po.project_id, purchase_order_id: po.id, code },
      after: { code, purchase_order_id: po.id, warehouse_id: warehouseId, line_count: lines.length },
      note: `Tạo biên nhận ${code} cho PO ${po.code}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO goods_receipts
           (tenant_id, project_id, purchase_order_id, warehouse_id, code, received_date, received_by, note, created_by)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6, ${BUSINESS_TODAY_SQL}),$7,$8,$9) RETURNING *`,
        [req.user.tenant_id, po.project_id, po.id, warehouseId, code, b.received_date || null, req.user.id, b.note || null, req.user.id],
      );
      const header = ins.rows[0];
      for (const line of lines) {
        await client.query(
          `INSERT INTO goods_receipt_lines (tenant_id, goods_receipt_id, purchase_order_line_id, qty_received, qty_rejected, note)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [req.user.tenant_id, header.id, line.poLine.id, line.qty_received, line.qty_rejected, line.note],
        );
      }
      return header;
    });
    res.status(201).json(await detail('goods_receipts', row.id, req.user.tenant_id, 'goods_receipt_lines', 'goods_receipt_id'));
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: `Mã biên nhận đã tồn tại: ${req.body?.code}`, code: 'DUPLICATE_GRN_CODE' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Resource-scoped: GRN ────────────────────────────────────────────────────
const grnRouter = Router();
grnRouter.use(requireAuth);
grnRouter.use('/:id', requireNumericId);
grnRouter.use('/:id', requireResourceProject({ table: 'goods_receipts' }));
grnRouter.use(permissionMiddleware);

grnRouter.get('/:id', async (req, res) => {
  try {
    const row = await detail('goods_receipts', intParam(req.params.id, { name: 'id' }), req.user.tenant_id, 'goods_receipt_lines', 'goods_receipt_id');
    if (!row) return res.status(404).json({ error: 'Goods receipt not found' });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

async function recomputePoStatus(client, poId, tenantId) {
  const po = await client.query('SELECT * FROM purchase_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [poId, tenantId]);
  if (!po.rows[0]) return;
  const totals = await client.query(
    `SELECT (SELECT COALESCE(SUM(qty), 0) FROM purchase_order_lines WHERE purchase_order_id = $1) AS ordered,
            (SELECT COALESCE(SUM(gl.qty_received), 0)
               FROM goods_receipt_lines gl JOIN goods_receipts g ON g.id = gl.goods_receipt_id
              WHERE g.purchase_order_id = $1 AND g.status = 'POSTED') AS received`,
    [poId],
  );
  // Micros, không phải float thô: PO 0.3 với hai biên nhận 0.1 + 0.2 cộng lại
  // thành 0.30000000000000004 nếu so bằng Number, và PO đủ hàng không bao giờ
  // chuyển RECEIVED (hoặc ngược lại, một sai số làm nó chuyển sớm).
  const ordered = toMicros(totals.rows[0].ordered);
  const received = toMicros(totals.rows[0].received);
  const target = received >= ordered && ordered > 0 ? 'RECEIVED' : received > 0 ? 'PARTIALLY_RECEIVED' : 'ISSUED';
  const current = po.rows[0].status;
  if (current === target) return;
  // Trạng thái nhận hàng là **dẫn xuất** từ biên nhận POSTED, nên được phép lùi
  // (RECEIVED → ISSUED khi huỷ hết biên nhận). PO đã CLOSED/CANCELLED thì giữ nguyên.
  if (['CLOSED', 'CANCELLED', 'DRAFT'].includes(current)) return;
  await client.query('UPDATE purchase_orders SET status = $1 WHERE id = $2 AND tenant_id = $3', [target, poId, tenantId]);
}

grnRouter.post('/:id/post', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'goods_receipts', 'Goods receipt');
    if (!current) return;
    const check = checkTransition('goods_receipt', current.status, 'POSTED');
    if (!check.ok) return res.status(422).json({ error: check.error, code: 'INVALID_TRANSITION' });
    const row = await withAudit(req, {
      action: 'APPROVE', resourceType: 'goods_receipt', resourceId: current.id,
      context: { project_id: current.project_id, purchase_order_id: current.purchase_order_id },
      before: { status: current.status }, after: { status: 'POSTED' },
      note: `Ghi nhận biên nhận ${current.code} vào kho`,
    }, async (client) => {
      const locked = await client.query('SELECT * FROM goods_receipts WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [current.id, req.user.tenant_id]);
      if (!locked.rows[0] || locked.rows[0].status !== 'DRAFT') {
        const error = new Error('Biên nhận đã được xử lý');
        error.status = 409;
        error.code = 'STALE_RECORD';
        throw error;
      }
      // Khoá PO và kiểm lại trần nhận **tại thời điểm ghi sổ**: hai GRN tạo song
      // song đều lọt bước kiểm lúc tạo, nên chỉ chỗ này mới là chốt thật.
      const poLocked = await client.query(
        'SELECT id, status FROM purchase_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [current.purchase_order_id, req.user.tenant_id],
      );
      const po = poLocked.rows[0];
      if (!po) {
        const error = new Error('Purchase order not found');
        error.status = 404;
        throw error;
      }
      if (!['ISSUED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
        const error = new Error(`PO không còn mở (hiện tại ${po.status})`);
        error.status = 422;
        error.code = 'PO_NOT_OPEN';
        throw error;
      }
      const lockedWarehouse = await client.query(
        'SELECT id, code, active FROM warehouses WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [current.warehouse_id, req.user.tenant_id],
      );
      if (!lockedWarehouse.rows[0]) {
        const error = new Error('Warehouse not found');
        error.status = 404;
        throw error;
      }
      // Tắt kho sau khi GRN nháp được tạo vẫn phải chặn lúc ghi sổ: đây mới là
      // lúc hàng thật sự vào kho.
      if (!lockedWarehouse.rows[0].active) {
        const error = new Error(`Kho ${lockedWarehouse.rows[0].code} đã ngừng dùng, không nhận hàng`);
        error.status = 422;
        error.code = 'WAREHOUSE_INACTIVE';
        throw error;
      }
      const lines = await client.query(
        `SELECT gl.*, l.unit_price, l.material_code, l.name_vi, l.unit, l.qty AS ordered_qty
           FROM goods_receipt_lines gl JOIN purchase_order_lines l ON l.id = gl.purchase_order_line_id
          WHERE gl.goods_receipt_id = $1`,
        [current.id],
      );
      const priorRows = await client.query(
        `SELECT gl.purchase_order_line_id, COALESCE(SUM(gl.qty_received), 0) AS qty
           FROM goods_receipt_lines gl
           JOIN goods_receipts g ON g.id = gl.goods_receipt_id
          WHERE g.purchase_order_id = $1 AND g.status = 'POSTED' AND g.id <> $2
          GROUP BY gl.purchase_order_line_id`,
        [current.purchase_order_id, current.id],
      );
      const priorByLine = new Map(priorRows.rows.map((row) => [Number(row.purchase_order_line_id), Number(row.qty)]));
      // Cộng gộp các dòng cùng PO line trong chính GRN này: dữ liệu có thể được
      // tạo trước khi bước kiểm lúc tạo được vá, và ghi sổ mới là chốt thật.
      const thisGrnByLine = new Map();
      for (const line of lines.rows) {
        const poLineId = Number(line.purchase_order_line_id);
        const entry = thisGrnByLine.get(poLineId)
          || { qtyMicros: 0, materialCode: line.material_code, orderedQty: Number(line.ordered_qty) };
        entry.qtyMicros += toMicros(line.qty_received);
        thisGrnByLine.set(poLineId, entry);
      }
      for (const [poLineId, entry] of thisGrnByLine) {
        const prior = priorByLine.get(poLineId) || 0;
        // Cùng luật với lúc tạo GRN: trần chỉ tính phần nhận thật
        // (qty_received), không cộng qty_rejected — xem lý do ở
        // poRouter.post('/:id/goods-receipts').
        const remainingMicros = toMicros(entry.orderedQty) - toMicros(prior);
        if (entry.qtyMicros > remainingMicros) {
          const error = new Error(
            `Nhận vượt khối lượng PO cho ${entry.materialCode}: đặt ${entry.orderedQty}, đã nhận ${prior}, nhận thêm ${entry.qtyMicros / 1e6}`,
          );
          error.status = 422;
          error.code = 'OVER_RECEIPT';
          throw error;
        }
      }
      for (const line of lines.rows) {
        if (Number(line.qty_received) <= 0) continue;
        await client.query(
          `INSERT INTO inventory_transactions
             (tenant_id, project_id, warehouse_id, material_code, name_vi, unit, txn_type, qty_delta, unit_cost, ref_type, ref_id, txn_date, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,'RECEIPT',$7,$8,'GRN',$9,$10,$11,$12)`,
          [req.user.tenant_id, current.project_id, current.warehouse_id, line.material_code, line.name_vi, line.unit,
            Number(line.qty_received), Number(line.unit_price), current.id, current.received_date,
            `Nhập kho theo ${current.code}`, req.user.id],
        );
      }
      const updated = await client.query(
        `UPDATE goods_receipts SET status = 'POSTED', posted_by = $1, posted_at = now()
          WHERE id = $2 AND tenant_id = $3 RETURNING *`,
        [req.user.id, current.id, req.user.tenant_id],
      );
      await recomputePoStatus(client, current.purchase_order_id, req.user.tenant_id);
      return updated.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

grnRouter.post('/:id/void', async (req, res) => {
  try {
    const current = await loadHeader(req, res, 'goods_receipts', 'Goods receipt');
    if (!current) return;
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return bad(res, 'reason required', 'REASON_REQUIRED');
    const check = checkTransition('goods_receipt', current.status, 'VOIDED');
    if (!check.ok) return res.status(422).json({ error: check.error, code: 'INVALID_TRANSITION' });
    const row = await withAudit(req, {
      action: 'VOID', resourceType: 'goods_receipt', resourceId: current.id,
      context: { project_id: current.project_id, purchase_order_id: current.purchase_order_id },
      before: { status: current.status }, after: { status: 'VOIDED' },
      note: `Huỷ biên nhận ${current.code}: ${reason}`,
    }, async (client) => {
      const locked = await client.query('SELECT * FROM goods_receipts WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [current.id, req.user.tenant_id]);
      if (!locked.rows[0] || locked.rows[0].status !== current.status) {
        const error = new Error('Bản ghi đã đổi trạng thái');
        error.status = 409;
        error.code = 'STALE_RECORD';
        throw error;
      }
      // Same order as POST: GRN → PO → warehouse. ISSUE uses this warehouse
      // lock too, so stock cannot be consumed between the balance and reversal.
      await client.query('SELECT id FROM purchase_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [current.purchase_order_id, req.user.tenant_id]);
      if (current.status === 'POSTED') {
        await client.query('SELECT id FROM warehouses WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [current.warehouse_id, req.user.tenant_id]);
        const lines = await client.query(
          `SELECT gl.*, l.material_code, l.name_vi, l.unit
             FROM goods_receipt_lines gl JOIN purchase_order_lines l ON l.id = gl.purchase_order_line_id
            WHERE gl.goods_receipt_id = $1`,
          [current.id],
        );
        // Không cho huỷ biên nhận nếu hàng đã được xuất: tồn kho sẽ âm mà không
        // còn chứng từ nào giải thích. Kiểm theo từng mã vật tư (một GRN có thể
        // có nhiều dòng cùng mã).
        const reversal = new Map();
        for (const line of lines.rows) {
          if (Number(line.qty_received) <= 0) continue;
          const code = line.material_code;
          reversal.set(code, (reversal.get(code) || 0) + toMicros(line.qty_received));
        }
        for (const [code, qtyMicros] of reversal) {
          const balance = await client.query(
            `SELECT COALESCE(SUM(qty_delta), 0) AS qty FROM inventory_transactions
              WHERE tenant_id = $1 AND project_id = $2 AND warehouse_id = $3 AND material_code = $4`,
            [req.user.tenant_id, current.project_id, current.warehouse_id, code],
          );
          const onHand = Number(balance.rows[0].qty);
          if (toMicros(onHand) - qtyMicros < 0) {
            const error = new Error(`Không thể huỷ ${current.code}: ${code} đã xuất kho, tồn còn ${onHand}`);
            error.status = 422;
            error.code = 'GRN_STOCK_CONSUMED';
            throw error;
          }
        }
        for (const line of lines.rows) {
          if (Number(line.qty_received) <= 0) continue;
          await client.query(
            `INSERT INTO inventory_transactions
               (tenant_id, project_id, warehouse_id, material_code, name_vi, unit, txn_type, qty_delta, ref_type, ref_id, txn_date, note, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,'ADJUSTMENT',$7,'GRN_VOID',$8,$9,$10,$11)`,
            [req.user.tenant_id, current.project_id, current.warehouse_id, line.material_code, line.name_vi, line.unit,
              -Number(line.qty_received), current.id, current.received_date,
              `Đảo kho do huỷ ${current.code}: ${reason}`, req.user.id],
          );
        }
      }
      const updated = await client.query(
        `UPDATE goods_receipts SET status = 'VOIDED', voided_by = $1, voided_at = now()
          WHERE id = $2 AND tenant_id = $3 RETURNING *`,
        [req.user.id, current.id, req.user.tenant_id],
      );
      await recomputePoStatus(client, current.purchase_order_id, req.user.tenant_id);
      return updated.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── Warehouse resource ──────────────────────────────────────────────────────
const warehouseRouter = Router();
warehouseRouter.use(requireAuth);
warehouseRouter.use('/:id', requireNumericId);
warehouseRouter.use('/:id', requireResourceProject({ table: 'warehouses' }));
warehouseRouter.use(permissionMiddleware);

warehouseRouter.patch('/:id', async (req, res) => {
  try {
    const db = getDb();
    const current = await db.prepare('SELECT * FROM warehouses WHERE id = ? AND tenant_id = ?')
      .getAsync(intParam(req.params.id, { name: 'id' }), req.user.tenant_id);
    if (!current) return res.status(404).json({ error: 'Warehouse not found' });
    const b = req.body || {};
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 1}`); params.push(value); };
    if (b.name_vi !== undefined) {
      if (!String(b.name_vi).trim()) return bad(res, 'name_vi cannot be empty', 'NAME_REQUIRED');
      set('name_vi', String(b.name_vi).trim());
    }
    if (b.type !== undefined) {
      if (!['CENTRAL', 'SITE', 'SUB'].includes(b.type)) return bad(res, 'invalid warehouse type');
      set('type', b.type);
    }
    if (b.active !== undefined) {
      const active = booleanInput(b.active);
      if (active === null) return bad(res, 'active must be a boolean', 'ACTIVE_INVALID');
      set('active', active);
    }
    if (fields.length === 0) return bad(res, 'no updatable fields');
    params.push(current.id, req.user.tenant_id);
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'warehouse', resourceId: current.id,
      context: { project_id: current.project_id },
      before: { name_vi: current.name_vi, type: current.type, active: current.active },
      after: b,
      note: `Sửa kho ${current.code}`,
    }, async (client) => {
      const updated = await client.query(
        `UPDATE warehouses SET ${fields.join(', ')} WHERE id = $${params.length - 1} AND tenant_id = $${params.length} RETURNING *`,
        params,
      );
      return updated.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

export { mrRouter, poRouter, grnRouter, warehouseRouter };
