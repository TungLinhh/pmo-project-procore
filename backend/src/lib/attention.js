// One overdue collector for the Attention screen and the daily digest. Every
// row has a destination, so an alert always leads to an action.
//
// Nguồn của mỗi nhóm do `lib/source-of-truth.js` quyết định theo MIỀN: tiến độ
// (activities v2 | construction_schedule_items legacy), shop submittal
// (submittals v2 | shop_drawings legacy), mua hàng (PO/GRN v2 | materials
// legacy). Nhờ vậy `attention.schedule` và `health.overdue_items` đếm cùng một
// tập dòng, không màn nào tự chọn bảng.
import { getDb } from '../db/index.js';
import { dateOnly, BUSINESS_TODAY_SQL } from './dates.js';
import { classifySubmittal, readProgressActivities, readProcurementLines, readShopSubmittals } from './source-of-truth.js';

const rank = (daysLate, highAfter, mediumAfter = 3) =>
  daysLate >= highAfter ? 'HIGH' : daysLate >= mediumAfter ? 'MED' : 'LOW';
const daysLate = (value) => (value == null ? 0 : Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86400000)));

const GROUPS = {
  schedule: {
    title: 'Tiến độ quá hạn', href: (pid) => `/hq/progress?project=${pid}`, highAfter: 14,
    itemHref: (pid, row) => `/hq/progress?project=${pid}&focus=${row.id}`,
  },
  shop: {
    // Pha 9: UI shop đã nghỉ hưu. Hàng chờ đọc submittals v2 khi miền shop là v2,
    // còn shop_drawings legacy khi chưa có. Mốc 3 ngày giữ như cũ.
    title: 'Hồ sơ chờ duyệt quá 3 ngày', href: (pid) => `/hq/submittals?project=${pid}`, highAfter: 7,
    itemHref: (pid, row) => `/hq/submittals?project=${pid}&submittal=${row.id}`,
  },
  material: {
    // Mua hàng: PO đã phát hành quá ngày giao mà còn dòng chưa nhận đủ; dự án
    // legacy thì là vật tư chậm (cùng định nghĩa với health).
    title: 'PO quá hạn giao', href: (pid) => `/hq/procurement?project=${pid}`, highAfter: 7,
    itemHref: (pid, row) => `/hq/procurement?project=${pid}${row.purchase_order_id ? `&po=${row.purchase_order_id}` : ''}`,
  },
  payment: {
    title: 'Thanh toán quá hạn', href: (pid) => `/hq/payment?project=${pid}`, highAfter: 14,
    itemHref: (pid) => `/hq/payment?project=${pid}`,
  },
};

const normLabel = (row, ...fields) => String(fields.map((f) => row[f]).find((v) => v != null && v !== '') ?? row.id);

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

  const [progressRows, shopRows, procurementRows, paymentRows] = await Promise.all([
    readProgressActivities(pid, db),
    readShopSubmittals(pid, db),
    readProcurementLines(pid, db),
    db.prepare(
      `SELECT pr.id, pr.request_no AS code, pr.amount, pr.due_date
         FROM payment_requests pr
         JOIN invoices i ON i.id = pr.invoice_id
         JOIN contracts c ON c.id = i.contract_id
        WHERE c.project_id = ? AND pr.due_date < ${BUSINESS_TODAY_SQL} AND pr.status <> 'PAID'
        ORDER BY pr.due_date, pr.id`
    ).allAsync(pid),
  ]);

  const rawRows = {
    schedule: progressRows.filter((r) => r.is_overdue).map((r) => ({
      id: r.id, code: r.code || r.id, label: normLabel(r, 'name'), due_date: r.planned_end,
    })),
    shop: shopRows
      .filter((r) => classifySubmittal(r, { reviewDays: 3 }).isOverdue)
      .map((r) => ({ id: r.id, code: r.code, label: normLabel(r, 'title'), due_date: r.due_date ?? r.submitted_at ?? r.created_at })),
    material: procurementRows.filter((r) => r.is_overdue).map((r) => ({
      id: r.id, purchase_order_id: r.purchase_order_id ?? null,
      code: r.code, label: normLabel(r, 'name'), due_date: r.expected_date,
    })),
    payment: paymentRows.map((r) => ({
      id: r.id, code: r.code, amount: Number(r.amount), due_date: r.due_date,
    })),
  };

  const filterRows = (rows, config) => rows.filter((row) => {
    const late = daysLate(row.due_date);
    if (filters.search) {
      const haystack = `${row.id} ${row.code ?? ''} ${row.label ?? ''}`.toLowerCase();
      if (!haystack.includes(filters.search.toLowerCase())) return false;
    }
    if (filters.minLateDays && late < filters.minLateDays) return false;
    if (filters.priority && rank(late, config.highAfter) !== filters.priority) return false;
    return true;
  });

  const groups = [];
  const pageOf = {};
  for (const [key, config] of Object.entries(GROUPS)) {
    const all = rawRows[key];
    const count = all.length;
    const selected = selectedGroup === key;
    const filtered = selected ? filterRows(all, config) : all;
    const rows = selectedGroup && !selected
      ? []
      : filtered.slice(selected ? offset : 0, (selected ? offset : 0) + limit);
    if (selected) {
      pageOf[key] = {
        limit, offset, total: filtered.length,
        page: Math.floor(offset / limit) + 1,
        page_count: Math.ceil(filtered.length / limit),
      };
    }
    groups.push({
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
          // Số tiền để UI tự định dạng theo ngôn ngữ; không nhét ngày ISO thô
          // và chữ Việt vào label (trước đây EN vẫn đọc "hạn 2026-12-05").
          label: `${Number(row.amount).toLocaleString('vi-VN')} VND`,
        } : base;
      }),
      ...(selected ? { page: pageOf[key] } : {}),
    });
  }

  return {
    project_id: pid,
    total: groups.reduce((sum, group) => sum + group.count, 0),
    ...(selectedGroup ? { page: { group: selectedGroup, ...pageOf[selectedGroup] } } : {}),
    groups,
  };
}
