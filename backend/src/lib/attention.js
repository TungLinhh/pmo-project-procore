// One overdue collector for the Attention screen and the daily digest. Every
// row has a destination, so an alert always leads to an action.
import { getDb } from '../db/index.js';

const rank = (daysLate, highAfter, mediumAfter = 3) =>
  daysLate >= highAfter ? 'HIGH' : daysLate >= mediumAfter ? 'MED' : 'LOW';
const daysLate = (value) => Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86400000));
const dateOnly = (value) => {
  if (value == null) return null;
  if (value instanceof Date) {
    const pad = (part) => String(part).padStart(2, '0');
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  }
  return String(value).slice(0, 10);
};

const GROUPS = {
  schedule: {
    title: 'Tiến độ quá hạn', href: (pid) => `/hq/progress?project=${pid}`, highAfter: 14,
    from: 'construction_schedule_items s', due: 's.plan_end_date',
    // T12: date-only + chuẩn hoá scale như progress-presentation.isOverdueSchedule
    // (SQL mirror: chuỗi YYYY-MM-DD so sánh tương đương; >1 nghĩa là 0..100).
    where: "s.project_id = ? AND s.plan_end_date < CURRENT_DATE AND CASE WHEN s.progress_pct > 1 THEN s.progress_pct/100 ELSE COALESCE(s.progress_pct, 0) END < 1 AND COALESCE(s.status, '') != 'DONE'",
    search: "CAST(s.id AS TEXT) || ' ' || COALESCE(s.name_vi, '') || ' ' || COALESCE(s.name_en, '')",
    select: 's.id, s.id::text AS code, COALESCE(s.name_vi, s.name_en, s.id::text) AS label, s.plan_end_date AS due_date',
    order: 's.plan_end_date, s.id',
    itemHref: (pid, row) => `/hq/progress?project=${pid}&focus=${row.id}`,
  },
  shop: {
    // Pha 9: UI shop đã nghỉ hưu — hàng chờ đọc thẳng `submittals` v2. Mốc 3
    // ngày tính từ lúc trình bản sửa, không dùng cột `bql_l1..5` legacy.
    title: 'Hồ sơ chờ duyệt quá 3 ngày', href: (pid) => `/hq/submittals?project=${pid}`, highAfter: 7,
    from: 'submittals s', due: 'COALESCE(s.submitted_at, s.created_at)::date',
    where: "s.project_id = ? AND s.status IN ('SUBMITTED','REVIEWING') AND COALESCE(s.submitted_at, s.created_at)::date < CURRENT_DATE - 3",
    search: "CAST(s.id AS TEXT) || ' ' || COALESCE(s.code, '') || ' ' || COALESCE(s.title_vi, '') || ' ' || COALESCE(s.title_en, '')",
    select: "s.id, s.code, COALESCE(s.title_vi, s.title_en, s.code) AS label, COALESCE(s.submitted_at, s.created_at)::date AS due_date",
    order: 'COALESCE(s.submitted_at, s.created_at)::date, s.id',
    itemHref: (pid, row) => `/hq/submittals?project=${pid}&submittal=${row.id}`,
  },
  material: {
    // Mua hàng v2: PO đã phát hành, quá ngày giao mà còn dòng chưa nhận đủ.
    // Dòng đã nhận một phần vẫn quá hạn cho tới khi đủ — không đánh dấu xong sớm.
    title: 'PO quá hạn giao', href: (pid) => `/hq/procurement?project=${pid}`, highAfter: 7,
    from: 'purchase_orders p', due: 'p.expected_date',
    where: "p.project_id = ? AND p.status IN ('ISSUED','PARTIALLY_RECEIVED') AND p.expected_date IS NOT NULL AND p.expected_date < CURRENT_DATE AND EXISTS (SELECT 1 FROM purchase_order_lines l WHERE l.purchase_order_id = p.id AND COALESCE((SELECT SUM(g.qty_received) FROM goods_receipt_lines g JOIN goods_receipts gr ON gr.id = g.goods_receipt_id WHERE g.purchase_order_line_id = l.id AND gr.status = 'POSTED'), 0) < l.qty)",
    search: "CAST(p.id AS TEXT) || ' ' || COALESCE(p.code, '')",
    select: 'p.id, p.code, p.code AS label, p.expected_date AS due_date',
    order: 'p.expected_date, p.id',
    itemHref: (pid, row) => `/hq/procurement?project=${pid}&po=${row.id}`,
  },
  payment: {
    title: 'Thanh toán quá hạn', href: (pid) => `/hq/payment?project=${pid}`, highAfter: 14,
    from: 'payment_requests pr JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id', due: 'pr.due_date',
    where: "c.project_id = ? AND pr.due_date < CURRENT_DATE AND pr.status NOT IN ('PAID', 'REJECTED')",
    search: "CAST(pr.id AS TEXT) || ' ' || COALESCE(pr.request_no, '')",
    select: 'pr.id, pr.request_no AS code, pr.amount, pr.due_date, pr.due_date AS due_date',
    order: 'pr.due_date, pr.id',
    itemHref: (pid) => `/hq/payment?project=${pid}`,
  },
};

const countQuery = (db, config, projectId) => db.prepare(
  `SELECT count(*)::int AS c FROM ${config.from} WHERE ${config.where}`
).getAsync(projectId).then((row) => Number(row?.c || 0));

function filteredWhere(config, { search, priority, minLateDays }) {
  const clauses = [config.where];
  const params = [];
  if (search) {
    clauses.push(`${config.search} ILIKE ?`);
    params.push(`%${search}%`);
  }
  if (minLateDays) {
    clauses.push(`CURRENT_DATE - ${config.due} >= ?`);
    params.push(minLateDays);
  }
  if (priority) {
    clauses.push(`CASE WHEN CURRENT_DATE - ${config.due} >= ${config.highAfter} THEN 'HIGH' WHEN CURRENT_DATE - ${config.due} >= 3 THEN 'MED' ELSE 'LOW' END = ?`);
    params.push(priority);
  }
  return { sql: clauses.join(' AND '), params };
}

export async function collectAttention(projectId, itemLimit = 5, paging = null) {
  const db = getDb();
  const pid = Number(projectId);
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('project_id required');
  const selectedGroup = paging?.group && GROUPS[paging.group] ? paging.group : null;
  const limit = paging
    ? Math.min(Math.max(Number(paging.limit) || 25, 1), 100)
    : Math.min(Math.max(Number(itemLimit) || 5, 1), 20);
  const offset = paging ? Math.max(Number(paging.offset) || 0, 0) : 0;
  const filters = {
    search: String(paging?.search || '').trim().slice(0, 120),
    priority: ['HIGH', 'MED', 'LOW'].includes(paging?.priority) ? paging.priority : '',
    minLateDays: Math.min(Math.max(Number.parseInt(paging?.minLateDays, 10) || 0, 0), 3650),
  };

  const entries = await Promise.all(Object.entries(GROUPS).map(async ([key, config]) => {
    const count = await countQuery(db, config, pid);
    if (selectedGroup && key !== selectedGroup) return [key, { count, rows: [], filteredTotal: count }];
    const selected = selectedGroup === key;
    const { sql, params } = selected ? filteredWhere(config, filters) : { sql: config.where, params: [] };
    const filteredTotal = selected
      ? Number((await db.prepare(`SELECT count(*)::int AS c FROM ${config.from} WHERE ${sql}`).getAsync(pid, ...params))?.c || 0)
      : count;
    const rowParams = [pid, ...params, limit, selected ? offset : 0];
    const rows = await db.prepare(`SELECT ${config.select} FROM ${config.from} WHERE ${sql} ORDER BY ${config.order} LIMIT ? OFFSET ?`).allAsync(...rowParams);
    return [key, { count, rows, filteredTotal }];
  }));
  const groupResults = Object.fromEntries(entries);
  const groups = Object.entries(GROUPS).map(([key, config]) => {
    const { count, rows, filteredTotal } = groupResults[key];
    return {
      key, title: config.title, count, href: config.href(pid),
      items: rows.map((row) => {
        const late = daysLate(row.due_date);
        const base = {
          id: row.id, code: String(row.code || row.id), label: String(row.label || row.code || row.id),
          due_date: dateOnly(row.due_date), href: config.itemHref(pid, row),
          days_late: late, priority: rank(late, config.highAfter), owner_user_id: null,
        };
        return key === 'payment' ? {
          ...base, amount: Number(row.amount), due: base.due_date,
          label: `${Number(row.amount).toLocaleString('vi-VN')} VND · hạn ${base.due_date}`,
        } : base;
      }),
      ...(selectedGroup === key ? {
        page: { limit, offset, total: filteredTotal, page: Math.floor(offset / limit) + 1, page_count: Math.ceil(filteredTotal / limit) },
      } : {}),
    };
  });
  return {
    project_id: pid,
    total: groups.reduce((sum, group) => sum + group.count, 0),
    ...(selectedGroup ? {
      page: {
        group: selectedGroup, limit, offset, total: groupResults[selectedGroup].filteredTotal,
        page: Math.floor(offset / limit) + 1,
        page_count: Math.ceil(groupResults[selectedGroup].filteredTotal / limit),
      },
    } : {}),
    groups,
  };
}
