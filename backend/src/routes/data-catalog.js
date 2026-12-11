import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { errorBody } from '../lib/error-body.js';
import { qualityGapRows } from '../lib/data-readiness/quality.js';
import { getEntitlements, hasFeature } from '../lib/entitlements.js';
import { canAccess } from '../lib/permissions.js';
import { resolveSources, sourceDetail } from '../lib/source-of-truth.js';

// T37: dataset → matrix module (cùng ánh xạ với permission-middleware).
// Summary chỉ trả total cho dataset mà role được đọc — vai trò bị ẩn thấy
// available:false + total:null (không rò số liệu), không 403 cả hub.
const DATASET_MODULES = {
  projects: null, // membership-scoped sẵn, không gate thêm
  schedule: 'schedule',
  'work-items': 'work_item',
  submittals: 'shop',
  'material-requests': 'material',
  payments: 'payment',
  manpower: 'daily_report',
  'daily-reports': 'daily_report',
  departments: 'master_data',
  'department-mappings': 'work_item',
  'data-quality': 'schedule',
  uploads: 'file_upload',
  'bim-models': 'file_upload',
};

const router = Router({ mergeParams: true });
router.use(requireAuth, permissionMiddleware);

// Every dataset has an explicit scope, search surface and sortable columns.
// SQL identifiers never come from the request. Project queries require the
// same access check as the operational routes before touching project rows.
const TABLES = {
  projects: {
    scope: 'projects', from: 'projects p', where: (req) => {
      const global = req.user.role === 'admin' || req.user.is_ceo;
      return {
        sql: global ? 'p.tenant_id = ?' : 'p.tenant_id = ? AND (p.pm_user_id = ? OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ?))',
        params: global ? [req.user.tenant_id] : [req.user.tenant_id, req.user.id, req.user.id],
      };
    },
    select: 'p.id, p.code, p.name_vi, p.name_en, p.package, p.status, p.start_date, p.end_date, p.created_at',
    search: ['p.code', 'p.name_vi', 'p.name_en'],
    sort: { id: 'p.id', code: 'p.code', name: 'p.name_vi', status: 'p.status', start: 'p.start_date', end: 'p.end_date', created: 'p.created_at' },
    filters: { status: 'p.status' },
    last: 'p.created_at',
  },
  schedule: {
    scope: 'project', from: 'construction_schedule_items csi LEFT JOIN zones z ON z.id = csi.zone_id LEFT JOIN work_items wi ON wi.id = csi.work_item_id',
    where: () => ({ sql: 'csi.project_id = ?', params: [] }),
    select: 'csi.id, COALESCE(wi.code, csi.source_sheet) AS code, csi.name_vi, csi.status, z.code AS zone_code, csi.progress_pct, csi.plan_start_date, csi.plan_end_date, csi.actual_start_date, csi.actual_end_date, csi.plan_duration_days, csi.created_at',
    search: ['wi.code', 'csi.source_sheet', 'csi.name_vi', 'csi.name_en', 'z.code'],
    sort: { id: 'csi.id', code: 'wi.code', name: 'csi.name_vi', status: 'csi.status', start: 'csi.plan_start_date', end: 'csi.plan_end_date', progress: 'csi.progress_pct', created: 'csi.created_at' },
    filters: { status: 'csi.status' },
    last: 'csi.created_at',
  },
  'work-items': {
    scope: 'project', from: 'work_items wi LEFT JOIN zones z ON z.id = wi.zone_id',
    where: () => ({ sql: 'wi.project_id = ?', params: [] }),
    select: 'wi.id, wi.code, wi.name_vi, wi.name_en, wi.item_type, wi.unit, wi.planned_qty, wi.actual_qty, wi.progress_pct, z.code AS zone_code, wi.created_at',
    search: ['wi.code', 'wi.name_vi', 'wi.name_en', 'z.code'],
    sort: { id: 'wi.id', code: 'wi.code', name: 'wi.name_vi', type: 'wi.item_type', progress: 'wi.progress_pct', created: 'wi.created_at' },
    last: 'wi.created_at',
  },
  submittals: {
    scope: 'project', from: 'submittals s LEFT JOIN zones z ON z.id = s.zone_id LEFT JOIN work_items wi ON wi.id = s.work_item_id',
    where: () => ({ sql: 's.project_id = ?', params: [] }),
    select: 's.id, s.code, COALESCE(s.title_vi, s.title_en) AS name_vi, s.type, s.status, z.code AS zone_code, wi.code AS work_item_code, s.submitted_at, s.approved_at, s.created_at',
    search: ['s.code', 's.title_vi', 's.title_en', 'z.code', 'wi.code'],
    sort: { id: 's.id', code: 's.code', name: 's.title_vi', status: 's.status', submitted: 's.submitted_at', created: 's.created_at' },
    filters: { status: 's.status' },
    last: 's.created_at',
  },
  'material-requests': {
    scope: 'project', from: 'material_requests mr LEFT JOIN zones z ON z.id = mr.zone_id',
    where: () => ({ sql: 'mr.project_id = ?', params: [] }),
    select: 'mr.id, mr.code, mr.note, mr.need_date, mr.priority, mr.status, z.code AS zone_code, mr.created_at',
    search: ['mr.code', 'mr.note', 'z.code'],
    sort: { id: 'mr.id', code: 'mr.code', status: 'mr.status', need: 'mr.need_date', created: 'mr.created_at' },
    filters: { status: 'mr.status' },
    last: 'mr.created_at',
  },
  payments: {
    scope: 'project', from: 'payment_requests pr JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id',
    where: () => ({ sql: 'c.project_id = ?', params: [] }),
    select: 'pr.id, pr.request_no AS code, i.invoice_no, c.contract_no, pr.status, pr.amount, pr.retention_amount, pr.request_date, pr.due_date, pr.approved_date, pr.created_at',
    search: ['pr.request_no', 'i.invoice_no', 'c.contract_no', 'pr.status'],
    sort: { id: 'pr.id', code: 'pr.request_no', status: 'pr.status', amount: 'pr.amount', due: 'pr.due_date', created: 'pr.created_at' },
    filters: { status: 'pr.status' },
    last: 'pr.created_at',
  },
  manpower: {
    scope: 'project', from: 'daily_manpower dm JOIN daily_reports dr ON dr.id = dm.daily_report_id',
    where: () => ({ sql: 'dr.project_id = ?', params: [] }),
    select: 'dm.id, dr.report_date, dr.status AS report_status, dm.role_code AS code, dm.role_name_vi, dm.headcount, dm.notes',
    search: ['dm.role_code', 'dm.role_name_vi', 'dm.notes'],
    sort: { id: 'dm.id', date: 'dr.report_date', role: 'dm.role_name_vi', headcount: 'dm.headcount', status: 'dr.status' },
    filters: { status: 'dr.status' },
    last: 'dr.created_at',
  },
  'daily-reports': {
    scope: 'project', from: 'daily_reports dr', where: () => ({ sql: 'dr.project_id = ?', params: [] }),
    select: 'dr.id, dr.report_date, dr.status, dr.source_sheet_name, dr.prepared_by, dr.work_items_count, dr.manpower_count, dr.materials_count, dr.acceptance_count, dr.created_at, dr.submitted_at',
    search: ['dr.source_sheet_name', 'dr.prepared_by', 'dr.status'],
    sort: { id: 'dr.id', date: 'dr.report_date', status: 'dr.status', created: 'dr.created_at', submitted: 'dr.submitted_at' },
    filters: { status: 'dr.status' },
    last: 'dr.created_at',
  },
  departments: {
    scope: 'tenant', from: 'departments d LEFT JOIN departments parent ON parent.id = d.parent_id AND parent.tenant_id = d.tenant_id', where: (req) => ({ sql: 'd.tenant_id = ?', params: [req.user.tenant_id] }),
    select: 'd.id, d.code, d.name_vi, parent.name_vi AS parent_name, d.created_at',
    search: ['d.code', 'd.name_vi', 'parent.name_vi'], sort: { id: 'd.id', code: 'd.code', name: 'd.name_vi', parent: 'parent.name_vi', created: 'd.created_at' }, last: 'd.created_at',
  },
  'department-mappings': {
    scope: 'project', from: 'construction_schedule_items csi LEFT JOIN work_items wi ON wi.id = csi.work_item_id LEFT JOIN activity_metric_inputs ami ON ami.schedule_item_id = csi.id AND ami.project_id = csi.project_id LEFT JOIN departments d ON d.id = ami.department_id',
    where: () => ({ sql: 'csi.project_id = ?', params: [] }),
    select: 'csi.id, COALESCE(wi.code, csi.source_sheet) AS activity_code, csi.name_vi, d.code AS department_code, ami.quantity, ami.unit, ami.weight, ami.trade, ami.is_leaf, ami.updated_at',
    search: ['wi.code', 'csi.source_sheet', 'csi.name_vi', 'd.code', 'ami.trade'],
    sort: { id: 'csi.id', code: 'wi.code', name: 'csi.name_vi', department: 'd.code', trade: 'ami.trade', updated: 'ami.updated_at' }, last: 'ami.updated_at',
  },
  'data-quality': {
    scope: 'project', from: 'construction_schedule_items s', where: () => ({ sql: 's.project_id = ?', params: [] }),
    select: 's.id, s.name_vi, s.created_at', search: ['s.name_vi'],
    sort: { id: 's.id', name: 's.name_vi', created: 's.created_at' }, last: 's.created_at',
  },
  uploads: {
    scope: 'project', from: 'file_uploads f', where: () => ({ sql: 'f.project_id = ? AND f.expected_doc_type IS DISTINCT FROM \'bim_model\'', params: [] }),
    select: 'f.id, f.original_filename, f.expected_doc_type, f.status, f.total_rows, f.ok_rows, f.error_rows, f.created_at',
    search: ['f.original_filename', 'f.expected_doc_type', 'f.status'],
    sort: { id: 'f.id', name: 'f.original_filename', type: 'f.expected_doc_type', status: 'f.status', created: 'f.created_at' }, last: 'f.created_at',
    filters: { status: 'f.status' },
  },
  'bim-models': {
    scope: 'project', from: 'file_uploads f LEFT JOIN zones z ON z.id = f.zone_id',
    where: () => ({ sql: 'f.project_id = ? AND f.expected_doc_type = \'bim_model\'', params: [] }),
    select: 'f.id, f.original_filename, f.status, f.file_size, z.code AS zone_code, f.created_at',
    search: ['f.original_filename', 'f.status', 'z.code'],
    sort: { id: 'f.id', name: 'f.original_filename', status: 'f.status', zone: 'z.code', created: 'f.created_at' }, last: 'f.created_at',
    filters: { status: 'f.status' },
  },
};

// Hai dataset đọc cùng miền `progress`. Nguồn của miền đó do
// lib/source-of-truth.js quyết (một miền, một nguồn) — route không tự đoán.
const PROGRESS_DATASETS = new Set(['schedule', 'work-items', 'data-quality']);

// Bảng đọc cho miền `progress` khi Resolution nói 'v2'. Cùng shape với TABLES
// để countRows/summaryRecord/table endpoint dùng chung; chỉ được chọn qua
// source của Resolution, không bao giờ cộng thêm vào bảng legacy.
const PROGRESS_V2_TABLES = {
  schedule: {
    scope: 'project',
    from: 'activities a LEFT JOIN zones z ON z.id = a.zone_id LEFT JOIN boq_items b ON b.id = a.boq_item_id',
    where: () => ({ sql: 'a.project_id = ?', params: [] }),
    select: `a.id, a.code, a.name_vi, a.status, z.code AS zone_code,
             CASE WHEN b.contract_qty > 0 THEN LEAST(1, COALESCE((
               SELECT SUM(pe.qty) FROM progress_entries pe
                WHERE pe.activity_id = a.id AND pe.status = 'VERIFIED'), 0) / b.contract_qty)
                  WHEN a.status = 'DONE' THEN 1 END AS progress_pct,
             a.planned_start AS plan_start_date, a.planned_end AS plan_end_date,
             a.duration_days AS plan_duration_days, a.created_at`,
    search: ['a.code', 'a.name_vi', 'z.code'],
    sort: { id: 'a.id', code: 'a.code', name: 'a.name_vi', status: 'a.status', start: 'a.planned_start', end: 'a.planned_end', progress: 'progress_pct', created: 'a.created_at' },
    filters: { status: 'a.status' },
    last: 'a.created_at',
  },
  'work-items': {
    scope: 'project',
    from: 'progress_entries pe JOIN boq_items b ON b.id = pe.boq_item_id LEFT JOIN activities a ON a.id = pe.activity_id LEFT JOIN zones z ON z.id = a.zone_id',
    where: () => ({ sql: 'pe.project_id = ?', params: [] }),
    select: `pe.id, b.code, COALESCE(a.name_vi, b.description_vi) AS name_vi,
             pe.status AS item_type, b.unit, b.contract_qty AS planned_qty, pe.qty AS actual_qty,
             CASE WHEN pe.status = 'VERIFIED' THEN 1 ELSE 0 END AS progress_pct,
             pe.entry_date, pe.created_at`,
    search: ['b.code', 'a.name_vi', 'pe.status'],
    sort: { id: 'pe.id', code: 'b.code', name: 'name_vi', type: 'pe.status', progress: 'progress_pct', created: 'pe.created_at' },
    last: 'pe.created_at',
  },
  // Thẻ data-quality: cùng shape tối thiểu với bản legacy (id/name/created) để
  // countRows/summaryRecord dùng chung; số gap thật tính ở qualityRows v2 bên dưới.
  'data-quality': {
    scope: 'project',
    from: 'activities a',
    where: () => ({ sql: 'a.project_id = ?', params: [] }),
    select: 'a.id, a.name_vi, a.created_at',
    search: ['a.name_vi', 'a.code'],
    sort: { id: 'a.id', name: 'a.name_vi', created: 'a.created_at' },
    last: 'a.created_at',
  },
};

// Miền `progress` chọn nguồn theo activities, nhưng hai dataset của nó không đầy
// cùng lúc: một activity chứng minh `schedule` đã là v2, còn `work-items` v2 đọc
// `progress_entries` nên vẫn rỗng cho tới khi có người ghi khối lượng. Đo được:
// 1 activity + 0 progress_entries ⇒ thẻ work-items báo 0 trong khi
// `work_items` legacy có dòng thật. Vì vậy `work-items` chỉ chuyển sang v2 khi
// progress_entries thực sự có dòng; nếu không thì giữ legacy và ghi rõ lý do.
async function workItemsResolution(projectId, progressResolution, db) {
  if (!progressResolution || progressResolution.source !== 'v2') return progressResolution;
  const entries = Number((await db.prepare(
    'SELECT count(*)::int AS n FROM progress_entries WHERE project_id = ?',
  ).getAsync(Number(projectId))).n);
  if (entries > 0) return progressResolution;
  return { ...progressResolution, source: 'legacy', hidden_legacy: 0, hidden_v2: Number(progressResolution.v2_count || 0), reason: 'v2_has_no_progress_entries' };
}

// Gap cho activity v2: duration/weight/qty/unit suy từ activities + BOQ đi kèm.
// Không có work_item_id/item_type/is_leaf như bản legacy (activities không có
// các cột đó nên qualityGapRows bỏ qua hai nhóm gap legacy-only thay vì báo giả).
const QUALITY_V2_QUERY = `
  SELECT a.id, a.code AS activity_code, a.duration_days AS plan_duration_days,
         CASE WHEN b.contract_qty > 0 AND b.unit_rate > 0 THEN b.contract_qty * b.unit_rate END AS weight,
         NULL::int AS department_id, NULL::text AS department_code,
         b.contract_qty AS quantity, b.unit, NULL::text AS trade
    FROM activities a
    JOIN projects p ON p.id = a.project_id
    LEFT JOIN boq_items b ON b.id = a.boq_item_id AND b.project_id = a.project_id
   WHERE a.project_id = ? AND p.tenant_id = ? ORDER BY a.id`;

const QUALITY_QUERY = `
  SELECT s.id, s.work_item_id, w.item_type, s.plan_duration_days,
         i.is_leaf, i.weight, i.department_id, COALESCE(i.quantity,w.planned_qty) quantity,
         COALESCE(NULLIF(trim(i.unit),''),w.unit) unit, i.trade, d.code department_code
  FROM construction_schedule_items s
  JOIN projects p ON p.id=s.project_id
  LEFT JOIN work_items w ON w.id=s.work_item_id AND w.project_id=s.project_id
  LEFT JOIN activity_metric_inputs i ON i.schedule_item_id=s.id AND i.tenant_id=p.tenant_id
  LEFT JOIN departments d ON d.id=i.department_id AND d.tenant_id=p.tenant_id
  WHERE s.project_id=? AND p.tenant_id=? ORDER BY s.id`;

async function qualityRows(db, projectId, tenantId, source = null) {
  const activities = await db.prepare(source === 'v2' ? QUALITY_V2_QUERY : QUALITY_QUERY).allAsync(projectId, tenantId);
  const headcounts = await db.prepare(
    `SELECT m.id,m.headcount FROM daily_manpower m
     JOIN daily_reports r ON r.id=m.daily_report_id JOIN projects p ON p.id=r.project_id
     WHERE p.id=? AND p.tenant_id=? AND m.headcount IS NULL ORDER BY m.id`
  ).allAsync(projectId, tenantId);
  return qualityGapRows({ activities, headcounts });
}

function addSearch(where, params, columns, rawSearch) {
  const search = String(rawSearch || '').trim().slice(0, 200);
  if (!search) return;
  where.push(`(${columns.map((column) => `CAST(${column} AS text) ILIKE ?`).join(' OR ')})`);
  for (const _column of columns) params.push(`%${search}%`);
}

function addFilters(where, params, config, query) {
  for (const [key, column] of Object.entries(config.filters || {})) {
    const value = String(query[key] || '').trim();
    if (!value) continue;
    if (!/^[A-Z_]{1,40}$/.test(value)) continue;
    where.push(`${column} = ?`);
    params.push(value);
  }
}

function orderClause(config, sort, direction) {
  const column = config.sort[String(sort || '')] || config.sort.id;
  // T38: tiebreak id ổn định — các dòng đồng hạng sort phải giữ thứ tự giữa
  // các trang, nếu không lật trang làm mất/trùng dòng.
  const tie = config.sort.id && config.sort.id !== column ? `, ${config.sort.id} ASC` : '';
  return ` ORDER BY ${column} ${direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST${tie}`;
}

function visibleProjectsWhere(req) {
  return TABLES.projects.where(req);
}

async function countRows(db, config, req, projectId) {
  if (config.scope === 'projects') {
    const scope = visibleProjectsWhere(req);
    return Number((await db.prepare(`SELECT count(*)::int AS total FROM ${config.from} WHERE ${scope.sql}`).getAsync(...scope.params)).total);
  }
  if (config.scope === 'tenant') {
    const scope = config.where(req);
    return Number((await db.prepare(`SELECT count(*)::int AS total FROM ${config.from} WHERE ${scope.sql}`).getAsync(...scope.params)).total);
  }
  const scope = config.where(req);
  return Number((await db.prepare(`SELECT count(*)::int AS total FROM ${config.from} WHERE ${scope.sql}`).getAsync(projectId, ...scope.params)).total);
}

async function summaryRecord(db, config, req, projectId) {
  if (!config.last) return null;
  if (config.scope === 'projects' || config.scope === 'tenant') {
    const scope = config.scope === 'projects' ? visibleProjectsWhere(req) : config.where(req);
    const result = await db.prepare(`SELECT max(${config.last}) AS last_record FROM ${config.from} WHERE ${scope.sql}`).getAsync(...scope.params);
    return result.last_record || null;
  }
  const scope = config.where(req);
  const result = await db.prepare(`SELECT max(${config.last}) AS last_record FROM ${config.from} WHERE ${scope.sql}`).getAsync(projectId, ...scope.params);
  return result.last_record || null;
}

router.get('/', async (req, res) => {
  try {
    const db = getDb();
    const entitlements = await getEntitlements(req.user.tenant_id);
    const rawProjectId = req.query.project_id;
    const projectId = rawProjectId == null || rawProjectId === '' ? null : Number(rawProjectId);
    if (rawProjectId != null && (!Number.isSafeInteger(projectId) || projectId <= 0)) return res.status(400).json({ error: 'project_id must be a positive integer' });
    if (projectId && !await checkProjectAccess(req.user, projectId)) return res.status(404).json({ error: 'Project not found' });
    // Một lượt resolve cho cả hai dataset của miền progress; legacy vẫn là
    // cấu hình mặc định khi miền chưa có dữ liệu v2.
    const progressResolution = projectId ? (await resolveSources(projectId, db)).progress : null;
    const workItemsRes = projectId ? await workItemsResolution(projectId, progressResolution, db) : null;
    const resolutionFor = (id) => (id === 'schedule' || id === 'data-quality' ? progressResolution : id === 'work-items' ? workItemsRes : null);
    const configFor = (id, legacyConfig) => (resolutionFor(id)?.source === 'v2' ? PROGRESS_V2_TABLES[id] : legacyConfig);
    const datasets = [];
    const role = req.user.is_ceo ? 'CEO' : req.user.role;
    for (const [id, legacyConfig] of Object.entries(TABLES)) {
      const config = configFor(id, legacyConfig);
      if (id === 'bim-models' && !hasFeature(entitlements, 'bim-library')) {
        datasets.push({ id, available: false, total: null, last_record: null, quality_count: null, reason: 'feature_unavailable' });
        continue;
      }
      // T37: gate từng dataset theo matrix — không trả total cho vai trò bị ẩn.
      const module = DATASET_MODULES[id];
      if (module && !await canAccess(role, module, 'read', config.scope === 'project' ? projectId : null, req.user.id)) {
        datasets.push({ id, available: false, total: null, last_record: null, quality_count: null, reason: 'forbidden' });
        continue;
      }
      if (config.scope === 'project' && !projectId) {
        datasets.push({ id, available: false, total: null, last_record: null, quality_count: null, reason: 'select_project' });
        continue;
      }
      const total = await countRows(db, config, req, projectId);
      const last_record = await summaryRecord(db, config, req, projectId);
      let quality_count = null;
      if (id === 'data-quality') quality_count = total;
      else if (id === 'uploads' || id === 'bim-models') {
        const configWhere = config.where(req);
        const warning = await db.prepare(`SELECT count(*)::int AS total FROM ${config.from} WHERE ${configWhere.sql} AND (${id === 'uploads' ? 'COALESCE(f.error_rows, 0) > 0 OR f.status = \'FAILED\'' : 'f.status = \'FAILED\''})`).getAsync(projectId, ...configWhere.params);
        quality_count = Number(warning.total);
      }
      const record = { id, available: true, total, last_record, quality_count, reason: null };
      if (PROGRESS_DATASETS.has(id)) {
        const resolution = resolutionFor(id);
        record.source = resolution?.source || null;
        record.source_reason = resolution?.reason || null;
        // Dòng legacy bị ẩn vì miền đã chọn v2: đếm riêng, KHÔNG cộng vào total.
        record.hidden_legacy = resolution?.source === 'v2'
          ? await countRows(db, legacyConfig, req, projectId)
          : 0;
        record.hidden_v2 = resolution?.source === 'legacy'
          ? await countRows(db, config, req, projectId)
          : 0;
      }
      datasets.push(record);
    }
    if (projectId) {
      const quality = datasets.find((dataset) => dataset.id === 'data-quality');
      // Chỉ đụng vào total khi dataset thật sự được phép đọc. Khối này từng ghi
      // đè cả khi `available:false` ⇒ rò số dòng qua total/quality_count
      // (đo: available:false nhưng total=870).
      if (quality?.available) {
        const gaps = await qualityRows(db, projectId, req.user.tenant_id, progressResolution?.source);
        quality.total = gaps.length;
        quality.quality_count = gaps.length;
        quality.last_record = (await db.prepare(progressResolution?.source === 'v2'
          ? 'SELECT max(created_at) last_record FROM activities WHERE project_id = ?'
          : 'SELECT max(created_at) last_record FROM construction_schedule_items WHERE project_id = ?').getAsync(projectId)).last_record || null;
      }
    }
    res.json({
      datasets,
      // Nguồn đã dùng cho miền progress (Resolution đầy đủ: source, counts,
      // hidden_legacy, reason) — cùng quy ước với control-v2.
      ...(progressResolution ? { sources: { progress: sourceDetail(progressResolution) } } : {}),
    });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/tables/:dataset', async (req, res) => {
  try {
    const id = String(req.params.dataset || '');
    const legacyConfig = TABLES[id];
    if (!legacyConfig) return res.status(404).json({ error: 'Unknown data table' });
    const db = getDb();
    if (id === 'bim-models' && !hasFeature(await getEntitlements(req.user.tenant_id), 'bim-library')) return res.status(403).json({ error: 'This data table is not included in the current plan' });
    const rawProjectId = req.query.project_id;
    const projectId = rawProjectId == null || rawProjectId === '' ? null : Number(rawProjectId);
    if (legacyConfig.scope === 'project') {
      if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Select a project before opening this table' });
      if (!await checkProjectAccess(req.user, projectId)) return res.status(404).json({ error: 'Project not found' });
    }
    // Cùng nguồn với thẻ trên hub: chọn qua Resolution, không đếm bảng legacy
    // trong khi thẻ đã báo nguồn v2 (pagination sẽ lệch ngay).
    const progressResolution = projectId && PROGRESS_DATASETS.has(id)
      ? (await resolveSources(projectId, db)).progress : null;
    const datasetResolution = id === 'work-items'
      ? await workItemsResolution(projectId, progressResolution, db)
      : progressResolution;
    const config = datasetResolution?.source === 'v2' ? PROGRESS_V2_TABLES[id] : legacyConfig;
    let rows;
    let total;
    const { limit, offset } = readPage(req.query, { defaultLimit: 25, maxLimit: 100 });
    const where = [];
    const configWhere = config.scope === 'projects' ? visibleProjectsWhere(req) : config.where(req);
    where.push(configWhere.sql);
    const params = [...(config.scope === 'project' ? [projectId, ...configWhere.params] : configWhere.params)];
    addSearch(where, params, config.search, req.query.search);
    addFilters(where, params, config, req.query);
    const clause = where.join(' AND ');
    if (id === 'data-quality') {
      rows = await qualityRows(db, projectId, req.user.tenant_id, datasetResolution?.source);
      const search = String(req.query.search || '').trim().toLowerCase();
      if (search) rows = rows.filter((row) => [row.activity_code, row.record_type, row.record_id, row.gaps].some((value) => String(value ?? '').toLowerCase().includes(search)));
      const sortBy = new Set(['record_id', 'record_type', 'activity_code', 'gaps']);
      const sort = sortBy.has(String(req.query.sort)) ? String(req.query.sort) : 'record_id';
      const direction = req.query.direction === 'asc' ? 1 : -1;
      rows.sort((a, b) => {
        const av = a[sort] ?? '';
        const bv = b[sort] ?? '';
        // T38: tiebreak ổn định như orderClause SQL.
        const primary = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
        if (primary !== 0) return primary * direction;
        if (a.record_id !== b.record_id) return (a.record_id < b.record_id ? -1 : 1);
        return String(a.record_type ?? '').localeCompare(String(b.record_type ?? ''));
      });
      total = rows.length;
      rows = rows.slice(offset, offset + limit);
    } else {
      const count = await db.prepare(`SELECT count(*)::int AS total FROM ${config.from} WHERE ${clause}`).getAsync(...params);
      total = Number(count.total);
      const sort = orderClause(config, req.query.sort, req.query.direction);
      rows = await db.prepare(`SELECT ${config.select} FROM ${config.from} WHERE ${clause}${sort} LIMIT ? OFFSET ?`).allAsync(...params, limit, offset);
    }
    withTotal(res, total);
    res.json(rows);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
