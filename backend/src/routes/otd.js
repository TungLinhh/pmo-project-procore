// OTD (On-Time Delivery) calculation endpoint
// Decision 2026-09-05: OTD threshold = bám sát kế hoạch (plan_end_date ≤ actual_end_date ≤ plan_end_date + grace_days)
// Returns: { otd_pct, total_items, on_time, late, by_zone, trend }
// Mount: /api/projects/:id/otd

import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { collectV2Metrics } from '../lib/control-v2.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

// GET OTD for a project
// Query params:
//   - grace_days: cho phép trễ tối đa (default 0 = bám sát tuyệt đối)
//   - from, to: date range (default: 6 tháng HOÀN TẤT gần nhất — T36: không gồm
//     tháng hiện tại còn đang chạy, không gồm tương lai)
// T36: cửa sổ mặc định = 6 completed months tính từ CURRENT_DATE bằng SQL
// (date_trunc, không Date JS) để không lệch ngày qua UTC/múi giờ.
export function completedMonthsWindow(months = 6, now = new Date()) {
  const endExclusive = new Date(now);
  endExclusive.setDate(1);
  const start = new Date(endExclusive);
  start.setMonth(start.getMonth() - months);
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  const end = new Date(endExclusive);
  end.setDate(end.getDate() - 1);
  const fmtEnd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { window_start: fmt(start), window_end_exclusive: fmt(endExclusive), to: fmtEnd(end) };
}
router.get('/', async (req, res) => {
  const db = getDb();
  const graceDays = parseInt(req.query.grace_days) || 0;
  const win = completedMonthsWindow(6);
  const to = req.query.to || win.to;
  const from = req.query.from || win.window_start;
  // Một nguồn sự thật: dự án đã có activities/BOQ v2 thì OTD tính trên
  // activities + khối lượng VERIFIED; chưa có mới đọc bảng legacy.
  const v2 = await collectV2Metrics(req.params.id);
  const useV2 = v2.detected.progress;
  // Ngày hoàn thành thực tế của activity = ngày khối lượng được VERIFY cuối
  // cùng, chỉ khi activity đã DONE. Không có bản ghi thì để NULL (không đoán).
  const source = useV2
    ? `(SELECT a.id, a.project_id, a.zone_id, a.planned_end AS plan_end_date,
              CASE WHEN a.status = 'DONE' THEN (
                SELECT MAX(pe.entry_date) FROM progress_entries pe
                 WHERE pe.activity_id = a.id AND pe.status = 'VERIFIED'
              ) END AS actual_end_date
         FROM activities a)`
    : `(SELECT csi.id, csi.project_id, csi.zone_id, csi.plan_end_date, csi.actual_end_date
         FROM construction_schedule_items csi)`;

  // OTD = số work item hoàn thành ON-TIME / tổng số work item có planned
  //  - on-time: actual_end_date IS NOT NULL AND actual_end_date <= plan_end_date + grace_days
  //  - on-time: actual_end_date IS NULL AND CURRENT_DATE <= plan_end_date + grace_days (vẫn trong hạn)
  const total = await db.prepare(`
    SELECT COUNT(*) as c FROM ${source} csi
    WHERE csi.project_id = $1 AND csi.plan_end_date IS NOT NULL
      AND csi.plan_end_date BETWEEN $2 AND $3
  `).getAsync(req.params.id, from, to);

  const onTime = await db.prepare(`
    SELECT COUNT(*) as c FROM ${source} csi
    WHERE csi.project_id = $1 AND csi.plan_end_date IS NOT NULL
      AND csi.plan_end_date BETWEEN $2 AND $3
      AND (
        (csi.actual_end_date IS NOT NULL AND csi.actual_end_date <= csi.plan_end_date + ($4 || ' days')::INTERVAL)
        OR (csi.actual_end_date IS NULL AND CURRENT_DATE <= csi.plan_end_date + ($4 || ' days')::INTERVAL)
      )
  `).getAsync(req.params.id, from, to, String(graceDays));

  const late = await db.prepare(`
    SELECT COUNT(*) as c FROM ${source} csi
    WHERE csi.project_id = $1 AND csi.plan_end_date IS NOT NULL
      AND csi.plan_end_date BETWEEN $2 AND $3
      AND (csi.actual_end_date IS NOT NULL AND csi.actual_end_date > csi.plan_end_date + ($4 || ' days')::INTERVAL)
  `).getAsync(req.params.id, from, to, String(graceDays));

  // By zone breakdown
  const byZone = await db.prepare(`
    SELECT csi.zone_id, z.code AS zone_code,
      COUNT(*) as total,
      SUM(CASE WHEN (csi.actual_end_date IS NOT NULL AND csi.actual_end_date <= csi.plan_end_date + ($4 || ' days')::INTERVAL)
                OR (csi.actual_end_date IS NULL AND CURRENT_DATE <= csi.plan_end_date + ($4 || ' days')::INTERVAL)
              THEN 1 ELSE 0 END) as on_time
    FROM ${source} csi
    LEFT JOIN zones z ON z.id = csi.zone_id
    WHERE csi.project_id = $1 AND csi.plan_end_date IS NOT NULL
      AND csi.plan_end_date BETWEEN $2 AND $3
    GROUP BY csi.zone_id, z.code
    ORDER BY z.code
  `).allAsync(req.params.id, from, to, String(graceDays));

  // Trend: đúng 6 tháng hoàn tất (generate_series, tháng không có hạng mục vẫn
  // hiện total 0 + otd_pct null — không 0% giả). Không gồm tháng hiện tại.
  const trend = await db.prepare(`
    WITH months AS (
      SELECT generate_series(
        date_trunc('month', CURRENT_DATE) - INTERVAL '6 months',
        date_trunc('month', CURRENT_DATE) - INTERVAL '1 month',
        INTERVAL '1 month'
      )::date AS month
    )
    SELECT m.month,
      COUNT(csi.id)::int AS total,
      SUM(CASE WHEN (csi.actual_end_date IS NOT NULL AND csi.actual_end_date <= csi.plan_end_date + ($2 || ' days')::INTERVAL)
                OR (csi.actual_end_date IS NULL AND CURRENT_DATE <= csi.plan_end_date + ($2 || ' days')::INTERVAL)
              THEN 1 ELSE 0 END)::int AS on_time
    FROM months m
    LEFT JOIN ${source} csi
      ON csi.project_id = $1 AND csi.plan_end_date IS NOT NULL
      AND date_trunc('month', csi.plan_end_date)::date = m.month
    GROUP BY 1
    ORDER BY 1
  `).allAsync(req.params.id, String(graceDays));

  // T36: hạng mục chưa biết kết quả — loại khỏi giải thích, nêu lý do riêng:
  // plan_end NULL (không đánh giá được) và unfinished quá hạn (chưa xong).
  const unknownPlan = await db.prepare(`
    SELECT COUNT(*) as c FROM ${source} csi
    WHERE csi.project_id = $1 AND csi.plan_end_date IS NULL
  `).getAsync(req.params.id);
  const pendingOverdue = await db.prepare(`
    SELECT COUNT(*) as c FROM ${source} csi
    WHERE csi.project_id = $1 AND csi.plan_end_date IS NOT NULL
      AND csi.plan_end_date BETWEEN $2 AND $3
      AND csi.actual_end_date IS NULL AND CURRENT_DATE > csi.plan_end_date + ($4 || ' days')::INTERVAL
  `).getAsync(req.params.id, from, to, String(graceDays));

  const totalC = Number(total.c);
  const onTimeC = Number(onTime.c);
  const lateC = Number(late.c);
  const unknownPlanC = Number(unknownPlan.c);
  const pendingC = Number(pendingOverdue.c);
  // T36: tổng 0 (xác nhận) → pct null + lý do, không 0% giả.
  const otdPct = totalC > 0 ? Math.round((onTimeC / totalC) * 1000) / 10 : null;
  const reason = totalC === 0
    ? { vi: 'Không có hạng mục nào đến hạn trong cửa sổ — chưa đủ dữ liệu tính OTD.', en: 'No items due in window — insufficient data for OTD.' }
    : pendingC > 0
      ? { vi: `${pendingC} hạng mục quá hạn chưa xong tính trong mẫu số.`, en: `${pendingC} overdue item(s) unfinished, counted in denominator.` }
      : null;

  res.json({
    project_id: Number(req.params.id),
    source: useV2 ? 'progress_v2' : 'legacy',
    from, to, grace_days: graceDays,
    window_start: win.window_start,
    window_end_exclusive: win.window_end_exclusive,
    otd_pct: otdPct,
    reason_vi: reason?.vi || null,
    reason_en: reason?.en || null,
    total: totalC,
    on_time: onTimeC,
    late: lateC,
    unknown_plan: unknownPlanC,
    pending_overdue: pendingC,
    by_zone: byZone.map(z => ({
      zone_id: z.zone_id,
      zone_code: z.zone_code,
      total: Number(z.total),
      on_time: Number(z.on_time),
      otd_pct: Number(z.total) > 0 ? Math.round((Number(z.on_time) / Number(z.total)) * 1000) / 10 : 0,
    })),
    trend: trend.map(t => ({
      month: t.month instanceof Date ? t.month.toISOString().slice(0, 10) : String(t.month).slice(0, 10),
      total: Number(t.total),
      on_time: Number(t.on_time),
      otd_pct: Number(t.total) > 0 ? Math.round((Number(t.on_time) / Number(t.total)) * 1000) / 10 : null,
    })),
  });
});

export default router;
