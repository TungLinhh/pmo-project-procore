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

// T37: dataset → matrix module (cùng ánh xạ với permission-middleware).
// Summary chỉ trả total cho dataset mà role được đọc — vai trò bị ẩn thấy
// available:false + total:null (không rò số liệu), không 403 cả hub.
const DATASET_MODULES = {
  projects: null, // membership-scoped sẵn, không gate thêm
  schedule: 'schedule',
  'work-items': 'work_item',
  'shop-drawings': 'shop',
  materials: 'material',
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
  'shop-drawings': {
    scope: 'project', from: 'shop_drawings sd LEFT JOIN zones z ON z.id = sd.zone_id LEFT JOIN work_items wi ON wi.id = sd.work_item_id',
    where: () => ({ sql: 'sd.project_id = ?', params: [] }),
    select: 'sd.id, sd.drawing_code AS code, sd.name_vi, sd.status, z.code AS zone_code, wi.code AS work_item_code, sd.progress_pct, sd.planned_submit_date, sd.actual_submit_date, sd.approval_date, sd.created_at',
    search: ['sd.drawing_code', 'sd.name_vi', 'sd.name_en', 'z.code', 'wi.code'],
    sort: { id: 'sd.id', code: 'sd.drawing_code', name: 'sd.name_vi', status: 'sd.status', planned: 'sd.planned_submit_date', submitted: 'sd.actual_submit_date', created: 'sd.created_at' },
    filters: { status: 'sd.status' },
    last: 'sd.created_at',
  },
  materials: {
    scope: 'project', from: 'materials m LEFT JOIN zones z ON z.id = m.zone_id LEFT JOIN work_items wi ON wi.id = m.work_item_id',
    where: () => ({ sql: 'm.project_id = ?', params: [] }),
    select: 'm.id, m.material_code AS code, m.name_vi, z.code AS zone_code, wi.code AS work_item_code, m.progress_pct, m.request_date_1, m.delivery_date_1, m.request_date_2, m.delivery_date_2, m.request_date_3, m.delivery_date_3, m.request_date_4, m.delivery_date_4, m.created_at',
    search: ['m.material_code', 'm.name_vi', 'm.name_en', 'z.code', 'wi.code'],
    sort: { id: 'm.id', code: 'm.material_code', name: 'm.name_vi', zone: 'z.code', progress: 'm.progress_pct', delivery: 'm.delivery_date_4', created: 'm.created_at' },
    last: 'm.created_at',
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

async function qualityRows(db, projectId, tenantId) {
  const activities = await db.prepare(QUALITY_QUERY).allAsync(projectId, tenantId);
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
    const datasets = [];
    const role = req.user.is_ceo ? 'CEO' : req.user.role;
    for (const [id, config] of Object.entries(TABLES)) {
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
      datasets.push({ id, available: true, total, last_record, quality_count, reason: null });
    }
    if (projectId) {
      const gaps = await qualityRows(db, projectId, req.user.tenant_id);
      const quality = datasets.find((dataset) => dataset.id === 'data-quality');
      quality.total = gaps.length;
      quality.quality_count = gaps.length;
      quality.last_record = (await db.prepare('SELECT max(created_at) last_record FROM construction_schedule_items WHERE project_id = ?').getAsync(projectId)).last_record || null;
    }
    res.json({ datasets });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/tables/:dataset', async (req, res) => {
  try {
    const id = String(req.params.dataset || '');
    const config = TABLES[id];
    if (!config) return res.status(404).json({ error: 'Unknown data table' });
    const db = getDb();
    if (id === 'bim-models' && !hasFeature(await getEntitlements(req.user.tenant_id), 'bim-library')) return res.status(403).json({ error: 'This data table is not included in the current plan' });
    const rawProjectId = req.query.project_id;
    const projectId = rawProjectId == null || rawProjectId === '' ? null : Number(rawProjectId);
    if (config.scope === 'project') {
      if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'Select a project before opening this table' });
      if (!await checkProjectAccess(req.user, projectId)) return res.status(404).json({ error: 'Project not found' });
    }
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
      rows = await qualityRows(db, projectId, req.user.tenant_id);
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
