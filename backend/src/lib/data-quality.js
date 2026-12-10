// Việc cần xử lý theo dự án — một chỗ gom các lỗ hổng dữ liệu mà người dùng
// phải sửa trước khi tin được dashboard.
//
// Vì sao không dùng lại `control-v2.data_quality`: danh sách đó chỉ có mã + số
// lượng (dùng cho cảnh báo trên dashboard). Màn "Chất lượng dữ liệu" cần thêm
// **dòng cụ thể** và **deep-link** để người dùng bấm một cái là tới đúng hồ sơ.
//
// Quy tắc:
//   · Chỉ đọc bảng v2. Bảng legacy còn dữ liệu chưa chuyển thì không tính vào
//     đây — nếu tính, người dùng sửa ở màn mới mà con số không giảm.
//   · Không đoán: thiếu đơn giá/khối lượng là một dòng riêng, không gộp thành
//     "BOQ lỗi" chung.
//   · Mỗi nhóm trả `count` toàn dự án và `items` giới hạn (mặc định 5) — UI
//     hiển thị "còn n việc khác" thay vì tải hết.
//
// Hàm chỉ đọc. Mọi truy vấn khoá `tenant_id` + `project_id`; RLS là lớp hai.

import { getDb } from '../db/index.js';
import { BUSINESS_TODAY_SQL } from './dates.js';

const DAY = 86400000;

const toInt = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

function todayLocal() {
  const now = new Date();
  const pad = (part) => String(part).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function daysLate(dueDate) {
  if (!dueDate) return 0;
  const text = String(dueDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return 0;
  const due = new Date(`${text}T00:00:00`);
  const today = new Date(`${todayLocal()}T00:00:00`);
  if (!Number.isFinite(due.getTime())) return 0;
  return Math.max(0, Math.floor((today - due) / DAY));
}

const SEVERITY_RANK = { HIGH: 0, MED: 1, LOW: 2 };
function priority(days, highAfter = 7, mediumAfter = 3) {
  if (days >= highAfter) return 'HIGH';
  if (days >= mediumAfter) return 'MED';
  return 'LOW';
}

// `count(*) OVER ()` trả tổng trước LIMIT, nên một câu cho cả tổng lẫn trang.
// Giới hạn mặc định 5 dòng/nhóm: đây là danh sách "việc cần xử lý", không phải
// màn danh mục đầy đủ.
async function rowsWithTotal(db, sql, params, limit) {
  const rows = await db.prepare(`${sql} LIMIT ?`).allAsync(...params, limit);
  return { total: rows.length ? toInt(rows[0].__total) : 0, rows };
}

const definitions = [
  {
    key: 'boq_missing_price',
    code: 'BOQ_MISSING_PRICE',
    // Thiếu đơn giá làm mọi rollup theo VALUE không tính được.
    severity: 'HIGH',
    href: (pid) => `/hq/construction?project=${pid}`,
    itemHref: (pid, row) => `/hq/construction?project=${pid}&boq=${row.id}`,
    // `label` KHÔNG lặp lại `code`: màn hình đã in mã riêng, nên bản cũ cho ra
    // "UX-PO-02 UX-PO-02" khi dòng không có mô tả. Không có mô tả ⇒ để rỗng.
    query: `SELECT b.id, b.code, COALESCE(b.description_vi, '') AS label,
                   NULL::text AS due_date, count(*) OVER ()::int AS __total
              FROM boq_items b
             WHERE b.tenant_id = ? AND b.project_id = ?
               AND (b.unit_rate IS NULL OR b.unit_rate <= 0)
             ORDER BY b.code, b.id`,
    params: (tenantId, pid) => [tenantId, pid],
  },
  {
    key: 'boq_missing_qty',
    code: 'BOQ_MISSING_QTY',
    severity: 'HIGH',
    href: (pid) => `/hq/construction?project=${pid}`,
    itemHref: (pid, row) => `/hq/construction?project=${pid}&boq=${row.id}`,
    query: `SELECT b.id, b.code, COALESCE(b.description_vi, '') AS label,
                   NULL::text AS due_date, count(*) OVER ()::int AS __total
              FROM boq_items b
             WHERE b.tenant_id = ? AND b.project_id = ?
               AND (b.contract_qty IS NULL OR b.contract_qty <= 0)
             ORDER BY b.code, b.id`,
    params: (tenantId, pid) => [tenantId, pid],
  },
  {
    key: 'progress_unverified',
    code: 'PROGRESS_UNVERIFIED',
    severity: 'MED',
    href: (pid) => `/hq/construction?project=${pid}`,
    itemHref: (pid, row) => `/hq/construction?project=${pid}&entry=${row.id}`,
    query: `SELECT p.id, 'PE-' || p.id AS code,
                   COALESCE(b.description_vi, '') AS label,
                   to_char(p.entry_date, 'YYYY-MM-DD') AS due_date, p.status,
                   count(*) OVER ()::int AS __total
              FROM progress_entries p
              JOIN boq_items b ON b.id = p.boq_item_id
             WHERE p.tenant_id = ? AND p.project_id = ?
               AND p.status IN ('DRAFT', 'SUBMITTED', 'REJECTED')
             ORDER BY p.entry_date, p.id`,
    params: (tenantId, pid) => [tenantId, pid],
  },
  {
    key: 'submittal_overdue',
    code: 'SUBMITTAL_OVERDUE',
    severity: 'HIGH',
    href: (pid) => `/hq/submittals?project=${pid}`,
    itemHref: (pid, row) => `/hq/submittals?project=${pid}&submittal=${row.id}`,
    query: `SELECT s.id, s.code, COALESCE(s.title_vi, s.title_en, s.code) AS label,
                   to_char(s.submitted_at + interval '14 days', 'YYYY-MM-DD') AS due_date,
                   s.status, count(*) OVER ()::int AS __total
              FROM submittals s
             WHERE s.tenant_id = ? AND s.project_id = ?
               AND s.status IN ('SUBMITTED', 'REVIEWING')
               AND s.submitted_at IS NOT NULL
               AND s.submitted_at < now() - interval '14 days'
             ORDER BY s.submitted_at, s.id`,
    params: (tenantId, pid) => [tenantId, pid],
  },
  {
    key: 'po_overdue',
    code: 'PO_OVERDUE',
    severity: 'HIGH',
    href: (pid) => `/hq/procurement?project=${pid}`,
    itemHref: (pid, row) => `/hq/procurement?project=${pid}&po=${row.id}`,
    // Một PO chỉ vào danh sách khi còn ít nhất một dòng chưa nhận đủ. Hàng đã
    // nhận một phần vẫn tính là quá hạn cho tới khi đủ.
    query: `WITH lines AS (
              SELECT po.id, po.code, po.expected_date, pol.id AS line_id, pol.qty,
                     COALESCE(SUM(grl.qty_received) FILTER (WHERE gr.status = 'POSTED'), 0) AS received
                FROM purchase_orders po
                JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
                LEFT JOIN goods_receipt_lines grl ON grl.purchase_order_line_id = pol.id
                LEFT JOIN goods_receipts gr ON gr.id = grl.goods_receipt_id
               WHERE po.tenant_id = ? AND po.project_id = ?
                 AND po.status IN ('ISSUED', 'PARTIALLY_RECEIVED')
                 AND po.expected_date IS NOT NULL
                 AND po.expected_date < ${BUSINESS_TODAY_SQL}
               GROUP BY po.id, po.code, po.expected_date, pol.id, pol.qty
            ), late AS (
              SELECT id, code, expected_date, count(*)::int AS late_lines
                FROM lines WHERE received < qty
               GROUP BY id, code, expected_date
            )
            SELECT id, code, '' AS label,
                   to_char(expected_date, 'YYYY-MM-DD') AS due_date,
                   late_lines, count(*) OVER ()::int AS __total
              FROM late
             ORDER BY expected_date, id`,
    params: (tenantId, pid) => [tenantId, pid],
  },
  {
    key: 'ncr_overdue',
    code: 'NCR_OVERDUE',
    severity: 'HIGH',
    href: (pid) => `/hq/quality?project=${pid}`,
    itemHref: (pid, row) => `/hq/quality?project=${pid}&ncr=${row.id}`,
    query: `SELECT n.id, n.code, COALESCE(n.title_vi, n.code) AS label,
                   to_char(n.due_date, 'YYYY-MM-DD') AS due_date, n.status,
                   count(*) OVER ()::int AS __total
              FROM ncrs n
             WHERE n.tenant_id = ? AND n.project_id = ?
               AND n.status IN ('OPEN', 'ACTION', 'VERIFY')
               AND n.due_date IS NOT NULL
               AND n.due_date < ${BUSINESS_TODAY_SQL}
             ORDER BY n.due_date, n.id`,
    params: (tenantId, pid) => [tenantId, pid],
  },
  {
    key: 'failed_inspection_no_ncr',
    code: 'FAILED_INSPECTION_NO_NCR',
    severity: 'HIGH',
    href: (pid) => `/hq/quality?project=${pid}`,
    itemHref: (pid, row) => `/hq/quality?project=${pid}&inspection=${row.id}`,
    // Nghiệm thu FAILED mà chưa lập NCR là lỗ hổng hồ sơ, không phải việc
    // "sắp tới hạn". Ngày nghiệm thu chỉ để sắp xếp/giải thích.
    query: `SELECT q.id, q.code, COALESCE(q.title_vi, q.code) AS label,
                   to_char(q.inspected_at, 'YYYY-MM-DD') AS due_date,
                   count(*) OVER ()::int AS __total
              FROM qa_inspections q
             WHERE q.tenant_id = ? AND q.project_id = ?
               AND q.status = 'FAILED'
               AND NOT EXISTS (SELECT 1 FROM ncrs n WHERE n.inspection_id = q.id AND n.status <> 'VOID')
             ORDER BY q.inspected_at DESC NULLS LAST, q.id`,
    params: (tenantId, pid) => [tenantId, pid],
  },
];

/**
 * @param {number} tenantId
 * @param {number} projectId
 * @param {{limit?: number|string}} [options]
 */
export async function collectDataQuality(tenantId, projectId, options = {}) {
  const db = getDb();
  const pid = Number(projectId);
  const tid = Number(tenantId);
  const limit = Math.min(Math.max(Number(options.limit) || 5, 1), 50);

  const groups = [];
  for (const def of definitions) {
    const { total, rows } = await rowsWithTotal(
      db, def.query, def.params(tid, pid), limit,
    );
    if (!total) continue;
    const items = rows.map((row) => {
      const days = daysLate(row.due_date);
      // Dòng đã quá hạn: trễ 7 ngày = HIGH, trễ 1–6 ngày = MED, đúng hạn = LOW.
      const severity = row.due_date == null ? def.severity : priority(days, 7, 1);
      return {
        id: row.id,
        code: String(row.code || row.id),
        label: String(row.label || row.code || row.id),
        status: row.status || null,
        due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
        days_late: days,
        severity,
        href: def.itemHref(pid, row),
      };
    });
    const severity = items.reduce(
      (worst, item) => (SEVERITY_RANK[item.severity] < SEVERITY_RANK[worst] ? item.severity : worst),
      def.severity,
    );
    groups.push({
      key: def.key,
      code: def.code,
      count: total,
      severity,
      href: def.href(pid),
      items,
    });
  }

  return {
    project_id: pid,
    as_of: todayLocal(),
    total: groups.reduce((sum, group) => sum + group.count, 0),
    groups,
  };
}
