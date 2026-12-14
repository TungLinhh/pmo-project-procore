// Thi công: BOQ → hoạt động → khối lượng đã VERIFIED → tiến độ.
//
// Đây là lát cắt thay `construction_schedule_items.progress_pct` (số phần trăm
// tự khai). Không có ô "nhập % tổng": tiến độ chỉ suy ra từ các dòng
// `progress_entries` đã được người có quyền duyệt (`status = 'VERIFIED'`).
//
// API:
//   GET|POST /api/projects/:id/construction/boq-items
//   GET|POST /api/projects/:id/construction/activities
//   GET|POST /api/projects/:id/construction/progress-entries
//   GET      /api/projects/:id/construction/progress-summary
//   PATCH    /api/boq-items/:id
//   PATCH    /api/activities/:id
//   PATCH    /api/progress-entries/:id
//   POST     /api/progress-entries/:id/{submit,verify,reject,void}
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireResourceProject, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { intQuery } from '../lib/params.js';
import { checkTransition } from '../lib/transitions.js';
import { errorBody } from '../lib/error-body.js';
import { computeProgress } from '../lib/progress.js';
import { parseDateOnly } from '../lib/dates.js';
import { quantize4 } from '../lib/num.js';

const bad = (res, message, code = 'INVALID_PROGRESS_DATA') => res.status(422).json({ error: message, code });
const asNumber = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
const isIsoDate = (value) => parseDateOnly(value) != null;
const durationFromDates = (start, end) => {
  if (!isIsoDate(start) || !isIsoDate(end) || end < start) return null;
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
};
const dateKey = (value) => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  : value;
const escapeLike = (term) => `%${String(term).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function projectOr404(req, res) {
  const projectId = Number(req.params.id);
  if (!(await checkProjectAccess(req.user, projectId))) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  const db = getDb();
  const project = await db.prepare('SELECT id, tenant_id FROM projects WHERE id = ?').getAsync(projectId);
  if (!project || project.tenant_id !== req.user.tenant_id) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  return project;
}

async function boqInProject(projectId, boqItemId) {
  if (!boqItemId) return null;
  return getDb().prepare('SELECT * FROM boq_items WHERE id = ? AND project_id = ?').getAsync(Number(boqItemId), projectId);
}

async function activityInProject(projectId, activityId) {
  if (!activityId) return null;
  return getDb().prepare('SELECT * FROM activities WHERE id = ? AND project_id = ?').getAsync(Number(activityId), projectId);
}

// ── Project-scoped ────────────────────────────────────────────────────────────
export const projectConstructionRouter = Router({ mergeParams: true });
projectConstructionRouter.use(requireAuth);
projectConstructionRouter.use(permissionMiddleware);

projectConstructionRouter.get('/boq-items', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query, { defaultLimit: null, maxLimit: 2000 });
    const where = ['b.tenant_id = ?', 'b.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.search) {
      const term = escapeLike(req.query.search);
      where.push('(b.code ILIKE ? OR b.description_vi ILIKE ?)');
      params.push(term, term);
    }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM boq_items b WHERE ${where.join(' AND ')}`).getAsync(...params);
    const rows = await db.prepare(
      `SELECT b.*,
              COALESCE((SELECT SUM(p.qty) FROM progress_entries p
                         WHERE p.boq_item_id = b.id AND p.status = 'VERIFIED'), 0) AS verified_qty
         FROM boq_items b
        WHERE ${where.join(' AND ')}
        ORDER BY b.code
        ${limit === null ? '' : 'LIMIT ? OFFSET ?'}`,
    ).allAsync(...params, ...(limit === null ? [] : [limit, offset]));
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectConstructionRouter.post('/boq-items', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    if (!b.code || !String(b.code).trim()) return bad(res, 'code required', 'CODE_REQUIRED');
    const contractQty = asNumber(b.contract_qty);
    const unitRate = asNumber(b.unit_rate);
    if (contractQty !== null && (!Number.isFinite(contractQty) || contractQty < 0)) return bad(res, 'contract_qty must be >= 0');
    if (unitRate !== null && (!Number.isFinite(unitRate) || unitRate < 0)) return bad(res, 'unit_rate must be >= 0');
    try {
      const row = await withAudit(req, {
        action: 'CREATE', resourceType: 'boq_item',
        context: { project_id: project.id, code: String(b.code).trim() },
        after: { project_id: project.id, code: String(b.code).trim(), unit: b.unit || null },
        note: `Tạo hạng mục BOQ ${b.code}`,
      }, async (client) => {
        const ins = await client.query(
          `INSERT INTO boq_items
             (tenant_id, project_id, wbs_id, code, description_vi, unit, contract_qty, unit_rate, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [req.user.tenant_id, project.id, b.wbs_id || null, String(b.code).trim(), b.description_vi || null,
            b.unit || null, contractQty, unitRate, b.note || null, req.user.id],
        );
        return ins.rows[0];
      });
      res.status(201).json(row);
    } catch (e) {
      if (String(e.code) === '23505') {
        return res.status(409).json({ error: `Mã BOQ đã tồn tại trong dự án: ${b.code}`, code: 'DUPLICATE_BOQ_CODE' });
      }
      throw e;
    }
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectConstructionRouter.get('/activities', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query, { defaultLimit: null, maxLimit: 2000 });
    const where = ['a.tenant_id = ?', 'a.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.zone_id) { where.push('a.zone_id = ?'); params.push(intQuery(req.query.zone_id, { name: 'zone_id' })); }
    if (req.query.boq_item_id) { where.push('a.boq_item_id = ?'); params.push(intQuery(req.query.boq_item_id, { name: 'boq_item_id' })); }
    if (req.query.status) { where.push('a.status = ?'); params.push(String(req.query.status)); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM activities a WHERE ${where.join(' AND ')}`).getAsync(...params);
    const rows = await db.prepare(
      `SELECT a.*, b.code AS boq_code, z.code AS zone_code
         FROM activities a
         LEFT JOIN boq_items b ON b.id = a.boq_item_id
         LEFT JOIN zones z ON z.id = a.zone_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.planned_start NULLS LAST, a.code
        ${limit === null ? '' : 'LIMIT ? OFFSET ?'}`,
    ).allAsync(...params, ...(limit === null ? [] : [limit, offset]));
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectConstructionRouter.post('/activities', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    if (!b.code || !String(b.code).trim()) return bad(res, 'code required', 'CODE_REQUIRED');
    const boq = b.boq_item_id ? await boqInProject(project.id, b.boq_item_id) : null;
    if (b.boq_item_id && !boq) return res.status(404).json({ error: 'BOQ item not found' });
    if (b.zone_id) {
      const zone = await getDb().prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(Number(b.zone_id), project.id);
      if (!zone) return res.status(404).json({ error: 'Zone not found' });
    }
    if (b.planned_start && !isIsoDate(b.planned_start)) return bad(res, 'planned_start must be YYYY-MM-DD');
    if (b.planned_end && !isIsoDate(b.planned_end)) return bad(res, 'planned_end must be YYYY-MM-DD');
    let duration = asNumber(b.duration_days);
    if (duration !== null && (!Number.isInteger(duration) || duration <= 0)) return bad(res, 'duration_days must be a positive integer');
    if (duration === null && b.planned_start && b.planned_end) duration = durationFromDates(b.planned_start, b.planned_end);
    if (b.planned_start && b.planned_end && b.planned_end < b.planned_start) return bad(res, 'planned_end must be on/after planned_start');
    const status = b.status || 'PLANNED';
    if (!['PLANNED', 'IN_PROGRESS', 'DONE', 'SUSPENDED'].includes(status)) return bad(res, 'invalid status');
    try {
      const row = await withAudit(req, {
        action: 'CREATE', resourceType: 'activity',
        context: { project_id: project.id, code: String(b.code).trim() },
        after: { project_id: project.id, code: String(b.code).trim(), boq_item_id: boq?.id || null },
        note: `Tạo hoạt động ${b.code}`,
      }, async (client) => {
        const ins = await client.query(
          `INSERT INTO activities
             (tenant_id, project_id, boq_item_id, zone_id, code, name_vi, planned_start, planned_end, duration_days, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [req.user.tenant_id, project.id, boq?.id || null, b.zone_id || null, String(b.code).trim(), b.name_vi || null,
            b.planned_start || null, b.planned_end || null, duration, status, req.user.id],
        );
        return ins.rows[0];
      });
      res.status(201).json(row);
    } catch (e) {
      if (String(e.code) === '23505') {
        return res.status(409).json({ error: `Mã hoạt động đã tồn tại trong dự án: ${b.code}`, code: 'DUPLICATE_ACTIVITY_CODE' });
      }
      throw e;
    }
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectConstructionRouter.get('/progress-entries', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['p.tenant_id = ?', 'p.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.status) { where.push('p.status = ?'); params.push(String(req.query.status)); }
    if (req.query.boq_item_id) { where.push('p.boq_item_id = ?'); params.push(intQuery(req.query.boq_item_id, { name: 'boq_item_id' })); }
    if (req.query.activity_id) { where.push('p.activity_id = ?'); params.push(intQuery(req.query.activity_id, { name: 'activity_id' })); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM progress_entries p WHERE ${where.join(' AND ')}`).getAsync(...params);
    const rows = await db.prepare(
      `SELECT p.*, b.code AS boq_code, b.unit, a.code AS activity_code
         FROM progress_entries p
         JOIN boq_items b ON b.id = p.boq_item_id
         LEFT JOIN activities a ON a.id = p.activity_id
        WHERE ${where.join(' AND ')}
        ORDER BY p.entry_date DESC, p.id DESC
        LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectConstructionRouter.post('/progress-entries', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    const boq = await boqInProject(project.id, b.boq_item_id);
    if (!boq) return res.status(404).json({ error: 'BOQ item not found' });
    const activity = await activityInProject(project.id, b.activity_id);
    if (b.activity_id && !activity) return res.status(404).json({ error: 'Activity not found' });
    if (activity?.boq_item_id && Number(activity.boq_item_id) !== Number(boq.id)) {
      return bad(res, 'activity does not belong to the selected BOQ item', 'ACTIVITY_BOQ_MISMATCH');
    }
    if (!isIsoDate(b.entry_date)) return bad(res, 'entry_date must be YYYY-MM-DD');
    // `progress_entries.qty` là NUMERIC(18,4) + CHECK > 0: 0.00004 qua được
    // `> 0` rồi Postgres lưu 0.0000 và CHECK ném 23514 → 500. Quantize trước
    // khi kiểm để giá trị đem so chính là giá trị sẽ lưu.
    const rawQty = asNumber(b.qty);
    const qty = quantize4(rawQty);
    if (!Number.isFinite(rawQty) || qty <= 0) return bad(res, 'qty must be > 0 after NUMERIC(18,4) rounding', 'INVALID_QTY');
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'progress_entry',
      context: { project_id: project.id, boq_item_id: boq.id },
      after: { project_id: project.id, boq_item_id: boq.id, qty, entry_date: b.entry_date, status: 'DRAFT' },
      note: `Nhập khối lượng ${boq.code} ngày ${b.entry_date}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO progress_entries
           (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [req.user.tenant_id, project.id, boq.id, activity?.id || null, b.entry_date, qty, b.note || null, req.user.id],
      );
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectConstructionRouter.get('/progress-summary', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const items = await db.prepare(
      `SELECT b.id, b.code, b.contract_qty, b.unit_rate,
              COALESCE((SELECT SUM(p.qty) FROM progress_entries p
                         WHERE p.boq_item_id = b.id AND p.status = 'VERIFIED'), 0) AS verified_qty,
              (SELECT CASE WHEN COUNT(a.id) > 0 AND COUNT(a.duration_days) = COUNT(a.id)
                         THEN SUM(a.duration_days) END FROM activities a
                         WHERE a.boq_item_id = b.id) AS duration_days
         FROM boq_items b
        WHERE b.tenant_id = ? AND b.project_id = ?
        ORDER BY b.code`,
    ).allAsync(req.user.tenant_id, project.id);
    const counts = await db.prepare(
      `SELECT status, count(*)::int AS n FROM progress_entries
        WHERE tenant_id = ? AND project_id = ? GROUP BY status`,
    ).allAsync(req.user.tenant_id, project.id);
    const entryCounts = Object.fromEntries(counts.map((r) => [r.status, r.n]));
    const result = computeProgress(items);
    res.json({
      project_id: project.id,
      ...result,
      entry_counts: entryCounts,
      unverified_entries: ['DRAFT', 'SUBMITTED', 'REJECTED'].reduce((sum, s) => sum + (entryCounts[s] || 0), 0),
    });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── Resource-scoped ───────────────────────────────────────────────────────────
const boqRouter = Router();
boqRouter.use(requireAuth);
boqRouter.use('/:id', requireResourceProject({ table: 'boq_items' }));
boqRouter.use(permissionMiddleware);

boqRouter.patch('/:id', async (req, res) => {
  try {
    const db = getDb();
    const current = await db.prepare('SELECT * FROM boq_items WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!current) return res.status(404).json({ error: 'BOQ item not found' });
    const b = req.body || {};
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 1}`); params.push(value); };
    if (b.code !== undefined) {
      if (!String(b.code).trim()) return bad(res, 'code cannot be empty', 'CODE_REQUIRED');
      set('code', String(b.code).trim());
    }
    if (b.description_vi !== undefined) set('description_vi', b.description_vi || null);
    if (b.unit !== undefined) set('unit', b.unit || null);
    if (b.note !== undefined) set('note', b.note || null);
    if (b.contract_qty !== undefined) {
      const v = asNumber(b.contract_qty);
      if (v !== null && (!Number.isFinite(v) || v < 0)) return bad(res, 'contract_qty must be >= 0');
      set('contract_qty', v);
    }
    if (b.unit_rate !== undefined) {
      const v = asNumber(b.unit_rate);
      if (v !== null && (!Number.isFinite(v) || v < 0)) return bad(res, 'unit_rate must be >= 0');
      set('unit_rate', v);
    }
    if (fields.length === 0) return bad(res, 'no updatable fields');
    params.push(current.id, req.user.tenant_id);
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'boq_item', resourceId: current.id,
      context: { project_id: current.project_id },
      before: { code: current.code, contract_qty: current.contract_qty, unit_rate: current.unit_rate },
      after: b,
      note: `Sửa hạng mục BOQ ${current.code}`,
    }, async (client) => {
      const upd = await client.query(
        `UPDATE boq_items SET ${fields.join(', ')} WHERE id = $${params.length - 1} AND tenant_id = $${params.length} RETURNING *`,
        params,
      );
      return upd.rows[0];
    });
    res.json(row);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Mã BOQ đã tồn tại trong dự án', code: 'DUPLICATE_BOQ_CODE' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

const activityRouter = Router();
activityRouter.use(requireAuth);
activityRouter.use('/:id', requireResourceProject({ table: 'activities' }));
activityRouter.use(permissionMiddleware);

activityRouter.patch('/:id', async (req, res) => {
  try {
    const db = getDb();
    const current = await db.prepare('SELECT * FROM activities WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!current) return res.status(404).json({ error: 'Activity not found' });
    const b = req.body || {};
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 1}`); params.push(value); };
    if (b.code !== undefined) {
      if (!String(b.code).trim()) return bad(res, 'code cannot be empty', 'CODE_REQUIRED');
      set('code', String(b.code).trim());
    }
    if (b.name_vi !== undefined) set('name_vi', b.name_vi || null);
    if (b.boq_item_id !== undefined) {
      const nextBoq = b.boq_item_id === null ? null : Number(b.boq_item_id);
      const currentBoq = current.boq_item_id == null ? null : Number(current.boq_item_id);
      // `progress_entries` bắt buộc activity (nếu có) phải cùng BOQ với bản ghi
      // (trigger 9999bl). Đổi BOQ của activity trong khi còn bản ghi khối lượng
      // để lại trạng thái không hợp lệ đó, và lần UPDATE kế tiếp của bản ghi
      // (submit/verify) sẽ nổ 500. Chặn trước, nói rõ số dòng đang vướng.
      if (nextBoq !== currentBoq) {
        const linked = await db.prepare(
          'SELECT count(*)::int AS n FROM progress_entries WHERE activity_id = ? AND tenant_id = ?',
        ).getAsync(current.id, req.user.tenant_id);
        if (linked.n > 0) {
          return res.status(409).json({
            error: `Hoạt động còn ${linked.n} bản ghi khối lượng; không đổi được BOQ. Void hoặc chuyển các bản ghi trước.`,
            code: 'ACTIVITY_HAS_PROGRESS_ENTRIES', entries: linked.n,
          });
        }
      }
      if (b.boq_item_id === null) set('boq_item_id', null);
      else {
        const boq = await boqInProject(current.project_id, b.boq_item_id);
        if (!boq) return res.status(404).json({ error: 'BOQ item not found' });
        set('boq_item_id', boq.id);
      }
    }
    if (b.zone_id !== undefined) {
      if (b.zone_id === null) set('zone_id', null);
      else {
        const zone = await db.prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(Number(b.zone_id), current.project_id);
        if (!zone) return res.status(404).json({ error: 'Zone not found' });
        set('zone_id', zone.id);
      }
    }
    if (b.planned_start !== undefined) {
      if (b.planned_start !== null && !isIsoDate(b.planned_start)) return bad(res, 'planned_start must be YYYY-MM-DD');
      set('planned_start', b.planned_start);
    }
    if (b.planned_end !== undefined) {
      if (b.planned_end !== null && !isIsoDate(b.planned_end)) return bad(res, 'planned_end must be YYYY-MM-DD');
      set('planned_end', b.planned_end);
    }
    const plannedStart = b.planned_start === undefined ? dateKey(current.planned_start) : b.planned_start;
    const plannedEnd = b.planned_end === undefined ? dateKey(current.planned_end) : b.planned_end;
    if (plannedStart && plannedEnd && plannedEnd < plannedStart) return bad(res, 'planned_end must be on/after planned_start');
    if (b.duration_days !== undefined) {
      const v = asNumber(b.duration_days);
      if (v !== null && (!Number.isInteger(v) || v <= 0)) return bad(res, 'duration_days must be a positive integer');
      set('duration_days', v);
    }
    if (b.status !== undefined) {
      if (!['PLANNED', 'IN_PROGRESS', 'DONE', 'SUSPENDED'].includes(b.status)) return bad(res, 'invalid status');
      set('status', b.status);
    }
    if (fields.length === 0) return bad(res, 'no updatable fields');
    params.push(current.id, req.user.tenant_id);
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'activity', resourceId: current.id,
      context: { project_id: current.project_id },
      before: { code: current.code, status: current.status },
      after: b,
      note: `Sửa hoạt động ${current.code}`,
    }, async (client) => {
      const upd = await client.query(
        `UPDATE activities SET ${fields.join(', ')} WHERE id = $${params.length - 1} AND tenant_id = $${params.length} RETURNING *`,
        params,
      );
      return upd.rows[0];
    });
    res.json(row);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Mã hoạt động đã tồn tại trong dự án', code: 'DUPLICATE_ACTIVITY_CODE' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

const progressEntryRouter = Router();
progressEntryRouter.use(requireAuth);
progressEntryRouter.use('/:id', requireResourceProject({ table: 'progress_entries' }));
progressEntryRouter.use(permissionMiddleware);

async function loadEntry(req, res) {
  const row = await getDb().prepare('SELECT * FROM progress_entries WHERE id = ? AND tenant_id = ?')
    .getAsync(Number(req.params.id), req.user.tenant_id);
  if (!row) { res.status(404).json({ error: 'Progress entry not found' }); return null; }
  return row;
}

const isAdminOrCeo = (user) => user?.role === 'admin' || Number(user?.is_ceo) === 1;
const fourEyes = (row, req, res) => {
  if (row.submitted_by != null && Number(row.submitted_by) === Number(req.user.id) && !isAdminOrCeo(req.user)) {
    res.status(403).json({ error: 'Người nhập không được tự duyệt khối lượng của chính mình', code: 'SELF_VERIFICATION_FORBIDDEN' });
    return false;
  }
  return true;
};

progressEntryRouter.patch('/:id', async (req, res) => {
  try {
    const current = await loadEntry(req, res);
    if (!current) return;
    if (!['DRAFT', 'REJECTED'].includes(current.status)) {
      return res.status(409).json({ error: `Chỉ sửa được bản ghi DRAFT/REJECTED (hiện tại ${current.status})`, code: 'ENTRY_LOCKED' });
    }
    const b = req.body || {};
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 1}`); params.push(value); };
    if (b.entry_date !== undefined) {
      if (!isIsoDate(b.entry_date)) return bad(res, 'entry_date must be YYYY-MM-DD');
      set('entry_date', b.entry_date);
    }
    if (b.qty !== undefined) {
      // Cùng lý do với POST: NUMERIC(18,4) làm tròn 0.00004 thành 0.0000 và
      // CHECK > 0 ném 23514 → 500. Quantize rồi mới kiểm.
      const rawQty = asNumber(b.qty);
      const qty = quantize4(rawQty);
      if (!Number.isFinite(rawQty) || qty <= 0) return bad(res, 'qty must be > 0 after NUMERIC(18,4) rounding', 'INVALID_QTY');
      set('qty', qty);
    }
    if (b.note !== undefined) set('note', b.note || null);
    if (b.activity_id !== undefined) {
      if (b.activity_id === null) set('activity_id', null);
      else {
        const activity = await activityInProject(current.project_id, b.activity_id);
        if (!activity) return res.status(404).json({ error: 'Activity not found' });
        if (activity.boq_item_id && Number(activity.boq_item_id) !== Number(current.boq_item_id)) {
          return bad(res, 'activity does not belong to this BOQ item', 'ACTIVITY_BOQ_MISMATCH');
        }
        set('activity_id', activity.id);
      }
    }
    if (fields.length === 0) return bad(res, 'no updatable fields');
    params.push(current.id, req.user.tenant_id);
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'progress_entry', resourceId: current.id,
      context: { project_id: current.project_id },
      before: { qty: current.qty, entry_date: current.entry_date, status: current.status },
      after: b,
      note: `Sửa khối lượng #${current.id}`,
    }, async (client) => {
      const upd = await client.query(
        `UPDATE progress_entries SET ${fields.join(', ')}
          WHERE id = $${params.length - 1} AND tenant_id = $${params.length} AND status IN ('DRAFT','REJECTED')
          RETURNING *`,
        params,
      );
      if (!upd.rows[0]) throw Object.assign(new Error('Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_ENTRY' });
      // Đồng bộ dòng báo cáo ngày liên kết trong cùng tx (1 dòng = 1 entry là
      // bất biến của miền hiện trường; PATCH entry trực tiếp trước đây làm
      // lệch quantity/activity/note giữa hai màn).
      const sets = [];
      const syncParams = [];
      if (b.qty !== undefined) { syncParams.push(quantize4(asNumber(b.qty))); sets.push(`quantity = $${syncParams.length}`); }
      if (b.activity_id !== undefined) { syncParams.push(b.activity_id ? Number(b.activity_id) : null); sets.push(`activity_id = $${syncParams.length}`); }
      if (b.note !== undefined) { syncParams.push(b.note || null); sets.push(`notes = $${syncParams.length}`); }
      if (sets.length) {
        syncParams.push(current.id);
        await client.query(
          `UPDATE daily_work_items SET ${sets.join(', ')} WHERE progress_entry_id = $${syncParams.length}`,
          syncParams,
        );
      }
      return upd.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

async function transitionEntry(req, res, { to, extraSet = '', extraParams = [], guard = null }) {
  const current = await loadEntry(req, res);
  if (!current) return null;
  const check = checkTransition('progress_entry', current.status, to);
  if (!check.ok) {
    res.status(422).json({ error: check.error, code: 'INVALID_TRANSITION' });
    return null;
  }
  const params = [to, ...extraParams, current.id, req.user.tenant_id, current.status];
  const idIndex = 2 + extraParams.length;
  const setParts = ['status = $1', ...(extraSet ? extraSet.split(',').map((s) => s.trim()) : [])];
  const row = await withAudit(req, {
    action: to === 'VERIFIED' ? 'APPROVE' : to === 'REJECTED' ? 'REJECT' : to,
    resourceType: 'progress_entry', resourceId: current.id,
    context: { project_id: current.project_id },
    before: { status: current.status, qty: current.qty },
    after: { status: to },
    note: `Khối lượng #${current.id}: ${current.status} → ${to}`,
  }, async (client) => {
    if (guard) await guard(client, current);
    const upd = await client.query(
      `UPDATE progress_entries SET ${setParts.join(', ')}
        WHERE id = $${idIndex} AND tenant_id = $${idIndex + 1} AND status = $${idIndex + 2}
        RETURNING *`,
      params,
    );
    if (!upd.rows[0]) throw Object.assign(new Error('Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_ENTRY' });
    return upd.rows[0];
  });
  return row;
}

progressEntryRouter.post('/:id/submit', async (req, res) => {
  try {
    const row = await transitionEntry(req, res, {
      to: 'SUBMITTED',
      extraSet: 'submitted_by = $2, submitted_at = now(), rejection_reason = NULL',
      extraParams: [req.user.id],
    });
    if (row) res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// Bốn mắt trong transaction: đọc lại submitted_by của dòng đã khoá — kiểm
// ngoài tx dùng bản đã stale có thể bị lách bằng reject+resubmit song song.
async function fourEyesGuard(client, current, req) {
  const fresh = (await client.query(
    'SELECT submitted_by FROM progress_entries WHERE id = $1 FOR UPDATE', [current.id],
  )).rows[0];
  if (fresh?.submitted_by != null && Number(fresh.submitted_by) === Number(req.user.id) && !isAdminOrCeo(req.user)) {
    throw Object.assign(new Error('Người trình không được tự duyệt khối lượng của chính mình'), {
      status: 403, code: 'SELF_VERIFICATION_FORBIDDEN',
    });
  }
}

progressEntryRouter.post('/:id/verify', async (req, res) => {
  try {
    const current = await loadEntry(req, res);
    if (!current) return;
    const row = await transitionEntry(req, res, {
      to: 'VERIFIED',
      extraSet: 'verified_by = $2, verified_at = now()',
      extraParams: [req.user.id],
      guard: (client, cur) => fourEyesGuard(client, cur, req),
    });
    if (row) res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

progressEntryRouter.post('/:id/reject', async (req, res) => {
  try {
    const current = await loadEntry(req, res);
    if (!current) return;
    if (!fourEyes(current, req, res)) return;
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return bad(res, 'reason required', 'REASON_REQUIRED');
    const row = await transitionEntry(req, res, {
      to: 'REJECTED',
      extraSet: 'rejected_by = $2, rejected_at = now(), rejection_reason = $3',
      extraParams: [req.user.id, reason],
      guard: (client, cur) => fourEyesGuard(client, cur, req),
    });
    if (row) res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

progressEntryRouter.post('/:id/void', async (req, res) => {
  try {
    const row = await transitionEntry(req, res, {
      to: 'VOIDED',
      extraSet: 'voided_by = $2, voided_at = now()',
      extraParams: [req.user.id],
      guard: async (client, current) => {
        // Báo cáo ngày đã duyệt là chủ của dòng khối lượng này: huỷ dòng riêng
        // lẻ sẽ làm tiến độ đã duyệt biến mất trong khi báo cáo vẫn APPROVED.
        // Khoá dòng báo cáo TRƯỚC (cùng thứ tự với route duyệt: report rồi
        // entry) để approve và void chạy song song không lọt lưới.
        const reports = (await client.query(
          `SELECT d.id, d.status FROM daily_reports d
             JOIN daily_work_items w ON w.daily_report_id = d.id
            WHERE w.progress_entry_id = $1
            ORDER BY d.id FOR UPDATE OF d`,
          [current.id],
        )).rows;
        const approved = reports.find((report) => report.status === 'APPROVED');
        if (approved) {
          throw Object.assign(
            new Error(`Khối lượng thuộc báo cáo ngày #${approved.id} đã duyệt; huỷ báo cáo thay vì huỷ dòng`),
            { status: 409, code: 'ENTRY_IN_APPROVED_REPORT' },
          );
        }
      },
    });
    if (row) res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

export { boqRouter, activityRouter, progressEntryRouter };
