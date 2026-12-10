// Lead time thật PO → GRN: từ ngày phát hành PO đến ngày kho nhận **đủ** một
// dòng PO, cộng dồn các GRN `POSTED` theo thứ tự nhận.
//
// Vì sao không dùng `expected_date`: đó là kế hoạch, không phải thời gian giao
// thật. `expected_date` vẫn giữ cho cảnh báo `PO_OVERDUE` cũ; module này chỉ đo
// và không ghi đè kế hoạch của PO mới.
//
// Quy tắc:
//   · Chỉ GRN `POSTED` hiện tại mới tính. GRN `DRAFT` chưa vào kho; GRN đã
//     `VOIDED` bị loại kể cả khi từng `POSTED` (đọc trạng thái hiện tại).
//   · Một dòng PO nhận nhiều đợt: cộng dồn theo `received_date, grn id`; lead
//     time là ngày tổng đầu tiên đạt `purchase_order_lines.qty`.
//   · Nhận một phần chưa đủ ⇒ `pending_lines`; không lấy 0, không nội suy.
//   · `pending_lines` chỉ đếm dòng còn có thể nhận: PO `ISSUED`/
//     `PARTIALLY_RECEIVED`. PO `CLOSED` (hoặc `RECEIVED`) không nhận thêm được,
//     nên dòng chưa đủ của nó không phải "đang chờ giao" — nhưng dòng đã nhận đủ
//     vẫn được đo (số liệu lịch sử không biến mất khi đóng đơn).
//   · Ngày phát hành là NGÀY NGHIỆP VỤ ở múi giờ Việt Nam, không phải ngày UTC
//     của server: `issued_at::date` trên server UTC lùi một ngày với PO phát
//     hành sau 17:00 giờ VN.
//   · Số lượng là `NUMERIC`, driver trả float: cộng dồn bằng `toMicros`, không
//     so float thô (0.1 + 0.7 < 0.8 trong IEEE-754).
//   · Nhận trước ngày phát hành (dữ liệu sai) không được kéo `avg_days` âm:
//     dòng đó vào `negative_lines`, không vào trung bình.
//   · Không có dòng nào đo được ⇒ `avg_days = null` (không phải 0).

import { getDb } from '../db/index.js';
import { toMicros } from './num.js';

const DAY_MS = 86400000;
const pad = (n) => String(n).padStart(2, '0');
// Trạng thái PO còn được giao hàng (cùng điều kiện với grnRouter.post('/post')).
const RECEIVABLE_STATUSES = new Set(['ISSUED', 'PARTIALLY_RECEIVED']);

// Cột `date` của pg về `Date` ở nửa đêm giờ địa phương. Format từ thành phần
// local, không `toISOString()` (múi giờ dương sẽ lệch một ngày).
export function dayKey(value) {
  if (value == null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const text = String(value).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function dayNumber(key) {
  const [year, month, day] = key.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

// Số ngày lịch giữa hai mốc; `null` khi một mốc thiếu/không đọc được.
export function daysBetween(from, to) {
  const a = dayKey(from);
  const b = dayKey(to);
  if (!a || !b) return null;
  return dayNumber(b) - dayNumber(a);
}

// Một chữ số thập phân; số chia hết vẫn là số nguyên khi serialize JSON.
export function roundDays(value) {
  return Math.round(Number(value) * 10) / 10;
}

const empty = () => ({ avg_days: null, measured_lines: 0, pending_lines: 0, negative_lines: 0, by_vendor: [] });

/**
 * Hàm thuần: `poLines` là dòng PO
 * ({ id, qty, po_status, vendor_id, vendor_name, start_date }),
 * `receipts` là dòng GRN đã `POSTED` ({ po_line_id, grn_id, id, received_date, qty }).
 */
export function aggregateLeadTime(poLines = [], receipts = []) {
  const lines = new Map();
  for (const row of poLines) {
    lines.set(Number(row.id), {
      id: Number(row.id),
      qty: Number(row.qty) || 0,
      qtyMicros: toMicros(row.qty),
      vendor_id: row.vendor_id == null ? null : Number(row.vendor_id),
      vendor_name: row.vendor_name || null,
      start_date: row.start_date,
      can_receive: row.po_status == null || RECEIVABLE_STATUSES.has(String(row.po_status)),
      received: 0,
      receivedMicros: 0,
      done: false,
    });
  }
  const ordered = [...receipts].sort((a, b) => {
    const ka = dayKey(a.received_date) || '';
    const kb = dayKey(b.received_date) || '';
    if (ka !== kb) return ka < kb ? -1 : 1;
    const ga = Number(a.grn_id) || 0;
    const gb = Number(b.grn_id) || 0;
    if (ga !== gb) return ga - gb;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
  const measured = [];
  let negative = 0;
  for (const receipt of ordered) {
    const line = lines.get(Number(receipt.po_line_id));
    if (!line || line.done) continue;
    line.received += Number(receipt.qty) || 0;
    // Cộng dồn bằng micros: 0.1 + 0.7 ra 0.7999999999999999 trong IEEE-754 và
    // dòng 0.8 sẽ không bao giờ "đủ". Micros là thang nguyên duy nhất ở repo.
    line.receivedMicros += toMicros(receipt.qty);
    if (line.receivedMicros >= line.qtyMicros) {
      line.done = true;
      const days = daysBetween(line.start_date, receipt.received_date);
      if (days !== null && days < 0) negative += 1;
      else if (days !== null) measured.push({ ...line, days });
    }
  }
  const pending = [...lines.values()].filter((line) => !line.done && line.can_receive).length;
  if (!measured.length) {
    return { ...empty(), pending_lines: pending, negative_lines: negative };
  }

  const avg = (values) => roundDays(values.reduce((sum, n) => sum + n, 0) / values.length);
  const vendors = new Map();
  for (const row of measured) {
    const key = row.vendor_id ?? 'none';
    if (!vendors.has(key)) {
      vendors.set(key, { vendor_id: row.vendor_id, name: row.vendor_name, days: [] });
    }
    vendors.get(key).days.push(row.days);
  }
  return {
    avg_days: avg(measured.map((row) => row.days)),
    measured_lines: measured.length,
    pending_lines: pending,
    negative_lines: negative,
    by_vendor: [...vendors.values()].map((vendor) => ({
      vendor_id: vendor.vendor_id,
      name: vendor.name,
      avg_days: avg(vendor.days),
      lines: vendor.days.length,
    })),
  };
}

/**
 * Đọc DB rồi tổng hợp lead time của một dự án.
 * @param {number} projectId
 * @param {{ db?: object, tenantId?: number|null }} [opts]
 */
export async function summarizeLeadTime(projectId, { db = getDb(), tenantId = null } = {}) {
  const pid = Number(projectId);
  if (!Number.isInteger(pid) || pid <= 0) return empty();
  const params = [pid];
  let tenantClause = '';
  if (tenantId != null) {
    tenantClause = ' AND po.tenant_id = ?';
    params.push(Number(tenantId));
  }
  const poLines = await db.prepare(
    // DRAFT chưa phát hành nên không có lead time để đo; CANCELLED sẽ không bao
    // giờ nhận. CLOSED vẫn vào để đo dòng đã nhận đủ, nhưng `po_status` giúp
    // aggregateLeadTime không đếm dòng chưa nhận của nó là "đang chờ".
    `SELECT pol.id, pol.qty, po.status AS po_status, po.vendor_id, v.name AS vendor_name,
            COALESCE((po.issued_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, po.order_date) AS start_date
       FROM purchase_order_lines pol
       JOIN purchase_orders po ON po.id = pol.purchase_order_id
       JOIN vendors v ON v.id = po.vendor_id
      WHERE po.project_id = ?${tenantClause}
        AND po.status <> 'DRAFT' AND po.status <> 'CANCELLED'
      ORDER BY pol.id`,
  ).allAsync(...params);
  const receipts = await db.prepare(
    `SELECT gl.purchase_order_line_id AS po_line_id, g.id AS grn_id, gl.id,
            g.received_date, gl.qty_received AS qty
       FROM goods_receipt_lines gl
       JOIN goods_receipts g ON g.id = gl.goods_receipt_id
       JOIN purchase_order_lines pol ON pol.id = gl.purchase_order_line_id
       JOIN purchase_orders po ON po.id = pol.purchase_order_id
      WHERE g.status = 'POSTED' AND po.project_id = ?${tenantClause}
      ORDER BY g.received_date, g.id, gl.id`,
  ).allAsync(...params);
  return aggregateLeadTime(poLines, receipts);
}
