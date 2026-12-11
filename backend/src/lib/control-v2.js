// Control layer v2 — metrics cho lớp điều khiển (health / gate / S-curve /
// portfolio) đọc **bảng mới** thay vì bảng phẳng cũ.
//
// Vì sao cần: sau Pha 1–4, dữ liệu người dùng nhập nằm ở `submittals`,
// `purchase_orders`/`goods_receipts`, `activities`/`progress_entries`, `ncrs`.
// Nhưng health, pillar gate, S-curve và portfolio vẫn đọc `shop_drawings`,
// `materials`, `construction_schedule_items` — nên nhập ở màn mới không làm
// thay đổi con số nào trên dashboard.
//
// Quy tắc chọn nguồn: **theo từng miền dữ liệu** (shop submittal, material
// submittal, mua hàng, tiến độ), không theo cả dự án. Quyết định đó nằm ở
// `lib/source-of-truth.js`; file này chỉ tổng hợp số đo từ adapter của nó.
// Không cộng gộp hai nguồn (sẽ đếm trùng), và mỗi kết quả trả kèm `sources`.
//
// Hàm này chỉ đọc. Mọi truy vấn lọc `project_id`; RLS là lớp thứ hai.

import { getDb } from '../db/index.js';
import { computeProgress } from './progress.js';
import { BUSINESS_TODAY_SQL } from './dates.js';
import {
  classifySubmittal, resolveSources, sourceDetail, aliasLabel,
  readShopSubmittals, readMaterialSubmittals, readProcurementLines, readProgressActivities,
} from './source-of-truth.js';

const num = (value) => {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const int = (value) => num(value) ?? 0;

async function one(db, sql, params) {
  return (await db.prepare(sql).getAsync(...params)) || {};
}

const countBy = (rows, fn) => rows.reduce((n, row) => n + (fn(row) ? 1 : 0), 0);
const aggregateSubmittals = (rows, reviewDays) => {
  const classified = rows.map((row) => ({ row, c: classifySubmittal(row, { reviewDays }) }));
  return {
    total: rows.length,
    approved: classified.filter(({ c }) => c.isApproved).length,
    pending: classified.filter(({ c }) => c.isPending).length,
    overdue: classified.filter(({ c }) => c.isOverdue).length,
  };
};

/**
 * Đo dữ liệu của một dự án.
 *
 * Trả về:
 *   sources   — nhãn nguồn cũ cho UI (giữ hợp đồng) + `resolved` tường minh
 *               theo từng miền (source/v2_count/legacy_count/hidden_legacy/reason)
 *   submittals/material_submittals/procurement/progress/quality — số đo hoặc null
 *   data_quality — danh sách việc cần xử lý (không chặn tính toán)
 *   detected  — @deprecated; giữ cho call site chưa chuyển. Đọc `sources.resolved`.
 */
export async function collectV2Metrics(projectId, db = getDb()) {
  const pid = Number(projectId);

  const resolved = await resolveSources(pid, db);
  const [
    shopRows,
    materialRows,
    procurementRows,
    progressRows,
    ncrRow,
    incidentRow,
    unverifiedRow,
    boqItems,
  ] = await Promise.all([
    readShopSubmittals(pid, db, resolved),
    readMaterialSubmittals(pid, db, resolved),
    readProcurementLines(pid, db, resolved),
    readProgressActivities(pid, db, resolved),
    one(db,
      `SELECT COUNT(*)::int AS all_count,
              COUNT(*) FILTER (WHERE status IN ('OPEN','ACTION','VERIFY'))::int AS open_count,
              COUNT(*) FILTER (WHERE status IN ('OPEN','ACTION','VERIFY') AND due_date IS NOT NULL AND due_date < ${BUSINESS_TODAY_SQL})::int AS overdue,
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
              (SELECT CASE WHEN COUNT(a.id) > 0 AND COUNT(a.duration_days) = COUNT(a.id)
                         THEN SUM(a.duration_days) END FROM activities a
                         WHERE a.boq_item_id = b.id) AS duration_days
         FROM boq_items b
        WHERE b.project_id = ?
        ORDER BY b.code`,
    ).allAsync(pid),
  ]);

  const progress = computeProgress(boqItems);
  const qualityDetected = int(ncrRow.all_count) + int(incidentRow.all_count) > 0;

  // @deprecated Cờ mức DỰ ÁN từng làm cả dự án rơi sang v2 vì một dòng bất kỳ.
  // Không reader nào được dùng nữa (scripts/check-source-selection.mjs cấm);
  // giữ tạm để call site ngoài danh sách chưa chuyển không vỡ.
  const detected = {
    submittals: resolved.shop_submittals.source === 'v2' || resolved.material_submittals.source === 'v2',
    procurement: resolved.procurement.source === 'v2',
    progress: resolved.progress.source === 'v2',
    quality: qualityDetected,
  };

  const dataQuality = [];
  if (progress.missing?.length) {
    dataQuality.push({ code: 'BOQ_MISSING_WEIGHT', count: progress.missing.length });
  }
  if (progress.overruns?.length) {
    dataQuality.push({ code: 'PROGRESS_OVERRUN', count: progress.overruns.length });
  }
  if (int(unverifiedRow.c)) dataQuality.push({ code: 'PROGRESS_UNVERIFIED', count: int(unverifiedRow.c) });
  // Dòng legacy bị ẩn vì miền đã chọn v2: công bố, không ẩn im lặng.
  for (const resolution of Object.values(resolved)) {
    if (resolution.hidden_legacy > 0) {
      dataQuality.push({ code: 'HIDDEN_LEGACY_ROWS', domain: resolution.domain, count: resolution.hidden_legacy });
    }
    if (resolution.hidden_v2 > 0) {
      dataQuality.push({ code: 'HIDDEN_V2_ROWS', domain: resolution.domain, count: resolution.hidden_v2 });
    }
  }
  const shopAgg = resolved.shop_submittals.source === 'v2' ? aggregateSubmittals(shopRows, 14) : null;
  const materialAgg = resolved.material_submittals.source === 'v2' ? aggregateSubmittals(materialRows, 14) : null;
  if (shopAgg?.overdue) dataQuality.push({ code: 'SUBMITTAL_OVERDUE', count: shopAgg.overdue });
  if (materialAgg?.overdue) dataQuality.push({ code: 'MATERIAL_SUBMITTAL_OVERDUE', count: materialAgg.overdue });
  const procurementOverdue = countBy(procurementRows, (r) => r.is_overdue);
  // PO_OVERDUE đếm ĐƠN quá hạn (nhóm theo PO như data-quality), không đếm dòng:
  // dòng v2 mang purchase_order_id nên đếm distinct; legacy không có thì giữ số dòng.
  const overdueOrders = new Set();
  let overdueLegacyLines = 0;
  for (const row of procurementRows) {
    if (!row.is_overdue) continue;
    if (row.purchase_order_id != null) overdueOrders.add(row.purchase_order_id);
    else overdueLegacyLines += 1;
  }
  const procurementOverdueOrders = overdueOrders.size + overdueLegacyLines;
  if (procurementOverdueOrders) dataQuality.push({ code: 'PO_OVERDUE', count: procurementOverdueOrders });
  if (int(ncrRow.overdue)) dataQuality.push({ code: 'NCR_OVERDUE', count: int(ncrRow.overdue) });
  if (int(ncrRow.no_action)) dataQuality.push({ code: 'NCR_NO_ACTION', count: int(ncrRow.no_action) });
  if (int(incidentRow.open_count)) dataQuality.push({ code: 'INCIDENT_OPEN', count: int(incidentRow.open_count) });

  return {
    project_id: pid,
    detected,
    sources: {
      // Khoá CŨ — giữ nguyên nhãn/ý nghĩa để UI và bài kiểm cũ không đổi:
      //   shop     = submittals v2 (vẫn gộp shop+material như trước)
      //   material = mua hàng (procurement), KHÔNG phải material_submittals
      //   progress = activities v2
      shop: aliasLabel('shop_submittals', resolved.shop_submittals),
      material: aliasLabel('procurement', resolved.procurement),
      progress: aliasLabel('progress', resolved.progress),
      // Không có bảng quality legacy tương đương: chưa có dòng nào là 'none',
      // không phải 'legacy'.
      quality: qualityDetected ? 'quality_v2' : 'none',
      payment: 'legacy',
      // Khoá TƯỜNG MINH theo miền. Nằm dưới `resolved` để không đè khoá cũ
      // `progress` ở trên (cùng tên, khác kiểu).
      resolved: {
        shop_submittals: sourceDetail(resolved.shop_submittals),
        material_submittals: sourceDetail(resolved.material_submittals),
        procurement: sourceDetail(resolved.procurement),
        progress: sourceDetail(resolved.progress),
        payment: sourceDetail(resolved.payment),
      },
    },
    submittals: shopAgg,
    material_submittals: materialAgg,
    procurement: resolved.procurement.source === 'v2' ? {
      lines_total: procurementRows.length,
      lines_arrived: countBy(procurementRows, (r) => r.delivered),
      lines_partial: countBy(procurementRows, (r) => r.received > 0 && !r.delivered),
      lines_not_started: countBy(procurementRows, (r) => !(r.received > 0)),
      lines_overdue: procurementOverdue,
    } : null,
    progress: resolved.progress.source === 'v2' ? {
      ...progress,
      activities_total: progressRows.length,
      activities_done: countBy(progressRows, (r) => r.is_done),
      activities_overdue: countBy(progressRows, (r) => r.is_overdue),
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
    shop_pending: shop ? shop.pending : null,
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
