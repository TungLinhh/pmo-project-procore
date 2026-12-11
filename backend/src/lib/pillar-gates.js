// Pillar gate engine — SRS Mục 2.5 (ma trận liên thông) + 3.1 (gate-based
// logic, cấu hình được, không hard-code).
//
// 5 gates theo đúng Bảng Mục 2.5:
//   G1 shop → material     (duyệt bản vẽ mới được trình MSB)
//   G2 shop → manpower     (duyệt BPTC mới được huy động thi công)
//   G3 material → manpower (vật tư về đủ mới huy động hiệu quả)
//   G4 manpower → payment  (khối lượng hoàn thành → hồ sơ thanh toán)
//   G5 payment → material  (feedback: dòng tiền thu → đặt hàng đợt sau)
//
// Mỗi gate: enabled + threshold_pct do PMO cấu hình (bảng
// pillar_gate_configs; project_id = 0 là default cấp tenant).
// Ngưỡng mặc định dưới đây là điểm khởi đầu — PMO chỉnh theo loại dự án.
// Gate TẮT (enabled = false) = không chặn hiển thị (state DISABLED).
// Layer chưa đủ gate hiện "Chờ điều kiện" (SRS Mục 5), không phải số trống.
import { getDb } from '../db/index.js';
import { v2MetricValues } from './control-v2.js';
import { BUSINESS_TODAY_SQL } from './dates.js';
import {
  aliasLabel, classifySubmittal, resolveSources, sourceDetail,
  readMaterialSubmittals, readProcurementLines, readProgressActivities, readShopSubmittals,
} from './source-of-truth.js';

export const PILLARS = ['shop', 'material', 'manpower', 'payment'];


export const GATES = [
  {
    id: 'G1', from: 'shop', to: 'material', metric: 'shop_approved_pct',
    defaultThreshold: 80,
    label_vi: 'Duyệt bản vẽ mới được trình MSB',
    delay_vi: 'Độ trễ điển hình 1–3 tuần',
  },
  {
    id: 'G2', from: 'shop', to: 'manpower', metric: 'shop_approved_pct',
    defaultThreshold: 80,
    label_vi: 'Duyệt BPTC mới được huy động thi công',
    delay_vi: 'Tức thời – 1 tuần',
  },
  {
    id: 'G3', from: 'material', to: 'manpower', metric: 'material_arrived_pct',
    defaultThreshold: 70,
    label_vi: 'Vật tư về đủ mới huy động hiệu quả',
    delay_vi: '2–8 tuần theo loại vật tư',
  },
  {
    id: 'G4', from: 'manpower', to: 'payment', metric: 'schedule_done_pct',
    defaultThreshold: 1,
    label_vi: 'Khối lượng hoàn thành → hồ sơ thanh toán',
    delay_vi: '2–4 tuần',
  },
  {
    id: 'G5', from: 'payment', to: 'material', metric: 'payment_paid_pct',
    defaultThreshold: 50,
    label_vi: 'Dòng tiền thu → khả năng đặt hàng đợt sau (feedback)',
    delay_vi: 'Theo chu kỳ dòng tiền dự án',
  },
];

const pct = (done, total) => (total > 0 ? Math.round((done / total) * 1000) / 10 : 0);

// Đọc override cấu hình: project riêng trước, thiếu thì default tenant
// (project_id = 0). Không có row nào → dùng defaultThreshold trong GATES.
export async function loadGateConfigs(tenantId, projectId) {
  const db = getDb();
  const rows = await db.prepare(
    'SELECT * FROM pillar_gate_configs WHERE tenant_id = ? AND project_id IN (0, ?)'
  ).allAsync(tenantId, projectId);
  const byGate = new Map();
  for (const r of rows) {
    const key = `${r.from_pillar}->${r.to_pillar}`;
    // Row project riêng thắng row default tenant.
    if (!byGate.has(key) || Number(r.project_id) === Number(projectId)) byGate.set(key, r);
  }
  return byGate;
}

// Nhãn nguồn trả về client: khoá CŨ (UI đang đọc) giữ nguyên ý nghĩa, khoá
// tường minh theo miền nói đúng source/count/hidden_legacy. Project gate và
// work-item gate dùng chung một helper để không kể hai câu chuyện khác nhau
// về cùng một miền. (Khoá `payment` tường minh đè khoá chuỗi 'legacy' như
// shape hiện hành — output không đổi.)
function gateSources(resolved) {
  return {
    shop: aliasLabel('shop_submittals', resolved.shop_submittals),
    material: aliasLabel('procurement', resolved.procurement),
    schedule: aliasLabel('progress', resolved.progress),
    manpower: 'daily_reports',
    // NCR/sự cố chỉ có ở bảng mới — không có bảng legacy tương đương.
    quality: 'quality_v2',
    shop_submittals: sourceDetail(resolved.shop_submittals),
    material_submittals: sourceDetail(resolved.material_submittals),
    procurement: sourceDetail(resolved.procurement),
    progress: sourceDetail(resolved.progress),
    payment: sourceDetail(resolved.payment),
  };
}

// Metrics thật từ DB cho 1 project. Toàn COUNT/SUM — rẻ, chạy song song.
//
// `v2` (tuỳ chọn) là kết quả `collectV2Metrics()` đã đo trước. Mỗi miền đọc
// đúng một nguồn do `lib/source-of-truth.js` quyết định (shop submittal,
// material submittal, mua hàng, tiến độ); không tự chọn bảng và không cộng gộp
// hai nguồn (đếm trùng).
export async function collectGateMetrics(projectId, v2 = null) {
  const db = getDb();
  const resolved = v2?.sources?.resolved ?? await resolveSources(projectId, db);
  const m2 = v2 ? v2MetricValues(v2) : null;
  const q = (sql, ...params) => db.prepare(sql).getAsync(...params).then((r) => Number(r?.c || 0));

  const [
    shopRows, msbRows, procurementRows, progressRows,
    manpower7d, reports7d,
    prTotal, prPaid,
  ] = await Promise.all([
    readShopSubmittals(projectId, db, resolved),
    readMaterialSubmittals(projectId, db, resolved),
    readProcurementLines(projectId, db, resolved),
    readProgressActivities(projectId, db, resolved),
    db.prepare(
      `SELECT COALESCE(SUM(dm.headcount), 0) AS c FROM daily_manpower dm
       JOIN daily_reports dr ON dr.id = dm.daily_report_id
       WHERE dr.project_id = ? AND dr.report_date >= ${BUSINESS_TODAY_SQL} - INTERVAL '7 days'
         AND dr.status IS DISTINCT FROM 'CLOSED'
         AND COALESCE(dm.kind, 'labor') = 'labor'`
    ).getAsync(projectId).then((r) => Number(r?.c || 0)),
    db.prepare(
      `SELECT COUNT(*) AS c FROM daily_reports WHERE project_id = ? AND report_date >= ${BUSINESS_TODAY_SQL} - INTERVAL '7 days'`
    ).getAsync(projectId).then((r) => Number(r?.c || 0)),
    db.prepare(
      `SELECT COUNT(*) AS c FROM payment_requests pr
       JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id
       WHERE c.project_id = ?`
    ).getAsync(projectId).then((r) => Number(r?.c || 0)),
    db.prepare(
      `SELECT COUNT(*) AS c FROM payment_requests pr
       JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id
       WHERE c.project_id = ? AND pr.status = 'PAID'`
    ).getAsync(projectId).then((r) => Number(r?.c || 0)),
  ]);

  const shopClass = shopRows.map((row) => classifySubmittal(row));
  const msbClass = msbRows.map((row) => classifySubmittal(row));
  const shopTotal = shopRows.length;
  const shopApproved = shopClass.filter((c) => c.isApproved).length;
  const shopPending = shopClass.filter((c) => c.isPending).length;
  const msbTotal = msbRows.length;
  const msbApproved = msbClass.filter((c) => c.isApproved).length;
  const matTotal = procurementRows.length;
  const matArrived = procurementRows.filter((r) => r.delivered).length;
  const matDelayed = procurementRows.filter((r) => r.is_overdue).length;
  const schedTotal = progressRows.length;
  const schedDone = progressRows.filter((r) => r.is_done).length;
  const overdueItems = progressRows.filter((r) => r.is_overdue).length;
  const progressV2 = resolved.progress?.source === 'v2';
  // Tiến độ v2 đã là % trọng số (VALUE/DURATION); quy đổi về số hạng mục để giữ
  // shape cũ (`schedule_done`/`schedule_total`) mà không bịa danh sách.
  const schedPct = progressV2
    ? (m2?.earned_progress_pct ?? pct(schedDone, schedTotal))
    : pct(schedDone, schedTotal);

  return {
    shop_total: shopTotal,
    shop_approved: shopApproved,
    shop_pending: shopPending,
    shop_approved_pct: shopTotal > 0 ? pct(shopApproved, shopTotal) : null,
    msb_total: msbTotal, msb_approved: msbApproved, msb_approved_pct: pct(msbApproved, msbTotal),
    material_total: matTotal,
    material_arrived: matArrived,
    material_arrived_pct: pct(matArrived, matTotal),
    schedule_total: schedTotal,
    schedule_done: schedDone,
    schedule_done_pct: schedPct ?? 0,
    earned_progress_pct: m2?.earned_progress_pct ?? null,
    weight_basis: m2?.weight_basis ?? null,
    activities_total: progressV2 ? schedTotal : (m2?.activities_total ?? null),
    activities_done: progressV2 ? schedDone : (m2?.activities_done ?? null),
    overdue_items: overdueItems,
    ncr_open: m2?.ncr_open ?? null,
    ncr_overdue: m2?.ncr_overdue ?? null,
    incidents_open: m2?.incidents_open ?? null,
    material_delayed: matDelayed,
    manpower_7d: manpower7d, reports_7d: reports7d,
    pr_total: prTotal, pr_paid: prPaid, payment_paid_pct: pct(prPaid, prTotal),
    sources: gateSources(resolved),
  };
}

function metricValue(metrics, name) {
  const v = metrics[name];
  return v == null ? null : Number(v);
}

// Đánh giá 1 gate: DISABLED | OPEN | WAITING. Project chưa có dữ liệu nguồn
// (mẫu số = 0) → WAITING với lý do "chưa có dữ liệu", trừ khi gate bị tắt.
// override mang thêm scope (default|tenant|project) để UI hiển thị nguồn.
export function evaluateGate(def, metrics, override) {
  const enabled = override ? !!override.enabled : true;
  const threshold = override && override.threshold_pct != null
    ? Number(override.threshold_pct) : def.defaultThreshold;
  const scope = !override ? 'default' : (override.scope || (Number(override.project_id) === 0 ? 'tenant' : 'project'));
  if (!enabled) {
    return { ...def, enabled, threshold_pct: threshold, metric_value: metricValue(metrics, def.metric), state: 'DISABLED', reason_vi: 'Gate đang tắt (PMO cấu hình) — không chặn.', scope };
  }
  const value = metricValue(metrics, def.metric);
  const hasSource = hasSourceData(def.metric, metrics);
  if (!hasSource) {
    return { ...def, enabled, threshold_pct: threshold, metric_value: value, state: 'WAITING', reason_vi: 'Chưa có dữ liệu nguồn — cần nhập liệu trước.', reason_code: 'NO_SOURCE', scope };
  }
  if (value >= threshold) {
    return { ...def, enabled, threshold_pct: threshold, metric_value: value, state: 'OPEN', reason_vi: `Đạt ${value}% ≥ ngưỡng ${threshold}%.`, scope };
  }
  return { ...def, enabled, threshold_pct: threshold, metric_value: value, state: 'WAITING', reason_vi: `Mới ${value ?? 0}% < ngưỡng ${threshold}% (${def.delay_vi}).`, scope };
}

function hasSourceData(metric, m) {
  if (metric === 'shop_approved_pct') return m.shop_total > 0;
  if (metric === 'material_arrived_pct') return m.material_total > 0;
  if (metric === 'schedule_done_pct') return m.schedule_total > 0 || m.earned_progress_pct != null;
  if (metric === 'payment_paid_pct') return m.pr_total > 0;
  return true;
}

// Trạng thái lớp hiển thị SRS Mục 5:
//   L1 luôn READY. L2 READY khi G1 OPEN/DISABLED. L3 READY khi G2+G3
//   OPEN/DISABLED. L4 READY khi G4 OPEN/DISABLED (cần khối lượng hoàn thành).
//   G5 là feedback — chỉ cảnh báo trên L2, không chặn hiển thị.
export function evaluateLayers(gates) {
  const byId = new Map(gates.map((g) => [g.id, g]));
  const pass = (id) => { const g = byId.get(id); return !g || g.state !== 'WAITING'; };
  const blockers = (ids) => ids.filter((id) => byId.get(id)?.state === 'WAITING');
  const layers = [
    { layer: 1, pillar: 'shop', state: 'READY', blocked_by: [] },
    { layer: 2, pillar: 'material', state: pass('G1') ? 'READY' : 'WAITING', blocked_by: blockers(['G1']) },
    { layer: 3, pillar: 'manpower', state: pass('G2') && pass('G3') ? 'READY' : 'WAITING', blocked_by: blockers(['G2', 'G3']) },
    { layer: 4, pillar: 'payment', state: pass('G4') ? 'READY' : 'WAITING', blocked_by: blockers(['G4']) },
  ];
  const g5 = byId.get('G5');
  const feedback = g5 ? { state: g5.state, reason_vi: g5.reason_vi } : null;
  return { layers, feedback };
}

// Metrics theo từng hạng mục công việc — đọc qua CÙNG adapter source-of-truth
// như project gate (`collectGateMetrics` ở trên), không JOIN bảng legacy trực
// tiếp: mỗi miền chỉ tính đúng các dòng của nguồn đã chọn (v2 khi dự án có
// dòng đại diện v2, legacy khi chưa), không cộng gộp hai nguồn. Mỗi hạng mục
// trả kèm `sources` (cùng shape với project gate) và `data_quality`.
//
// Giới hạn phải khai báo, không bịa cách gắn: submittal gắn được work_item ở
// cả hai nguồn (cột `work_item_id` thật). Nhưng chuỗi PO/GRN và activities v2
// không có cột đó (activities chỉ gắn BOQ, BOQ không gắn work_item) — khi
// nguồn là v2, các dòng đó không quy được cho hạng mục nào. Thay vì JOIN
// legacy để giả vờ có số theo hạng mục, ta đếm 0 theo hạng mục và khai
// `WORK_ITEM_UNATTRIBUTABLE` trong data_quality (cùng mẫu HIDDEN_LEGACY_ROWS
// của control-v2: dòng bị ẩn phải được công bố, không nuốt im lặng).
// Thanh toán chưa có nguồn v2 (xem resolveSources) nên vẫn đọc
// payment_request_items theo work_item như cũ.
export async function collectWorkItemGateMetrics(projectId, workItemId = null, resolvedArg = null) {
  const db = getDb();
  const resolved = resolvedArg ?? await resolveSources(projectId, db);
  const sources = gateSources(resolved);
  const byWorkItem = (rows) => {
    const map = new Map();
    for (const row of rows) {
      if (row.work_item_id == null) continue;
      const id = Number(row.work_item_id);
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(row);
    }
    return map;
  };
  const approvedCount = (rows) => rows.filter((r) => classifySubmittal(r).isApproved).length;

  const [workItems, shopRows, msbRows, procurementRows, progressRows, paymentRows] = await Promise.all([
    db.prepare(
      `SELECT wi.id, wi.code, wi.name_vi FROM work_items wi
        WHERE wi.project_id = ?${workItemId ? ' AND wi.id = ?' : ''}
        ORDER BY wi.code, wi.id LIMIT 500`,
    ).allAsync(...(workItemId ? [projectId, workItemId] : [projectId])),
    readShopSubmittals(projectId, db, resolved),
    readMaterialSubmittals(projectId, db, resolved),
    readProcurementLines(projectId, db, resolved),
    readProgressActivities(projectId, db, resolved),
    db.prepare(
      `SELECT pri.work_item_id,
              COUNT(DISTINCT pri.id)::int AS pr_total,
              COUNT(DISTINCT pri.id) FILTER (WHERE pr.status = 'PAID')::int AS pr_paid
         FROM payment_request_items pri
         JOIN payment_requests pr ON pr.id = pri.payment_request_id
         JOIN work_items wi ON wi.id = pri.work_item_id AND wi.project_id = ?
        GROUP BY pri.work_item_id`,
    ).allAsync(projectId),
  ]);

  const shopBy = byWorkItem(shopRows);
  const msbBy = byWorkItem(msbRows);
  const procurementBy = byWorkItem(procurementRows);
  const progressBy = byWorkItem(progressRows);
  const paymentBy = new Map(paymentRows.map((r) => [Number(r.work_item_id), r]));

  const dataQuality = [];
  for (const [domain, resolution] of Object.entries(resolved)) {
    if (resolution.hidden_legacy > 0) {
      dataQuality.push({ code: 'HIDDEN_LEGACY_ROWS', domain, count: resolution.hidden_legacy });
    }
    if (resolution.hidden_v2 > 0) {
      dataQuality.push({ code: 'HIDDEN_V2_ROWS', domain, count: resolution.hidden_v2 });
    }
  }
  // Mọi miền: dòng không gắn được work_item (kể cả legacy có WI null) đều khai.
  const nullProc = procurementRows.filter((r) => r.work_item_id == null).length;
  if (nullProc > 0) dataQuality.push({ code: 'WORK_ITEM_UNATTRIBUTABLE', domain: 'procurement', count: nullProc });
  const nullProg = progressRows.filter((r) => r.work_item_id == null).length;
  if (nullProg > 0) dataQuality.push({ code: 'WORK_ITEM_UNATTRIBUTABLE', domain: 'progress', count: nullProg });
  // Dòng submittal không gắn work_item cũng bị byWorkItem bỏ qua — khai báo
  // như các miền khác thay vì nuốt im lặng (verify defect #1).
  const nullShop = shopRows.filter((r) => r.work_item_id == null).length;
  if (nullShop > 0) dataQuality.push({ code: 'WORK_ITEM_UNATTRIBUTABLE', domain: 'shop_submittals', count: nullShop });
  const nullMsb = msbRows.filter((r) => r.work_item_id == null).length;
  if (nullMsb > 0) dataQuality.push({ code: 'WORK_ITEM_UNATTRIBUTABLE', domain: 'material_submittals', count: nullMsb });

  return workItems.map((wi) => {
    const id = Number(wi.id);
    const shop = shopBy.get(id) || [];
    const msb = msbBy.get(id) || [];
    const procurement = procurementBy.get(id) || [];
    const progress = progressBy.get(id) || [];
    const payment = paymentBy.get(id) || { pr_total: 0, pr_paid: 0 };
    const shopApproved = approvedCount(shop);
    const msbApproved = approvedCount(msb);
    const materialArrived = procurement.filter((r) => r.delivered).length;
    const scheduleDone = progress.filter((r) => r.is_done).length;
    return {
      work_item_id: id,
      code: wi.code,
      name_vi: wi.name_vi,
      metrics: {
        shop_total: shop.length, shop_approved: shopApproved, shop_approved_pct: pct(shopApproved, shop.length),
        msb_total: msb.length, msb_approved: msbApproved, msb_approved_pct: pct(msbApproved, msb.length),
        material_total: procurement.length, material_arrived: materialArrived, material_arrived_pct: pct(materialArrived, procurement.length),
        schedule_total: progress.length, schedule_done: scheduleDone, schedule_done_pct: pct(scheduleDone, progress.length),
        pr_total: Number(payment.pr_total || 0), pr_paid: Number(payment.pr_paid || 0), payment_paid_pct: pct(Number(payment.pr_paid || 0), Number(payment.pr_total || 0)),
      },
      sources,
      data_quality: dataQuality,
    };
  });
}

export async function getPillarGates(tenantId, projectId, workItemId = null) {
  const { collectV2Metrics } = await import('./control-v2.js');
  const [v2, overrides] = await Promise.all([
    collectV2Metrics(projectId),
    loadGateConfigs(tenantId, projectId),
  ]);
  const metrics = await collectGateMetrics(projectId, v2);
  const gates = GATES.map((def) =>
    evaluateGate(def, metrics, overrides.get(`${def.from}->${def.to}`) || null)
  );
  const { layers, feedback } = evaluateLayers(gates);
  const workItemMetrics = await collectWorkItemGateMetrics(projectId, workItemId, v2?.sources?.resolved ?? null);
  const workItems = workItemMetrics.map((row) => {
    const itemGates = GATES.map((def) => {
      const gate = evaluateGate(def, row.metrics, overrides.get(`${def.from}->${def.to}`) || null);
      // WAITING vì không quy được cho hạng mục (domain có WORK_ITEM_UNATTRIBUTABLE)
      // khác bản chất với chưa có dữ liệu nguồn — nói rõ thay vì "chưa nhập liệu".
      const domainByGate = { G1: 'shop_submittals', G2: 'shop_submittals', G3: 'procurement', G4: 'progress' };
      const domain = domainByGate[def.id];
      if (gate.state === 'WAITING' && domain
        && row.data_quality?.some((d) => d.code === 'WORK_ITEM_UNATTRIBUTABLE' && d.domain === domain)
        && gate.reason_code === 'NO_SOURCE') {
        return { ...gate, reason_vi: 'Chưa quy được cho hạng mục này (thiếu liên kết work_item) — xem data_quality.', unattributable: true };
      }
      return gate;
    });
    const itemLayers = evaluateLayers(itemGates);
    return {
      work_item_id: row.work_item_id,
      code: row.code,
      name_vi: row.name_vi,
      layers: itemLayers.layers,
      gates: itemGates,
      feedback: itemLayers.feedback,
      metrics: row.metrics,
      sources: row.sources,
      data_quality: row.data_quality,
    };
  });
  return {
    project_id: Number(projectId),
    work_item_id: workItemId ? Number(workItemId) : null,
    layers,
    gates,
    feedback,
    metrics,
    data_quality: v2?.data_quality ?? [],
    work_items: workItems,
  };
}
