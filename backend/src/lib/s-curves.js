// S-curves — SRS FR-1.7: kế hoạch vs. thực tế lũy kế cho từng trụ cột.
// Nguồn dates thật (không bịa): shop planned/actual_submit_date,
// submittal submitted/approved_date, schedule plan/actual_end_date,
// payments due_date (KH) vs paid_at (TT, theo giá trị VND).
// simulate-free: pure bucketing + collector, unit-testable qua e2e.
import { getDb } from '../db/index.js';
import { collectV2Metrics } from './control-v2.js';
import { addDaysStr, businessToday, dateOnly } from './dates.js';
import {
  aliasLabel, sourceDetail,
  readProcurementCurve, readProgressCurve, readShopSubmittals,
} from './source-of-truth.js';

const DAY = 86400000;
// `Date` từ DB là một INSTANT (timestamptz như `paid_at`, `approved_at`):
// "ngày" của nó là ngày lịch ở MÚI GIỜ NGHIỆP VỤ, không phải ngày của TZ tiến
// trình. Deploy ở UTC xếp `2026-02-28T17:30:00Z` (01/03 00:30 giờ VN) vào
// 28/02 và S-curve thực chi rơi sai tháng — đo được ở BUG_REPORT_ROUND3 M2.
// `businessToday()` format theo Asia/Ho_Chi_Minh nên bất biến với TZ máy chủ.
// Chuỗi date-only giữ nguyên 10 ký tự qua `dateOnly`; chỉ chặn giá trị không
// phải ngày.
const norm = (v) => {
  const day = v instanceof Date ? businessToday(v) : dateOnly(v);
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
};
const toMs = (s) => new Date(s + 'T00:00:00Z').getTime();

// Gom sự kiện (date, weight) thành chuỗi lũy kế theo bucket tuần. Rỗng khi
// không có sự kiện; UI tự ẩn khi <2 điểm (1 điểm không vẽ được đường).
export function toCumulative(events, maxPoints = 60) {
  const clean = events.filter((e) => e.date && Number.isFinite(e.w)).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!clean.length) return { labels: [], values: [] };
  let [start, end] = [toMs(clean[0].date), toMs(clean[clean.length - 1].date)];
  if (end <= start) end = start + DAY;
  const spanDays = Math.round((end - start) / DAY) + 1;
  const bucketDays = Math.max(7, Math.ceil(spanDays / maxPoints / 7) * 7);
  const n = Math.ceil(spanDays / bucketDays);
  const labels = [];
  const values = [];
  let acc = 0;
  let i = 0;
  for (let b = 0; b < n; b++) {
    const edge = start + (b + 1) * bucketDays * DAY;
    while (i < clean.length && toMs(clean[i].date) < edge) { acc += clean[i].w; i++; }
    labels.push(addDaysStr(clean[0].date, b * bucketDays));
    values.push(Math.round(acc * 100) / 100);
  }
  return { labels, values };
}

export async function collectSCurves(projectId, v2 = null) {
  const db = getDb();
  const info = v2 || await collectV2Metrics(projectId);
  const resolved = info.sources.resolved;
  const pid = Number(projectId);

  const [shopRows, procurementCurve, progressCurve, pays] = await Promise.all([
    readShopSubmittals(pid, db, resolved),
    readProcurementCurve(pid, db, resolved),
    readProgressCurve(pid, db, resolved),
    db.prepare('SELECT due_date, paid_at, paid_amount, amount FROM payments WHERE project_id = ?').allAsync(pid),
  ]);

  const num = (v) => Number(v) || 0;
  const ev = (rows, pk, ak, w = () => 1) => ({
    planned: rows.map((r) => ({ date: norm(r[pk]), w: w(r) })).filter((e) => e.date),
    actual: rows.map((r) => ({ date: norm(r[ak]), w: w(r) })).filter((e) => e.date),
  });

  const shop = ev(shopRows, 'planned_date', 'actual_date');
  // Vật tư = miền mua hàng (PO/GRN v2 hoặc materials legacy), không phải MSB.
  const msb = {
    planned: procurementCurve.planned.map((r) => ({ date: norm(r.date), w: num(r.w) })).filter((e) => e.date),
    actual: procurementCurve.actual.map((r) => ({ date: norm(r.date), w: num(r.w) })).filter((e) => e.date && e.w > 0),
  };
  const schedEv = {
    planned: progressCurve.planned.map((r) => ({ date: norm(r.date), w: num(r.w) })).filter((e) => e.date),
    actual: progressCurve.actual.map((r) => ({ date: norm(r.date), w: num(r.w) })).filter((e) => e.date && e.w > 0),
  };
  const payEv = {
    planned: pays.map((r) => ({ date: norm(r.due_date), w: num(r.amount) })).filter((e) => e.date),
    actual: pays.map((r) => ({ date: norm(r.paid_at), w: num(r.paid_amount ?? r.amount) })).filter((e) => e.date),
  };
  const curve = (p, a) => ({ planned: toCumulative(p), actual: toCumulative(a) });
  const basis = progressCurve.basis ?? info.progress?.weight_basis;
  return {
    project_id: pid,
    unit: {
      shop: 'count',
      material: resolved.procurement.source === 'v2' ? 'VND' : 'count',
      construction: resolved.progress.source === 'v2' && basis === 'VALUE' ? 'VND' : 'count',
      payment: 'VND',
    },
    sources: {
      // Khoá CŨ (UI đang đọc) — giữ nguyên nhãn.
      shop: aliasLabel('shop_submittals', resolved.shop_submittals),
      material: aliasLabel('procurement', resolved.procurement),
      construction: aliasLabel('progress', resolved.progress),
      payment: 'legacy',
      // Khoá TƯỜNG MINH theo miền.
      shop_submittals: sourceDetail(resolved.shop_submittals),
      material_submittals: sourceDetail(resolved.material_submittals),
      procurement: sourceDetail(resolved.procurement),
      progress: sourceDetail(resolved.progress),
    },
    shop: curve(shop.planned, shop.actual),
    material: curve(msb.planned, msb.actual),
    construction: curve(schedEv.planned, schedEv.actual),
    payment: curve(payEv.planned, payEv.actual),
  };
}
