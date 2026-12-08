// Health signals — SRS FR-1.6: đèn xanh/vàng/đỏ theo ngưỡng cấu hình được.
// Mỗi metric: direction cố định + yellow_at/red_at (default dưới đây mirror
// đúng logic cứng cũ của ControlCenter để hành vi mặc định không đổi).
// Override: row project riêng thắng row tenant (project_id = 0).
import { getDb } from '../db/index.js';
import { collectGateMetrics } from './pillar-gates.js';
import { collectV2Metrics } from './control-v2.js';
import { progressFractionSql } from './progress-presentation.js';

export const THRESHOLDS = [
  { metric: 'overdue_items', direction: 'high_bad', yellow_at: 1, red_at: 6, label_vi: 'Hạng mục trễ tiến độ' },
  { metric: 'approval_pct', direction: 'low_bad', yellow_at: 90, red_at: 50, label_vi: '% duyệt shopdrawing' },
  { metric: 'payment_overdue', direction: 'high_bad', yellow_at: 1, red_at: 3, label_vi: 'Thanh toán quá hạn' },
  { metric: 'material_delayed', direction: 'high_bad', yellow_at: 1, red_at: 5, label_vi: 'Vật tư chậm/trọng yếu' },
  { metric: 'ncr_open', direction: 'high_bad', yellow_at: 1, red_at: 5, label_vi: 'NCR đang mở' },
];

const byMetric = new Map(THRESHOLDS.map((t) => [t.metric, t]));
export const knownMetric = (m) => byMetric.has(m);

// green | yellow | red. high_bad: v<yellow→green, v<red→yellow, else red.
// low_bad: v<red→red, v<yellow→yellow, else green.
export function evaluateLevel(def, value) {
  const v = Number(value) || 0;
  if (def.direction === 'high_bad') {
    if (v < def.yellow_at) return 'green';
    if (v < def.red_at) return 'yellow';
    return 'red';
  }
  if (v < def.red_at) return 'red';
  if (v < def.yellow_at) return 'yellow';
  return 'green';
}

export function validateThreshold(metric, yellow_at, red_at) {
  const def = byMetric.get(metric);
  if (!def) return `Unknown metric (must be ${[...byMetric.keys()].join('|')})`;
  const y = Number(yellow_at), r = Number(red_at);
  if (!Number.isFinite(y) || !Number.isFinite(r)) return 'yellow_at/red_at must be numbers';
  if (def.direction === 'high_bad' && y > r) return 'high_bad needs yellow_at <= red_at';
  if (def.direction === 'low_bad' && r > y) return 'low_bad needs red_at <= yellow_at';
  return null;
}

export async function loadThresholds(tenantId, projectId) {
  const db = getDb();
  const rows = await db.prepare(
    'SELECT * FROM health_thresholds WHERE tenant_id = ? AND project_id IN (0, ?)'
  ).allAsync(tenantId, projectId);
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.metric) || Number(r.project_id) === Number(projectId)) out.set(r.metric, r);
  }
  return out;
}

const eff = (overrides, metric) => {
  const base = byMetric.get(metric);
  const o = overrides.get(metric);
  return {
    metric, direction: base.direction, label_vi: base.label_vi,
    yellow_at: o ? Number(o.yellow_at) : base.yellow_at,
    red_at: o ? Number(o.red_at) : base.red_at,
    scope: o ? (Number(o.project_id) === 0 ? 'tenant' : 'project') : 'default',
  };
};

// Số liệu bổ sung ngoài collectGateMetrics: payment quá hạn + vật tư chậm.
// Vật tư chậm: dùng PO/GRN v2 khi dự án đã có đơn đặt hàng; chưa có thì giữ
// định nghĩa cũ (materials quá 30 ngày) để dự án legacy không đổi hành vi.
export async function collectHealthMetrics(projectId, v2 = null) {
  const db = getDb();
  const metricsV2 = v2 || await collectV2Metrics(projectId);
  const gates = await collectGateMetrics(projectId, metricsV2);
  const [payOverdue, legacyMatDelayed, legacyOverdue] = await Promise.all([
    db.prepare(
      `SELECT COUNT(*) AS c FROM payment_requests pr
       JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id
       WHERE c.project_id = ? AND pr.status != 'PAID'
         AND pr.due_date IS NOT NULL AND pr.due_date < CURRENT_DATE`
    ).getAsync(projectId).then((r) => Number(r?.c || 0)),
    gates.sources?.material === 'legacy'
      ? db.prepare(
        `SELECT COUNT(*) AS c FROM materials
         WHERE project_id = ? AND procurement_status NOT IN ('DELIVERED', 'ACCEPTED')
           AND COALESCE(expected_delivery_at, created_at::date) < CURRENT_DATE - INTERVAL '30 days'`
      ).getAsync(projectId).then((r) => Number(r?.c || 0))
      : 0,
    gates.sources?.schedule === 'legacy'
      ? db.prepare(
        `SELECT COUNT(*) AS c FROM construction_schedule_items
         WHERE project_id = ? AND ${progressFractionSql('progress_pct')} < 1
           AND plan_end_date IS NOT NULL AND plan_end_date < CURRENT_DATE`
      ).getAsync(projectId).then((r) => Number(r?.c || 0))
      : 0,
  ]);
  return {
    ...gates,
    payment_overdue: payOverdue,
    material_delayed: gates.material_delayed ?? legacyMatDelayed,
    overdue_items: gates.overdue_items ?? legacyOverdue,
    v2: metricsV2,
  };
}

const worst = (levels) => (levels.includes('red') ? 'red' : levels.includes('yellow') ? 'yellow' : 'green');

export async function getProjectHealth(tenantId, projectId, v2 = null) {
  const [metricsV2, overrides] = await Promise.all([
    v2 || collectV2Metrics(projectId),
    loadThresholds(tenantId, projectId),
  ]);
  const metrics = await collectHealthMetrics(projectId, metricsV2);
  const valueOf = {
    // v2 đã trả số hạng mục trễ theo `activities`; legacy tính trong
    // collectHealthMetrics. Không đọc lại bảng cũ khi v2 đã có nguồn.
    overdue_items: metrics.overdue_items ?? 0,
    approval_pct: metrics.shop_approved_pct,
    payment_overdue: metrics.payment_overdue,
    material_delayed: metrics.material_delayed,
    ncr_open: metrics.ncr_open ?? 0,
  };
  const pillars = {
    shop: 'approval_pct',
    material: 'material_delayed',
    manpower: 'overdue_items',
    payment: 'payment_overdue',
    quality: 'ncr_open',
  };
  const signals = {};
  for (const [pillar, metric] of Object.entries(pillars)) {
    const def = eff(overrides, metric);
    signals[pillar] = { ...def, value: valueOf[metric], level: evaluateLevel(def, valueOf[metric]) };
  }
  return {
    project_id: Number(projectId),
    overall: worst(Object.values(signals).map((s) => s.level)),
    signals,
    sources: metrics.sources,
    metrics: {
      overdue_items: metrics.overdue_items ?? null,
      approval_pct: metrics.shop_approved_pct,
      payment_overdue: metrics.payment_overdue,
      material_delayed: metrics.material_delayed,
      ncr_open: metrics.ncr_open ?? null,
      // Số liệu v2 dùng trực tiếp trên ControlCenter; null = chưa có nguồn.
      earned_progress_pct: metrics.earned_progress_pct ?? null,
      weight_basis: metrics.weight_basis ?? null,
      activities_total: metrics.activities_total ?? null,
      activities_done: metrics.activities_done ?? null,
      shop_total: metrics.shop_total ?? null,
      shop_approved: metrics.shop_approved ?? null,
      shop_approved_pct: metrics.shop_approved_pct,
      shop_pending: metrics.v2?.submittals?.pending ?? null,
      material_total: metrics.material_total ?? null,
      material_arrived: metrics.material_arrived ?? null,
      material_arrived_pct: metrics.material_arrived_pct,
      material_lines_overdue: metrics.v2?.procurement?.lines_overdue ?? null,
      ncr_overdue: metrics.ncr_overdue ?? null,
      incidents_open: metrics.incidents_open ?? null,
    },
    data_quality: metricsV2.data_quality || [],
  };
}

export async function getEffectiveThresholds(tenantId, projectId) {
  const overrides = await loadThresholds(tenantId, projectId);
  return THRESHOLDS.map((t) => eff(overrides, t.metric));
}
