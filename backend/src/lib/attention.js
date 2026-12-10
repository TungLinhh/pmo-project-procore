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
import { classifySubmittal, readProgressActivities, readProcurementLines, readShopSubmittals, readMaterialSubmittals } from './source-of-truth.js';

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
    // còn shop_drawings legacy khi chưa có. MSB (material submittal) cũng là hồ
    // sơ chờ duyệt nên vào cùng nhóm này qua readMaterialSubmittals; khoá nhóm
    // giữ nguyên `shop` để UI và bài kiểm cũ không đổi. Mốc 3 ngày giữ như cũ.
    title: 'Hồ sơ chờ duyệt quá 3 ngày', href: (pid) => `/hq/submittals?project=${pid}`, highAfter: 7,
    itemHref: (pid, row) => row.kind === 'material_submittal'
      ? `/hq/submittals?project=${pid}&material_submittal=${row.resource_id ?? row.id}`
      : `/hq/submittals?project=${pid}&submittal=${row.id}`,
  },
  material: {
    // Mua hàng: PO đã phát hành quá ngày giao mà còn dòng chưa nhận đủ; dự án
    // legacy thì là vật tư chậm (cùng định nghĩa với health). Đếm ĐƠN PO, không
    // đếm dòng PO.
    title: 'PO quá hạn giao', href: (pid) => `/hq/procurement?project=${pid}`, highAfter: 7,
    itemHref: (pid, row) => `/hq/procurement?project=${pid}${row.purchase_order_id ? `&po=${row.purchase_order_id}` : ''}`,
  },
  payment: {
    title: 'Thanh toán quá hạn', href: (pid) => `/hq/payment?project=${pid}`, highAfter: 14,
    itemHref: (pid) => `/hq/payment?project=${pid}`,
  },
  deadline: {
    // Đồng hồ nghĩa vụ dài hạn: hợp đồng sắp hết hạn (30 ngày) và tiền giữ
    // lại đã đến hạn giải phóng mà chưa release — chạy cả khi dự án tạm dừng.
    title: 'Hạn hợp đồng & giữ lại', href: (pid) => `/hq/payment?project=${pid}`, highAfter: 7,
    itemHref: (pid) => `/hq/payment?project=${pid}`,
  },
};

const normLabel = (row, ...fields) => String(fields.map((f) => row[f]).find((v) => v != null && v !== '') ?? row.id);

export async function collectAttention(projectId, itemLimit = 5, paging = null, { canReadPayment = true } = {}) {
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

  const [progressRows, shopRows, msbRows, procurementRows, paymentRows, contractRows, retentionRows] = await Promise.all([
    readProgressActivities(pid, db),
    readShopSubmittals(pid, db),
    readMaterialSubmittals(pid, db),
    readProcurementLines(pid, db),
    db.prepare(
      `SELECT pr.id, pr.request_no AS code, pr.amount, pr.due_date
         FROM payment_requests pr
         JOIN invoices i ON i.id = pr.invoice_id
         JOIN contracts c ON c.id = i.contract_id
        WHERE c.project_id = ? AND pr.due_date < ${BUSINESS_TODAY_SQL} AND pr.status <> 'PAID'
          AND pr.status <> 'REJECTED'
        ORDER BY pr.due_date, pr.id`
    ).allAsync(pid),
    db.prepare(
      `SELECT id, contract_no AS code, end_date AS due_date FROM contracts
        WHERE project_id = ? AND end_date IS NOT NULL AND status = 'ACTIVE'
          AND end_date <= ${BUSINESS_TODAY_SQL} + INTERVAL '30 days'
        ORDER BY end_date, id`,
    ).allAsync(pid),
    db.prepare(
      `SELECT pr.id, pr.request_no AS code, pr.retention_amount AS amount, pr.retention_due_date AS due_date
         FROM payment_requests pr
         JOIN invoices i ON i.id = pr.invoice_id
         JOIN contracts c ON c.id = i.contract_id
        WHERE c.project_id = ? AND pr.retention_status = 'PENDING'
          AND pr.retention_due_date IS NOT NULL AND pr.retention_due_date < ${BUSINESS_TODAY_SQL}
        ORDER BY pr.retention_due_date, pr.id`,
    ).allAsync(pid),
  ]);

  // MSB dùng chung nhóm `shop` nhưng id phải khác không gian id của submittals
  // (hai bảng, hai sequence) để không trùng khoá dòng trên UI.
  const submittalRows = [
    ...shopRows.map((r) => ({ ...r, kind: 'submittal', resource_id: r.id })),
    ...msbRows.map((r) => ({ ...r, kind: 'material_submittal', resource_id: r.id, id: `msb-${r.id}` })),
  ];
  // Một PO có nhiều dòng quá hạn vẫn là MỘT đơn: gom theo purchase_order_id,
  // chỉ giữ dòng đầu (dòng legacy không có PO thì mỗi dòng là một mục).
  const overdueOrders = new Map();
  for (const r of procurementRows.filter((row) => row.is_overdue)) {
    const key = r.purchase_order_id != null ? `po:${r.purchase_order_id}` : `legacy:${r.id}`;
    const existing = overdueOrders.get(key);
    if (existing) { existing.lines += 1; continue; }
    overdueOrders.set(key, {
      id: r.purchase_order_id ?? r.id,
      purchase_order_id: r.purchase_order_id ?? null,
      code: r.code, label: normLabel(r, 'name'), due_date: r.expected_date, lines: 1,
    });
  }

  const rawRows = {
    schedule: progressRows.filter((r) => r.is_overdue).map((r) => ({
      id: r.id, code: r.code || r.id, label: normLabel(r, 'name'), due_date: r.planned_end,
    })),
    shop: submittalRows
      .filter((r) => classifySubmittal(r, { reviewDays: 3 }).isOverdue)
      .map((r) => ({ id: r.id, kind: r.kind, resource_id: r.resource_id, code: r.code, label: normLabel(r, 'title'), due_date: r.due_date ?? r.submitted_at ?? r.created_at, owner_user_id: r.current_holder_id ?? null, owner_role: r.current_holder_role ?? null })),
    material: [...overdueOrders.values()],
    // Auth M1: không có quyền đọc payment thì không lộ số tiền qua màn hình
    // tổng hợp gate schedule.read — vẫn báo có phiếu quá hạn để xử lý.
    payment: paymentRows.map((r) => ({
      id: r.id, code: canReadPayment ? r.code : null, amount: canReadPayment ? Number(r.amount) : null, due_date: r.due_date,
    })),
    deadline: [
      ...contractRows.map((r) => ({ id: `contract-${r.id}`, code: r.code, label: r.code, due_date: r.due_date })),
      ...retentionRows.map((r) => ({ id: `retention-${r.id}`, code: canReadPayment ? r.code : null, label: canReadPayment ? r.code : null, due_date: r.due_date, amount: canReadPayment ? Number(r.amount) : null })),
    ],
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
  const breakdown = {};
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
    // Breakdown trên TOÀN BỘ tập đã lọc của nhóm (không phải mẫu trang đầu)
    // — trước đây jobs route đếm lại trên tối đa 100 dòng nên KPI sai khi
    // nhóm quá hạn lớn hơn mẫu.
    const sev = { HIGH: 0, MED: 0, LOW: 0 };
    let late7 = 0; let unassigned = 0;
    for (const row of filtered) {
      const l = daysLate(row.due_date);
      const pr = rank(l, config.highAfter);
      if (sev[pr] !== undefined) sev[pr] += 1;
      if (l >= 7) late7 += 1;
      // Unassigned chỉ có nghĩa ở nhóm shop (có holder/role); nhóm khác không
      // có mô hình người phụ trách nên không đếm (trước đây đếm mọi dòng).
      if (key === 'shop' && row.owner_user_id == null && !row.owner_role) unassigned += 1;
    }
    breakdown[key] = { severity: sev, late7, unassigned, exact: true, total: filtered.length };
    groups.push({
      key, title: config.title, count, href: config.href(pid),
      items: rows.map((row) => {
        const late = daysLate(row.due_date);
        const base = {
          id: row.id, code: String(row.code || row.id), label: String(row.label || row.code || row.id),
          due_date: dateOnly(row.due_date), href: config.itemHref(pid, row),
          days_late: late, priority: rank(late, config.highAfter), owner_user_id: row.owner_user_id ?? null,
          ...(row.owner_role ? { owner_role: row.owner_role } : {}),
        };
        return key === 'payment' ? {
          ...base, amount: row.amount != null ? Number(row.amount) : null, due: base.due_date,
          // Số tiền để UI tự định dạng theo ngôn ngữ; không nhét ngày ISO thô
          // và chữ Việt vào label (trước đây EN vẫn đọc "hạn 2026-12-05").
          // Không có quyền payment: amount null -> label không bịa số 0 VND.
          label: row.amount != null ? `${Number(row.amount).toLocaleString('vi-VN')} VND` : (row.code || 'Phiếu quá hạn'),
        } : base;
      }),
      ...(selected ? { page: pageOf[key] } : {}),
    });
  }

  return {
    project_id: pid,
    breakdown,
    total: groups.reduce((sum, group) => sum + group.count, 0),
    ...(selectedGroup ? { page: { group: selectedGroup, ...pageOf[selectedGroup] } } : {}),
    groups,
  };
}
