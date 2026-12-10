// Dashboard — portfolio KPI rollup

import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { requireFeature, requireAnyFeature } from '../lib/entitlements.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { getProjectHealth } from '../lib/health.js';
import { BUSINESS_TODAY_SQL } from '../lib/dates.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

// Roll-up đa dự án: cache ngắn theo tenant (10s). NFR cho phép KPI trễ nên
// cache trong-memory là hợp lệ; key gồm tenant, user, role nên PM/PMO không nhận dữ liệu của người khác.
//
// Map không tự hết hạn: bản cũ chỉ `.set()` nên mỗi tenant/user/kỳ nằm lại
// vĩnh viễn (bug 5.7). Nay entry hết TTL bị quét mỗi lần ghi và bị xoá khi đọc
// trượt, nên kích thước Map chỉ quanh số request trong 10 giây, không phình
// theo thời gian chạy. ?fresh=1 vẫn bỏ qua cache hoàn toàn.
const _portfolioCache = new Map();
const PORTFOLIO_TTL_MS = 10_000;

const _expired = (entry, now) => now - entry.at >= PORTFOLIO_TTL_MS;

// Quét khi ghi thay vì timer nền: mỗi lần ghi là một lần dọn, chi phí O(số entry
// còn sống). Export để bài kiểm đo được kích thước Map mà không cần chọc vào
// tiến trình server.
export function sweepPortfolioCache(now = Date.now()) {
  for (const [key, entry] of _portfolioCache) if (_expired(entry, now)) _portfolioCache.delete(key);
  return _portfolioCache.size;
}

export function portfolioCacheGet(key, now = Date.now()) {
  const entry = _portfolioCache.get(key);
  if (!entry) return undefined;
  if (_expired(entry, now)) { _portfolioCache.delete(key); return undefined; }
  return entry;
}

export function portfolioCacheSet(key, data, now = Date.now()) {
  sweepPortfolioCache(now);
  _portfolioCache.set(key, { at: now, data });
}

export function portfolioCacheSize() { return _portfolioCache.size; }

async function visibleProjects(db, user) {
  const projects = await db.prepare(
    "SELECT * FROM projects WHERE tenant_id = ? AND status = 'ACTIVE' ORDER BY id",
  ).allAsync(user.tenant_id);
  const visible = [];
  for (const project of projects) {
    if (await checkProjectAccess(user, project.id)) visible.push(project);
  }
  return visible;
}

// Số dự án đã đóng user được thấy — dashboard phải minh bạch là đang thiếu
// các dự án dừng (nghĩa vụ của chúng vẫn chạy, xem attention theo project).
async function visibleClosedCount(db, user) {
  if (user.role === 'admin' || user.is_ceo) {
    const row = await db.prepare(
      "SELECT count(*)::int AS n FROM projects WHERE tenant_id = ? AND status = 'CLOSED'",
    ).getAsync(user.tenant_id);
    return Number(row?.n || 0);
  }
  const isPm = user.role === 'pm';
  const row = await db.prepare(
    `SELECT count(*)::int AS n FROM projects p
     WHERE p.tenant_id = ? AND p.status = 'CLOSED'
       AND ((${isPm} AND p.pm_user_id = ?) OR EXISTS (
         SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?))`,
  ).getAsync(user.tenant_id, user.id, user.id);
  return Number(row?.n || 0);
}

function healthRollup(rows) {
  const counts = { green: 0, yellow: 0, red: 0, unknown: 0 };
  for (const row of rows) {
    const level = row?.overall || 'unknown';
    if (counts[level] != null) counts[level] += 1;
    else counts.unknown += 1;
  }
  return { ...counts, total: rows.length };
}

// GET /api/dashboard — tổng hợp nhanh (portrait toàn tenant)
// Every count is tenant-scoped (joins projects where the table has no
// tenant_id). Unscoped counts leaked cross-tenant rows — fixed Phase A.
router.get('/', async (req, res) => {
  const db = getDb();
  const visible = await visibleProjects(db, req.user);
  const projectsClosed = await visibleClosedCount(db, req.user);
  const ids = visible.map((project) => project.id);
  const scope = 'project_id = ANY($1)';
  const [kpiActive, materialsPending, submittalsOverdue, sdPending, manpowerToday, issuesOpen, highIssues, healthRows] = await Promise.all([
    db.prepare(`SELECT COUNT(*) as c FROM kpi_targets WHERE ${scope} AND effective_to IS NULL`).getAsync(ids),
    // Pha 9: đọc mô hình v2, không còn bảng legacy. `submittals_overdue` =
    // hồ sơ chờ duyệt quá 14 ngày (quy tắc sản phẩm, không phải SLA cấu hình).
    db.prepare(`SELECT COUNT(*) as c FROM material_requests WHERE ${scope} AND status NOT IN ('CLOSED', 'CANCELLED')`).getAsync(ids),
    db.prepare(`SELECT COUNT(*) as c FROM submittals WHERE ${scope} AND status IN ('SUBMITTED', 'REVIEWING') AND submitted_at < now() - interval '14 days'`).getAsync(ids),
    db.prepare(`SELECT COUNT(*) as c FROM submittals WHERE ${scope} AND type = 'SHOP_DRAWING' AND status IN ('DRAFT', 'SUBMITTED', 'REVIEWING')`).getAsync(ids),
    db.prepare(`SELECT COALESCE(SUM(dm.headcount), 0) as c FROM daily_manpower dm JOIN daily_reports dr ON dr.id = dm.daily_report_id WHERE dr.project_id = ANY($1) AND dr.report_date = ${BUSINESS_TODAY_SQL} AND dr.status IS DISTINCT FROM 'CLOSED'`).getAsync(ids),
    db.prepare(`SELECT COUNT(*) as c FROM issues WHERE ${scope} AND status NOT IN ('CLOSED', 'RESOLVED')`).getAsync(ids),
    db.prepare(`SELECT COUNT(*) as c FROM issues WHERE ${scope} AND severity = 'HIGH' AND status NOT IN ('CLOSED', 'RESOLVED')`).getAsync(ids),
    Promise.all(visible.map((project) => getProjectHealth(req.user.tenant_id, project.id))),
  ]);
  const v2Agg = healthRows.reduce((acc, row) => {
    const m = row?.metrics || {};
    acc.ncrs_open += Number(m.ncr_open) || 0;
    acc.submittals_v2_pending += Number(m.shop_pending) || 0;
    acc.po_lines_overdue += Number(m.material_lines_overdue) || 0;
    return acc;
  }, { ncrs_open: 0, submittals_v2_pending: 0, po_lines_overdue: 0 });
  res.json({
    tenant_id: req.user.tenant_id,
    projects_active: visible.length,
    projects_closed: projectsClosed,
    project_codes: visible.map((project) => project.code),
    kpi_active: kpiActive.c,
    materials_pending: materialsPending.c,
    submittals_overdue: submittalsOverdue.c,
    shop_drawings_pending: sdPending.c,
    manpower_today: manpowerToday.c,
    issues_open: issuesOpen.c,
    issues_high: highIssues.c,
    // v2 (additive): NCR đang mở, submittal chờ duyệt, dòng PO quá hạn giao.
    ncrs_open: v2Agg.ncrs_open,
    submittals_v2_pending: v2Agg.submittals_v2_pending,
    po_lines_overdue: v2Agg.po_lines_overdue,
    health_rollup: healthRollup(healthRows),
    timestamp: new Date().toISOString(),
  });
});

router.get('/portfolio-kpi', requireAnyFeature('portfolio-read', 'portfolio'), async (req, res) => {
  const db = getDb();
  const fresh = req.query.fresh === '1';
  const key = `t:${req.user.tenant_id}:u:${req.user.id}:r:${req.user.is_ceo ? 'ceo' : req.user.role}`;
  const now = Date.now();
  const hit = portfolioCacheGet(key, now);
  // NFR cho phép KPI trễ (tối thiểu 24h GĐ1) — cache 10s/tenant cắt toàn bộ
  // truy vấn lặp khi CEO/PMO mở roll-up đa dự án liên tục. ?fresh=1 bỏ qua
  // cache (cho test/assert nội dung). Key theo tenant nên không leak chéo.
  if (!fresh && hit && now - hit.at < PORTFOLIO_TTL_MS) {
    res.set('X-Cache', 'HIT');
    res.set('Cache-Control', 'private, max-age=10');
    return res.json(hit.data);
  }
  const projs = await visibleProjects(db, req.user);
  const ids = projs.map((p) => p.id);
  // Gộp N×12 query (N dự án) thành 6 query GROUP BY — shape trả về giữ nguyên
  // byte-for-byte so với bản N+1 (kể cả tên field materials.pending đếm trên
  // material_submittals — quirk cũ, giữ để UI khỏi đổi).
  const byId = (rows, key = 'project_id') => {
    const m = new Map();
    for (const r of rows) m.set(Number(r[key]), r);
    return m;
  };
  const num = (v) => Number(v) || 0;
  const [kpis, mats, subs, shops, men, iss] = await Promise.all([
    ids.length ? db.prepare(
      `SELECT project_id, COUNT(*) AS total,
              COUNT(*) FILTER (WHERE effective_to IS NULL AND kpi_code LIKE 'OTD%') AS on_time,
              COUNT(*) FILTER (WHERE effective_to IS NULL) AS eff_total
       FROM kpi_targets WHERE project_id = ANY($1) GROUP BY project_id`
    ).allAsync(ids) : [],
    ids.length ? db.prepare(
      `SELECT project_id, COUNT(*) AS total FROM material_requests
       WHERE project_id = ANY($1) GROUP BY project_id`
    ).allAsync(ids) : [],
    ids.length ? db.prepare(
      `SELECT project_id, COUNT(*) AS total,
              COUNT(*) FILTER (WHERE status IN ('SUBMITTED', 'REVIEWING')) AS pending,
              COUNT(*) FILTER (WHERE status NOT IN ('CLOSED', 'CANCELLED')) AS active,
              COUNT(*) FILTER (WHERE status IN ('SUBMITTED', 'REVIEWING')
                AND submitted_at < now() - interval '14 days') AS overdue
       FROM submittals WHERE project_id = ANY($1) AND type = 'MATERIAL' GROUP BY project_id`
    ).allAsync(ids) : [],
    ids.length ? db.prepare(
      `SELECT project_id, COUNT(*) AS total,
              COUNT(*) FILTER (WHERE status IN ('APPROVED', 'APPROVED_WITH_COMMENTS')) AS approved
       FROM submittals WHERE project_id = ANY($1) AND type = 'SHOP_DRAWING' GROUP BY project_id`
    ).allAsync(ids) : [],
    ids.length ? db.prepare(
      `SELECT dr.project_id AS project_id, COALESCE(SUM(dm.headcount), 0) AS c
       FROM daily_manpower dm JOIN daily_reports dr ON dr.id = dm.daily_report_id
       WHERE dr.project_id = ANY($1) AND dr.report_date = ${BUSINESS_TODAY_SQL} AND dr.status IS DISTINCT FROM 'CLOSED' GROUP BY dr.project_id`
    ).allAsync(ids) : [],
    ids.length ? db.prepare(
      `SELECT project_id,
              COUNT(*) FILTER (WHERE status NOT IN ('CLOSED', 'RESOLVED')) AS open,
              COUNT(*) FILTER (WHERE severity = 'HIGH' AND status NOT IN ('CLOSED', 'RESOLVED')) AS high
       FROM issues WHERE project_id = ANY($1) GROUP BY project_id`
    ).allAsync(ids) : [],
  ]);
  const kpiM = byId(kpis), matM = byId(mats), subM = byId(subs),
        shopM = byId(shops), menM = byId(men), issM = byId(iss);
  const healthRows = await Promise.all(projs.map((project) =>
    getProjectHealth(req.user.tenant_id, project.id).catch(() => ({ overall: 'unknown' })),
  ));
  const healthById = new Map(projs.map((project, index) => [Number(project.id), healthRows[index]]));
  const out = projs.map((p) => {
    const k = kpiM.get(p.id) || {}, m = matM.get(p.id) || {}, s = subM.get(p.id) || {},
          d = shopM.get(p.id) || {}, w = menM.get(p.id) || {}, o = issM.get(p.id) || {};
    const health = healthById.get(Number(p.id)) || { overall: 'unknown' };
    const hm = health.metrics || {};
    return {
      project: p,
      kpi: { on_time: num(k.on_time), total: num(k.eff_total) },
      materials: { total: num(m.total), pending: num(s.active), overdue: num(s.overdue) },
      submittals: { total: num(s.total), pending: num(s.pending) },
      shop_drawings: { total: num(d.total), approved: num(d.approved) },
      manpower_today: num(w.c),
      issues: { open: num(o.open), high: num(o.high) },
      // v2 (additive): số liệu nghiệp vụ mới, null khi dự án chưa nhập.
      v2: {
        earned_progress_pct: hm.earned_progress_pct ?? null,
        weight_basis: hm.weight_basis ?? null,
        activities_total: hm.activities_total ?? null,
        activities_done: hm.activities_done ?? null,
        submittals_total: hm.shop_total ?? null,
        submittals_approved: hm.shop_approved ?? null,
        submittals_pending: hm.shop_pending ?? null,
        material_lines_total: hm.material_total ?? null,
        material_lines_arrived: hm.material_arrived ?? null,
        ncr_open: hm.ncr_open ?? null,
        incidents_open: hm.incidents_open ?? null,
        sources: health.sources || {},
      },
      health,
    };
  });
  portfolioCacheSet(key, out, now);
  res.set('X-Cache', 'MISS');
  res.set('Cache-Control', 'private, max-age=10');
  res.json(out);
});

export default router;
