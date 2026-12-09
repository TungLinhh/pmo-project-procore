// S-curves — SRS FR-1.7: kế hoạch vs. thực tế lũy kế cho từng trụ cột.
// Nguồn dates thật (không bịa): shop planned/actual_submit_date,
// submittal submitted/approved_date, schedule plan/actual_end_date,
// payments due_date (KH) vs paid_at (TT, theo giá trị VND).
// simulate-free: pure bucketing + collector, unit-testable qua e2e.
import { getDb } from '../db/index.js';
import { collectV2Metrics } from './control-v2.js';
import { addDaysStr } from './dates.js';

const DAY = 86400000;
const norm = (v) => {
  if (v == null || v === '') return null;
  const s = v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
    : String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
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
  const useSubmittals = info.detected.submittals;
  const useProcurement = info.detected.procurement;
  const useProgress = info.detected.progress;

  const [
    legacyShops, legacySubmittals, legacySched, pays,
    v2Submittals, v2PoLines, v2Receipts, v2Boq, v2Progress,
  ] = await Promise.all([
    useSubmittals ? [] : db.prepare('SELECT planned_submit_date, actual_submit_date FROM shop_drawings WHERE project_id = ?').allAsync(projectId),
    useProcurement ? [] : db.prepare('SELECT submitted_date, approved_date FROM material_submittals WHERE project_id = ?').allAsync(projectId),
    useProgress ? [] : db.prepare('SELECT plan_end_date, actual_end_date, progress_pct, status FROM construction_schedule_items WHERE project_id = ?').allAsync(projectId),
    db.prepare('SELECT due_date, paid_at, paid_amount, amount FROM payments WHERE project_id = ?').allAsync(projectId),
    useSubmittals
      ? db.prepare(
        `SELECT submitted_at::date AS planned_date, approved_at::date AS actual_date
           FROM submittals
          WHERE project_id = ? AND status <> 'VOID'`
      ).allAsync(projectId)
      : [],
    useProcurement
      ? db.prepare(
        `SELECT po.order_date AS planned_date, pol.qty * pol.unit_price AS weight
           FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
          WHERE po.project_id = ? AND po.status <> 'CANCELLED'`
      ).allAsync(projectId)
      : [],
    useProcurement
      ? db.prepare(
        `SELECT gr.received_date AS actual_date, grl.qty_received * pol.unit_price AS weight
           FROM goods_receipt_lines grl
           JOIN goods_receipts gr ON gr.id = grl.goods_receipt_id
           JOIN purchase_order_lines pol ON pol.id = grl.purchase_order_line_id
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
          WHERE po.project_id = ? AND po.status <> 'CANCELLED' AND gr.status = 'POSTED'`
      ).allAsync(projectId)
      : [],
    useProgress
      ? db.prepare(
        `SELECT b.id, b.contract_qty, b.unit_rate,
                MAX(a.planned_end) AS planned_date, SUM(a.duration_days) AS duration_days
           FROM boq_items b
           LEFT JOIN activities a ON a.boq_item_id = b.id
          WHERE b.project_id = ?
          GROUP BY b.id`
      ).allAsync(projectId)
      : [],
    useProgress
      ? db.prepare(
        `SELECT boq_item_id, verified_at::date AS actual_date, SUM(qty) AS qty
           FROM progress_entries
          WHERE project_id = ? AND status = 'VERIFIED' AND verified_at IS NOT NULL
          GROUP BY boq_item_id, verified_at::date
          ORDER BY verified_at::date, boq_item_id`
      ).allAsync(projectId)
      : [],
  ]);

  const ev = (rows, pk, ak, w = () => 1) => ({
    planned: rows.map((r) => ({ date: norm(r[pk]), w: w(r) })).filter((e) => e.date),
    actual: rows.map((r) => ({ date: norm(r[ak]), w: w(r) })).filter((e) => e.date),
  });
  const num = (v) => Number(v) || 0;

  const shop = useSubmittals
    ? ev(v2Submittals, 'planned_date', 'actual_date')
    : ev(legacyShops, 'planned_submit_date', 'actual_submit_date');
  const msb = useProcurement
    ? {
      planned: v2PoLines.map((r) => ({ date: norm(r.planned_date), w: num(r.weight) })),
      actual: v2Receipts.map((r) => ({ date: norm(r.actual_date), w: num(r.weight) })),
    }
    : ev(legacySubmittals, 'submitted_date', 'approved_date');
  // One weight per BOQ, using the same VALUE/DURATION basis as progress-summary.
  // Verified entries earn their proportional weight on their verification date,
  // capped at the contract quantity even when several activities share the BOQ.
  const basis = info.progress?.weight_basis;
  const weights = new Map(v2Boq.filter((b) => num(b.contract_qty) > 0 && basis).map((b) => [b.id, {
    qty: num(b.contract_qty),
    weight: basis === 'VALUE' ? num(b.contract_qty) * num(b.unit_rate) : num(b.duration_days),
  }]));
  const earned = new Map();
  const actualProgress = v2Progress.flatMap((entry) => {
    const item = weights.get(entry.boq_item_id);
    if (!item) return [];
    const previous = earned.get(entry.boq_item_id) || 0;
    const next = Math.min(previous + num(entry.qty), item.qty);
    earned.set(entry.boq_item_id, next);
    return [{ date: norm(entry.actual_date), w: item.weight * (next - previous) / item.qty }];
  });
  const schedEv = useProgress
    ? {
      planned: v2Boq.filter((b) => weights.has(b.id)).map((b) => ({ date: norm(b.planned_date), w: weights.get(b.id).weight })),
      actual: actualProgress,
    }
    : {
      planned: legacySched.map((r) => ({ date: norm(r.plan_end_date), w: 1 })).filter((e) => e.date),
      actual: legacySched.map((r) => ({ date: norm(r.actual_end_date), w: 1 })).filter((e) => e.date),
    };
  const payEv = {
    planned: pays.map((r) => ({ date: norm(r.due_date), w: num(r.amount) })).filter((e) => e.date),
    actual: pays.map((r) => ({ date: norm(r.paid_at), w: num(r.paid_amount ?? r.amount) })).filter((e) => e.date),
  };
  const curve = (p, a) => ({ planned: toCumulative(p), actual: toCumulative(a) });
  return {
    project_id: Number(projectId),
    unit: {
      shop: 'count',
      material: useProcurement ? 'VND' : 'count',
      construction: useProgress ? (basis === 'VALUE' ? 'VND' : 'count') : 'count',
      payment: 'VND',
    },
    sources: {
      shop: useSubmittals ? 'submittals_v2' : 'legacy',
      material: useProcurement ? 'procurement_v2' : 'legacy',
      construction: useProgress ? 'progress_v2' : 'legacy',
      payment: 'legacy',
    },
    shop: curve(shop.planned, shop.actual),
    material: curve(msb.planned, msb.actual),
    construction: curve(schedEv.planned, schedEv.actual),
    payment: curve(payEv.planned, payEv.actual),
  };
}
