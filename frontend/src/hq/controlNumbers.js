// Số liệu KPI cho ControlCenter — MỘT nguồn cho mỗi miền.
//
// `health` là bundle do server công bố: `sources` (nguồn đang đọc) + `metrics`
// (đã đọc v2 trước legacy ở backend). Quy tắc:
//   • nguồn v2  → chỉ trả số v2. Chỉ số nào server chưa công bố thì `null`
//                 (UI hiện "—"), TUYỆT ĐỐI không đếm dòng legacy để lấp.
//   • legacy    → đếm trên dòng legacy như trước.
// Không bao giờ cộng/so sánh hai nguồn trong cùng một con số: dự án vừa có
// submittal v2 vừa có shop_drawings legacy sẽ chỉ thấy số v2.
import { progressFraction, isComplete, isOverdue } from '../utils/progress.js';

const count = (rows, fn) => rows.filter(fn).length;
const upper = (value) => String(value || '').toUpperCase();

/** 'v2' | 'legacy' | 'none' cho một miền trong `health.sources`. */
export function sourceKind(sources, domain) {
  const value = String(sources?.[domain] || '');
  if (value.endsWith('_v2')) return 'v2';
  if (value === 'legacy') return 'legacy';
  return 'none';
}

/** Trụ cột shop (submittals v2 | shop_drawings legacy). */
export function shopNumbers({ health = {}, rows = [] } = {}) {
  const m = health.metrics || {};
  if (sourceKind(health.sources, 'shop') === 'v2') {
    const total = m.shop_total ?? null;
    const approved = m.shop_approved ?? null;
    const review = m.shop_pending ?? null;
    const known = total != null && approved != null && review != null;
    return {
      source: 'v2', total, approved, review,
      // v2 chưa công bố hai số này qua API metrics — để null thay vì đếm legacy.
      revision: null, overdue: null,
      waiting: known ? Math.max(0, total - approved - review) : null,
      approvalPct: m.shop_approved_pct ?? null,
    };
  }
  const total = rows.length;
  const approved = count(rows, (s) => s.status === 'APPROVED');
  const review = count(rows, (s) => ['SUBMITTED', 'REVIEWING'].includes(s.status));
  const revision = count(rows, (s) => s.status === 'REJECTED');
  const overdue = count(rows, (s) => {
    if (s.approval_date) return false;
    if (!s.planned_submit_date) return false;
    return new Date(s.planned_submit_date) < new Date();
  });
  return {
    source: 'legacy', total, approved, review, revision, overdue,
    waiting: Math.max(0, total - approved - review - revision),
    approvalPct: total > 0 ? Math.round(approved / total * 100) : null,
  };
}

/** Trụ cột vật tư (PO/GRN v2 | materials legacy). */
export function materialNumbers({ health = {}, rows = [], referenceTime = Date.now() } = {}) {
  const m = health.metrics || {};
  if (sourceKind(health.sources, 'material') === 'v2') {
    const total = m.material_total ?? null;
    const arrived = m.material_arrived ?? null;
    return {
      source: 'v2', total, arrived,
      overdue: m.material_lines_overdue ?? null,
      waiting: total != null && arrived != null ? Math.max(0, total - arrived) : null,
      // Trạng thái yêu cầu vật tư (nháp/đang giao/chờ) không có trong metrics v2.
      inTransit: null, atRisk: null,
      arrivedPct: m.material_arrived_pct ?? null,
      categories: [],
    };
  }
  // Hai hình dạng dòng cùng qua nhánh này:
  //  • materials legacy (control-summary `SELECT m.*`): procurement_status
  //    (REQUESTED|MSB_PREPARING|MSB_APPROVED|PO_ISSUED|PRODUCTION|IN_TRANSIT|
  //    DELIVERED|ACCEPTED|REJECTED — CHECK 9999ak), expected_delivery_at,
  //    name_vi/material_code. "Đã về" = DELIVERED|ACCEPTED như pillar-gates
  //    phía backend; trước đây đọc status=MR nên dòng legacy luôn về 0.
  //  • material-requests v2 (fallback ở ControlCenter khi control-summary
  //    lỗi): status/need_date/note/code, "đã về" = CLOSED như cũ.
  const status = (row) => upper(row.procurement_status) || upper(row.status) || 'REQUESTED';
  // "Đã về" chỉ theo trạng thái như backend (source-of-truth arrived) —
  // mốc thời gian delivered_at/accepted_at gây double-count khi status chưa kịp đổi.
  const isArrived = (row) => ['DELIVERED', 'ACCEPTED', 'CLOSED'].includes(status(row));
  const byCategory = {};
  for (const row of rows) {
    const name = row.name_vi || row.note || row.material_code || row.code || '';
    const category = String(name).split(/\s+/)[0].toUpperCase().slice(0, 12) || 'OTHER';
    byCategory[category] = (byCategory[category] || 0) + 1;
  }
  const arrived = count(rows, isArrived);
  return {
    source: 'legacy', total: rows.length, arrived,
    // Ân hạn 30 ngày như định nghĩa backend (source-of-truth material_delayed):
    // chỉ tính quá hạn khi ngày hạn < hôm nay - 30 ngày (so theo chuỗi ngày).
    overdue: (() => {
      const ref = new Date(referenceTime);
      const thr = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 30);
      const thrStr = `${thr.getFullYear()}-${String(thr.getMonth() + 1).padStart(2, '0')}-${String(thr.getDate()).padStart(2, '0')}`;
      return count(rows, (r) => {
        if (isArrived(r) || status(r) === 'CANCELLED') return false;
        const raw = r.expected_delivery_at || r.need_date || r.request_date_1 || null;
        if (!raw) return false;
        const day = String(raw).slice(0, 10);
        return /^\d{4}-\d{2}-\d{2}$/.test(day) && day < thrStr;
      });
    })(),
    waiting: count(rows, (r) => ['MSB_PREPARING', 'MSB_APPROVED', 'SUBMITTED', 'APPROVED'].includes(status(r))),
    inTransit: count(rows, (r) => ['IN_TRANSIT', 'PO_ISSUED', 'PRODUCTION', 'ORDERED'].includes(status(r))),
    atRisk: count(rows, (r) => ['REQUESTED', 'DRAFT', 'REJECTED'].includes(status(r))),
    arrivedPct: rows.length > 0 ? Math.round(arrived / rows.length * 100) : null,
    categories: Object.entries(byCategory).sort((a, b) => b[1] - a[1]).slice(0, 6),
  };
}

/** Trụ cột thi công (activities/progress_entries v2 | construction_schedule_items legacy). */
export function progressNumbers({ health = {}, rows = [] } = {}) {
  const m = health.metrics || {};
  if (sourceKind(health.sources, 'schedule') === 'v2') {
    const total = m.activities_total ?? null;
    const done = m.activities_done ?? null;
    return {
      source: 'v2', total, done,
      overdue: m.overdue_items ?? null,
      inProgress: total != null && done != null ? Math.max(0, total - done) : null,
      pct: m.earned_progress_pct ?? null,
      // v2 chưa công bố phân rã theo zone qua API metrics.
      zoneProgress: [], zoneCount: null,
    };
  }
  const total = rows.length;
  const done = count(rows, isComplete);
  const byZone = {};
  for (const item of rows) {
    const zone = item.zone_code || '—';
    if (!byZone[zone]) byZone[zone] = { total: 0, done: 0 };
    byZone[zone].total++;
    if (isComplete(item)) byZone[zone].done++;
  }
  const sum = rows.reduce((acc, item) => acc + progressFraction(item.progress_pct), 0);
  return {
    source: 'legacy', total, done,
    overdue: count(rows, isOverdue),
    inProgress: Math.max(0, total - done),
    pct: total > 0 ? Math.round(sum / total * 100) : null,
    zoneProgress: Object.values(byZone).map((z) => Math.round(z.done / z.total * 100)).slice(0, 20),
    zoneCount: Object.keys(byZone).length,
  };
}
