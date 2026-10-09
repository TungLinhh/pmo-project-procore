// Materials routes
// Schema: materials(project_id, zone_id, source_sheet, material_code, name_vi, name_en, progress_pct, request_date_1, delivery_date_1, ... notes)

import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { checkProjectAccess, requireResourceProject } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use('/:id', requireResourceProject({ table: 'materials' }));
router.use(permissionMiddleware);

// T33: list + summary server (search/filter/sort/page, whitelist). Không cap
// client — tổng khớp đúng bộ lọc. Trạng thái phân phối theo procurement_status
// (không theo từ đầu tên).
const MAT_SORTABLE = new Set(['id', 'material_code', 'procurement_status', 'progress_pct', 'expected_delivery_at', 'delivered_at']);
function matScope(query) {
  const { project_id, status, search, zone } = query;
  const where = ['m.project_id = $1'];
  const params = [project_id];
  let i = 2;
  if (status) { where.push(`m.procurement_status = $${i++}`); params.push(status); }
  if (search) {
    where.push(`(m.material_code ILIKE $${i} OR m.name_vi ILIKE $${i} OR m.name_en ILIKE $${i})`);
    params.push(`%${search}%`); i++;
  }
  if (zone) { where.push(`(z.code = $${i} OR CAST(m.zone_id AS TEXT) = $${i})`); params.push(zone); i++; }
  let order = 'm.id DESC';
  if (query.sort) {
    const [field, dir] = String(query.sort).split(':');
    if (MAT_SORTABLE.has(field)) order = `m.${field} ${dir === 'asc' ? 'ASC' : 'DESC'}`;
  }
  return { where: where.join(' AND '), params, order };
}
router.get('/', async (req, res) => {
  try {
    const db = getDb();
    if (!req.query.project_id) return res.status(400).json({ error: 'project_id required' });
    if (!(await checkProjectAccess(req.user, Number(req.query.project_id)))) return res.status(404).json({ error: 'Project not found' });
    const { limit, offset } = readPage(req.query, { defaultLimit: 25, maxLimit: 500 });
    const { where, params, order } = matScope(req.query);
    const rows = await db.prepare(
      `SELECT m.*, z.code AS zone_code FROM materials m
       LEFT JOIN zones z ON z.id = m.zone_id
       WHERE ${where} ORDER BY ${order} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`
    ).allAsync(...params, limit, offset);
    const [{ total }] = await db.prepare(
      `SELECT count(*)::int AS total FROM materials m
       LEFT JOIN zones z ON z.id = m.zone_id WHERE ${where}`
    ).allAsync(...params);
    withTotal(res, total);
    res.json(rows);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});
router.get('/summary', async (req, res) => {
  try {
    const db = getDb();
    if (!req.query.project_id) return res.status(400).json({ error: 'project_id required' });
    if (!(await checkProjectAccess(req.user, Number(req.query.project_id)))) return res.status(404).json({ error: 'Project not found' });
    const { where, params } = matScope(req.query);
    const one = async (extra) => ((await db.prepare(
      `SELECT count(*)::int AS n FROM materials m
       LEFT JOIN zones z ON z.id = m.zone_id WHERE ${where} AND (${extra})`
    ).allAsync(...params))[0]?.n || 0);
    const total = ((await db.prepare(
      `SELECT count(*)::int AS n FROM materials m
       LEFT JOIN zones z ON z.id = m.zone_id WHERE ${where}`
    ).allAsync(...params))[0]?.n || 0);
    const byStatus = await db.prepare(
      `SELECT m.procurement_status AS status, count(*)::int AS n FROM materials m
       LEFT JOIN zones z ON z.id = m.zone_id WHERE ${where} GROUP BY m.procurement_status ORDER BY n DESC`
    ).allAsync(...params);
    const unknownProgress = await one('m.progress_pct IS NULL');
    res.json({
      project_id: Number(req.query.project_id),
      filters: { status: req.query.status || null, search: req.query.search || null, zone: req.query.zone || null },
      total,
      delivered: await one("m.procurement_status IN ('DELIVERED','ACCEPTED')"),
      await_acceptance: await one("m.procurement_status = 'DELIVERED'"),
      late: await one('m.expected_delivery_at < CURRENT_DATE AND m.delivered_at IS NULL AND m.expected_delivery_at IS NOT NULL'),
      missing_dates: await one('m.expected_delivery_at IS NULL AND m.delivered_at IS NULL'),
      unknown_progress: unknownProgress,
      unknown_progress_reason: unknownProgress > 0 ? `${unknownProgress} row(s) without progress_pct: unknown, never counted as 0` : null,
      by_status: byStatus,
    });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

const PROCUREMENT_TRANSITIONS = {
  REQUESTED: ['MSB_PREPARING', 'MSB_APPROVED'],
  MSB_PREPARING: ['MSB_APPROVED', 'REJECTED'],
  MSB_APPROVED: ['PO_ISSUED'],
  PO_ISSUED: ['PRODUCTION', 'IN_TRANSIT'],
  PRODUCTION: ['IN_TRANSIT'],
  IN_TRANSIT: ['DELIVERED'],
  DELIVERED: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: [],
  REJECTED: ['MSB_PREPARING'],
};

router.post('/:id/lifecycle', requireRole('admin', 'pm', 'procurement', 'site', 'accounting'), async (req, res) => {
  const db = getDb();
  const toStatus = String(req.body?.to_status || '').toUpperCase();
  const expectedStatus = req.body?.expected_status ? String(req.body.expected_status).toUpperCase() : null;
  if (!toStatus || !PROCUREMENT_TRANSITIONS[toStatus]) return res.status(400).json({ error: 'to_status is invalid' });
  if (toStatus === 'REJECTED' && !req.body?.reason) return res.status(400).json({ error: 'reason is required when rejecting material' });
  if (toStatus === 'ACCEPTED' && req.body?.acceptance_result && !['PASS', 'FAIL'].includes(String(req.body.acceptance_result).toUpperCase())) {
    return res.status(400).json({ error: 'acceptance_result must be PASS or FAIL' });
  }
  // T10: PO/result nhập tay bắt buộc ở boundary — thiếu là 422 trước mọi đọc
  // phụ/ghi/audit. Không tự sinh PO, không PASS mặc định.
  if (toStatus === 'PO_ISSUED' && !String(req.body?.po_number || '').trim()) {
    return res.status(422).json(errorBody(Object.assign(new Error('po_number is required when issuing PO'), { status: 422 })));
  }
  if (toStatus === 'ACCEPTED' && !String(req.body?.acceptance_result || '').trim()) {
    return res.status(422).json(errorBody(Object.assign(new Error('acceptance_result (PASS or FAIL) is required when accepting material'), { status: 422 })));
  }
  const before = await db.prepare('SELECT * FROM materials WHERE id = ?').getAsync(req.params.id);
  if (!before) return res.status(404).json({ error: 'Material not found' });
  const fromStatus = String(before.procurement_status || 'REQUESTED').toUpperCase();
  if (expectedStatus && expectedStatus !== fromStatus) return res.status(409).json({ error: `Material status changed: expected ${expectedStatus}, current ${fromStatus}` });
  if (!(PROCUREMENT_TRANSITIONS[fromStatus] || []).includes(toStatus)) {
    return res.status(422).json({ error: `Invalid material transition ${fromStatus} -> ${toStatus}` });
  }
  const acceptanceResult = req.body?.acceptance_result ? String(req.body.acceptance_result).toUpperCase() : null;
  const deliveredAt = toStatus === 'DELIVERED' ? new Date().toISOString() : (before.delivered_at || null);
  const acceptedAt = toStatus === 'ACCEPTED' ? new Date().toISOString() : (toStatus === 'REJECTED' ? null : before.accepted_at || null);
  try {
    const row = await withAudit(req, {
      action: 'TRANSITION', resourceType: 'material', resourceId: Number(req.params.id),
      context: { project_id: before.project_id, material_code: before.material_code, from: fromStatus, to: toStatus },
      before,
      after: { procurement_status: toStatus, acceptance_result: acceptanceResult, lifecycle_note: req.body?.reason || req.body?.note || null },
      fieldChanges: [{ field: 'procurement_status', from: fromStatus, to: toStatus }],
      note: `${before.material_code}: ${fromStatus} → ${toStatus}`,
    }, async (client) => {
      const result = await client.query(
        `UPDATE materials
         SET procurement_status = $1::varchar,
             po_number = COALESCE($2, po_number),
             po_issued_at = CASE WHEN $1::varchar = 'PO_ISSUED' THEN COALESCE(po_issued_at, now()) ELSE po_issued_at END,
             expected_delivery_at = COALESCE($3, expected_delivery_at),
             delivered_at = $4,
             accepted_at = $5,
             accepted_by = CASE WHEN $1::varchar = 'ACCEPTED' THEN $6 ELSE accepted_by END,
             acceptance_result = CASE WHEN $1::varchar IN ('ACCEPTED', 'REJECTED') THEN $7 ELSE acceptance_result END,
             lifecycle_note = COALESCE($8, lifecycle_note),
             updated_at = now()
         WHERE id = $9 AND procurement_status = $10
         RETURNING *`,
        [toStatus, req.body?.po_number || null, req.body?.expected_delivery_at || null, deliveredAt, acceptedAt,
          req.user.id, acceptanceResult, req.body?.reason || req.body?.note || null, req.params.id, fromStatus],
      );
      if (!result.rows[0]) throw Object.assign(new Error('Material status changed concurrently'), { status: 409 });
      return result.rows[0];
    });
    res.json(row);
  } catch (error) {
    res.status(error.status || 500).json(errorBody(error));
  }
});

router.post('/', async (req, res) => {
  const db = getDb();
  // Accept both 'code' and 'material_code' from frontend
  const { project_id, code, material_code, zone_id, source_sheet, name_vi, name_en, progress_pct, notes, work_item_id } = req.body || {};
  const codeToUse = material_code || code;
  if (!project_id || !codeToUse) return res.status(400).json({ error: 'project_id and code required' });
  if (!(await checkProjectAccess(req.user, Number(project_id)))) {
    return res.status(404).json({ error: 'Project not found' });
  }
  if (zone_id) {
    const zone = await db.prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(zone_id, project_id);
    if (!zone) return res.status(404).json({ error: 'Zone not found' });
  }
  if (work_item_id) {
    const linked = await db.prepare('SELECT id FROM work_items WHERE id = ? AND project_id = ?').getAsync(work_item_id, project_id);
    if (!linked) return res.status(404).json({ error: 'Work item not found' });
  }
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'material',
      context: { project_id },
      after: { code: codeToUse, name_vi, name_en },
      note: `Tạo material ${codeToUse}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO materials (project_id, zone_id, work_item_id, source_sheet, material_code, name_vi, name_en, progress_pct, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [project_id, zone_id || null, work_item_id || null, source_sheet || null, codeToUse, name_vi, name_en, progress_pct == null || progress_pct === '' ? null : Number(progress_pct), notes || null]
      );
      return ins.rows[0];
    });
    res.status(201).json(r);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
