// Control layer v2 — metrics cho lớp điều khiển (health / gate / S-curve /
// portfolio) đọc **bảng mới** thay vì bảng phẳng cũ.
//
// Vì sao cần: sau Pha 1–4, dữ liệu người dùng nhập nằm ở `submittals`,
// `purchase_orders`/`goods_receipts`, `activities`/`progress_entries`, `ncrs`.
// Nhưng health, pillar gate, S-curve và portfolio vẫn đọc `shop_drawings`,
// `materials`, `construction_schedule_items` — nên nhập ở màn mới không làm
// thay đổi con số nào trên dashboard.
//
// Quy tắc chọn nguồn: **theo từng miền**, nếu dự án đã có dòng v2 thì dùng v2;
// chưa có thì fallback legacy. Không cộng gộp hai nguồn (sẽ đếm trùng), và mỗi
// kết quả trả kèm `sources` để UI nói rõ đang đọc nguồn nào.
//
// Hàm này chỉ đọc. Mọi truy vấn lọc `project_id`; RLS là lớp thứ hai.

import { getDb } from '../db/index.js';
import { computeProgress } from './progress.js';

const num = (value) => {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const int = (value) => num(value) ?? 0;

async function one(db, sql, params) {
  return (await db.prepare(sql).getAsync(...params)) || {};
}

/**
 * Đo dữ liệu v2 của một dự án.
 *
 * Trả về:
 *   detected  — miền nào có dữ liệu v2 (boolean)
 *   sources   — nhãn nguồn để UI hiển thị
 *   submittals/procurement/progress/quality — số đo hoặc null
 *   data_quality — danh sách việc cần xử lý (không chặn tính toán)
 */
export async function collectV2Metrics(projectId, db = getDb()) {
  const pid = Number(projectId);

  const [
    submittalRow,
    poCount,
    poRow,
    poOverdueRow,
    activityRow,
    activityOverdueRow,
    ncrRow,
    incidentRow,
    unverifiedRow,
    boqItems,
  ] = await Promise.all([
    one(db,
      `SELECT COUNT(*)::int AS all_count,
              COUNT(*) FILTER (WHERE status <> 'VOID')::int AS total,
              COUNT(*) FILTER (WHERE status IN ('APPROVED','APPROVED_WITH_COMMENTS','IFC','AS_BUILT'))::int AS approved,
              COUNT(*) FILTER (WHERE status IN ('DRAFT','INTERNAL_REVIEW','SUBMITTED','REVIEWING'))::int AS pending,
              COUNT(*) FILTER (WHERE status IN ('SUBMITTED','REVIEWING')
                                AND submitted_at IS NOT NULL
                                AND submitted_at < now() - interval '14 days')::int AS overdue
         FROM submittals
        WHERE project_id = ?`, [pid]),
    one(db, 'SELECT COUNT(*)::int AS c FROM purchase_orders WHERE project_id = ?', [pid]),
    one(db,
      `WITH lines AS (
         SELECT pol.id, pol.qty,
                COALESCE(SUM(grl.qty_received) FILTER (WHERE gr.status = 'POSTED'), 0) AS received
           FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
           LEFT JOIN goods_receipt_lines grl ON grl.purchase_order_line_id = pol.id
           LEFT JOIN goods_receipts gr ON gr.id = grl.goods_receipt_id
          WHERE po.project_id = ? AND po.status <> 'CANCELLED'
          GROUP BY pol.id, pol.qty
       )
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE received >= qty)::int AS arrived,
              COUNT(*) FILTER (WHERE received > 0 AND received < qty)::int AS partial,
              COUNT(*) FILTER (WHERE received = 0)::int AS not_started
         FROM lines`, [pid]),
    one(db,
      `WITH lines AS (
         SELECT pol.id, pol.qty,
                COALESCE(SUM(grl.qty_received) FILTER (WHERE gr.status = 'POSTED'), 0) AS received,
                po.expected_date
           FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
           LEFT JOIN goods_receipt_lines grl ON grl.purchase_order_line_id = pol.id
           LEFT JOIN goods_receipts gr ON gr.id = grl.goods_receipt_id
          WHERE po.project_id = ? AND po.status IN ('ISSUED','PARTIALLY_RECEIVED')
            AND po.expected_date IS NOT NULL AND po.expected_date < CURRENT_DATE
          GROUP BY pol.id, pol.qty, po.expected_date
       )
       SELECT COUNT(*)::int AS c FROM lines WHERE received < qty`, [pid]),
    one(db,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'DONE')::int AS done
         FROM activities WHERE project_id = ?`, [pid]),
    one(db,
      `SELECT COUNT(*)::int AS c FROM activities
        WHERE project_id = ? AND status <> 'DONE'
          AND planned_end IS NOT NULL AND planned_end < CURRENT_DATE`, [pid]),
    one(db,
      `SELECT COUNT(*)::int AS all_count,
              COUNT(*) FILTER (WHERE status IN ('OPEN','ACTION','VERIFY'))::int AS open_count,
              COUNT(*) FILTER (WHERE status IN ('OPEN','ACTION','VERIFY') AND due_date IS NOT NULL AND due_date < CURRENT_DATE)::int AS overdue,
              COUNT(*) FILTER (WHERE status IN ('OPEN','ACTION','VERIFY') AND NOT EXISTS (
                SELECT 1 FROM ncr_actions a WHERE a.ncr_id = ncrs.id
              ))::int AS no_action
         FROM ncrs
        WHERE project_id = ?`, [pid]),
    one(db,
      `SELECT COUNT(*)::int AS all_count,
              COUNT(*) FILTER (WHERE status IN ('REPORTED','INVESTIGATING','ACTION'))::int AS open_count,
              COUNT(*) FILTER (WHERE status IN ('REPORTED','INVESTIGATING','ACTION') AND severity IN ('HIGH','CRITICAL'))::int AS high_open
         FROM hse_incidents
        WHERE project_id = ?`, [pid]),
    one(db,
      `SELECT COUNT(*)::int AS c FROM progress_entries
        WHERE project_id = ? AND status IN ('DRAFT','SUBMITTED','REJECTED')`, [pid]),
    db.prepare(
      `SELECT b.id, b.code, b.contract_qty, b.unit_rate,
              COALESCE((SELECT SUM(p.qty) FROM progress_entries p
                         WHERE p.boq_item_id = b.id AND p.status = 'VERIFIED'), 0) AS verified_qty,
              COALESCE((SELECT SUM(a.duration_days) FROM activities a
                         WHERE a.boq_item_id = b.id), 0) AS duration_days
         FROM boq_items b
        WHERE b.project_id = ?
        ORDER BY b.code`,
    ).allAsync(pid),
  ]);

  const submittalTotal = int(submittalRow.total);
  const poTotal = int(poRow.total);
  const activityTotal = int(activityRow.total);
  const progress = computeProgress(boqItems);

  const detected = {
    // VOID là dòng đã bị xoá (mềm): nó không chứng minh dự án đã dùng v2, nếu
    // không một submittal VOID sẽ làm rơi toàn bộ dữ liệu legacy khỏi màn hình.
    submittals: int(submittalRow.total) > 0,
    procurement: int(poCount.c) > 0,
    progress: activityTotal > 0 || boqItems.length > 0,
    quality: int(ncrRow.all_count) + int(incidentRow.all_count) > 0,
  };

  const dataQuality = [];
  if (progress.missing?.length) {
    dataQuality.push({ code: 'BOQ_MISSING_WEIGHT', count: progress.missing.length });
  }
  if (progress.overruns?.length) {
    dataQuality.push({ code: 'PROGRESS_OVERRUN', count: progress.overruns.length });
  }
  if (int(unverifiedRow.c)) dataQuality.push({ code: 'PROGRESS_UNVERIFIED', count: int(unverifiedRow.c) });
  if (int(submittalRow.overdue)) dataQuality.push({ code: 'SUBMITTAL_OVERDUE', count: int(submittalRow.overdue) });
  if (int(poOverdueRow.c)) dataQuality.push({ code: 'PO_OVERDUE', count: int(poOverdueRow.c) });
  if (int(ncrRow.overdue)) dataQuality.push({ code: 'NCR_OVERDUE', count: int(ncrRow.overdue) });
  if (int(ncrRow.no_action)) dataQuality.push({ code: 'NCR_NO_ACTION', count: int(ncrRow.no_action) });
  if (int(incidentRow.open_count)) dataQuality.push({ code: 'INCIDENT_OPEN', count: int(incidentRow.open_count) });

  return {
    project_id: pid,
    detected,
    sources: {
      shop: detected.submittals ? 'submittals_v2' : 'legacy',
      material: detected.procurement ? 'procurement_v2' : 'legacy',
      progress: detected.progress ? 'progress_v2' : 'legacy',
      // Không có bảng quality legacy tương đương: chưa có dòng nào là 'none',
      // không phải 'legacy'.
      quality: detected.quality ? 'quality_v2' : 'none',
      payment: 'legacy',
    },
    submittals: detected.submittals ? {
      total: submittalTotal,
      approved: int(submittalRow.approved),
      pending: int(submittalRow.pending),
      overdue: int(submittalRow.overdue),
    } : null,
    procurement: detected.procurement ? {
      lines_total: poTotal,
      lines_arrived: int(poRow.arrived),
      lines_partial: int(poRow.partial),
      lines_not_started: int(poRow.not_started),
      lines_overdue: int(poOverdueRow.c),
    } : null,
    progress: detected.progress ? {
      ...progress,
      activities_total: activityTotal,
      activities_done: int(activityRow.done),
      activities_overdue: int(activityOverdueRow.c),
      entries_unverified: int(unverifiedRow.c),
    } : null,
    quality: {
      ncr_open: int(ncrRow.open_count),
      ncr_overdue: int(ncrRow.overdue),
      ncr_no_action: int(ncrRow.no_action),
      incidents_open: int(incidentRow.open_count),
      incidents_high_open: int(incidentRow.high_open),
    },
    data_quality: dataQuality,
  };
}

/**
 * Các nhãn métric v2 dùng được trong `hasSourceData` và UI.
 * Trả `null` khi dự án chưa có nguồn tương ứng — không giả về 0.
 */
export function v2MetricValues(v2) {
  const pct = (done, total) => (total > 0 ? Math.round((done / total) * 1000) / 10 : null);
  const shop = v2?.submittals;
  const material = v2?.procurement;
  // Chất lượng: chưa có dòng NCR/sự cố nào thì null, không giả 0.
  const quality = v2?.detected?.quality ? v2.quality : null;
  return {
    shop_total: shop ? shop.total : null,
    shop_approved: shop ? shop.approved : null,
    shop_approved_pct: shop ? pct(shop.approved, shop.total) : null,
    material_total: material ? material.lines_total : null,
    material_arrived: material ? material.lines_arrived : null,
    material_arrived_pct: material ? pct(material.lines_arrived, material.lines_total) : null,
    material_delayed: material ? material.lines_overdue : null,
    earned_progress_pct: v2?.progress ? v2.progress.progress_pct : null,
    weight_basis: v2?.progress ? v2.progress.weight_basis : null,
    activities_total: v2?.progress ? v2.progress.activities_total : null,
    activities_done: v2?.progress ? v2.progress.activities_done : null,
    overdue_items: v2?.progress ? v2.progress.activities_overdue : null,
    ncr_open: quality ? quality.ncr_open : null,
    ncr_overdue: quality ? quality.ncr_overdue : null,
    incidents_open: quality ? quality.incidents_open : null,
  };
}
