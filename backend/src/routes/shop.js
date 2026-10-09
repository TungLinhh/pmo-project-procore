// Shop drawing routes — submit + level approval (chain-aware, see lib/approval.js).
// No chain configured → legacy single-step (DRAFT→SUBMITTED→APPROVED).
// Chain configured → approve level-by-level via /approve-level; the direct
// →APPROVED shortcut is rejected (422) for multi-level chains.
// State machine:
//   DRAFT → SUBMITTED → (REJECTED → DRAFT re-submit) | (BQL_L1_PASS → L2 → ... → L5 → APPROVED)
//
// Schema: shop_drawings có sẵn bql_l1_response, bql_l1_date, bql_l1_comment (tương tự L2-L5)
// Response values: 'P' = Pass, 'F' = Fail, 'C' = Conditional, NULL = pending
//
// Mỗi level có thể pass hoặc fail. Nếu fail → status = REJECTED, PM sửa + re-submit (version++)
// Nếu pass L1 → L2 → L3 → L4 → L5 → APPROVED

import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireResourceProject, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { checkTransition, checkLifecycle } from '../lib/transitions.js';
import { resolveChain, satisfiesLevel } from '../lib/approval.js';
import { notifyMany } from '../services/notify.js';
import { errorBody } from '../lib/error-body.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use('/:id', requireResourceProject({ table: 'shop_drawings' }));
router.use(permissionMiddleware);

const MAX_LEVEL = 5; // L1-L5

// ===== Create shop drawing =====
router.post('/', async (req, res) => {
  const db = getDb();
  const { project_id, zone_id, drawing_code, name_vi, name_en, planned_submit_date, work_item_id } = req.body || {};
  if (!project_id || !zone_id || !drawing_code) {
    return res.status(400).json({ error: 'project_id, zone_id, drawing_code required' });
  }
  if (!(await checkProjectAccess(req.user, Number(project_id)))) {
    return res.status(404).json({ error: 'Project not found' });
  }
  const zone = await db.prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(zone_id, project_id);
  if (!zone) return res.status(404).json({ error: 'Zone not found' });
  if (work_item_id) {
    const linked = await getDb().prepare('SELECT id FROM work_items WHERE id = ? AND project_id = ?').getAsync(work_item_id, project_id);
    if (!linked) return res.status(404).json({ error: 'Work item not found' });
  }
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'shop_drawing',
      context: { project_id, zone_id, drawing_code },
      after: { project_id, zone_id, drawing_code, name_vi, name_en },
      note: `Tạo shop drawing ${drawing_code}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO shop_drawings (project_id, zone_id, work_item_id, drawing_code, name_vi, name_en, planned_submit_date, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', now()) RETURNING *`,
        [project_id, zone_id, work_item_id || null, drawing_code, name_vi, name_en, planned_submit_date || null]
      );
      return ins.rows[0];
    });
    res.json(r);
  } catch (e) {
    // 23505 = `shop_project_code_idx` (project_id, drawing_code) đã có bản ghi đó.
    // Đo 2026-10-03: tạo trùng `drawing_code` trả **500 "Internal error"** vì Postgres
    // ném unique violation và `e.status` không có. 500 là câu trả lời sai: nó nói "lỗi
    // hệ thống, thử lại", trong khi nguyên nhân là người dùng nhập mã đã tồn tại và chỉ
    // cần sửa lại mã. Chuẩn 409 đã dùng ở `routes/payment.js:54,109,429`.
    if (String(e.code) === '23505') {
      return res.status(409).json({
        error: `drawing_code đã tồn tại trong dự án: ${drawing_code}`,
        code: 'DUPLICATE_DRAWING_CODE',
        field: 'drawing_code',
      });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ===== List shop drawings =====
// T32: server search/filter/sort/page (whitelist, không nội suy) + zone_code.
// Không giới hạn client — tổng khớp đúng bộ lọc qua X-Total-Count.
const SHOP_SORTABLE = new Set(['id', 'drawing_code', 'planned_submit_date', 'actual_submit_date', 'status']);
function shopScope(query) {
  const { project_id, status, search, zone, sort } = query;
  const where = ['sd.project_id = $1'];
  const params = [project_id];
  let i = 2;
  if (status) { where.push(`sd.status = $${i++}`); params.push(status); }
  if (search) {
    where.push(`(sd.drawing_code ILIKE $${i} OR sd.name_vi ILIKE $${i} OR sd.name_en ILIKE $${i})`);
    params.push(`%${search}%`); i++;
  }
  if (zone) { where.push(`(z.code = $${i} OR CAST(sd.zone_id AS TEXT) = $${i})`); params.push(zone); i++; }
  let order = 'sd.id DESC';
  if (sort) {
    const [field, dir] = String(sort).split(':');
    if (SHOP_SORTABLE.has(field)) order = `sd.${field} ${dir === 'asc' ? 'ASC' : 'DESC'}`;
  }
  return { where: where.join(' AND '), params, order };
}
router.get('/', async (req, res) => {
  const db = getDb();
  const { project_id } = req.query;
  const { limit, offset } = readPage(req.query);
  if (!project_id) return res.status(400).json({ error: 'project_id required' });
  if (!(await checkProjectAccess(req.user, Number(project_id)))) return res.status(404).json({ error: 'Project not found' });
  const { where, params, order } = shopScope(req.query);
  const clause = where;
  // LIMIT/OFFSET là tham số, không nội suy: `?limit` là do người dùng gửi.
  const rows = await db.prepare(
    `SELECT sd.*, z.code AS zone_code FROM shop_drawings sd
     LEFT JOIN zones z ON z.id = sd.zone_id
     WHERE ${clause} ORDER BY ${order} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`
  ).allAsync(...params, limit, offset);
  const [{ total }] = await db.prepare(
    `SELECT count(*)::int AS total FROM shop_drawings sd
     LEFT JOIN zones z ON z.id = sd.zone_id WHERE ${clause}`
  ).allAsync(...params);
  withTotal(res, total);
  res.json(rows);
});

// T32: summary toàn phạm vi cho 4 KPI + donut (cùng scope JOIN/bộ lọc với
// queue, không page.length). Official giữ nguyên; legacy chỉ derived/conflict.
router.get('/summary', async (req, res) => {
  try {
    const db = getDb();
    const { project_id } = req.query;
    if (!project_id) return res.status(400).json({ error: 'project_id required' });
    if (!(await checkProjectAccess(req.user, Number(project_id)))) return res.status(404).json({ error: 'Project not found' });
    const { where, params } = shopScope(req.query);
    const one = async (extra) => ((await db.prepare(
      `SELECT count(*)::int AS n FROM shop_drawings sd
       LEFT JOIN zones z ON z.id = sd.zone_id WHERE ${where} AND (${extra})`
    ).allAsync(...params))[0]?.n || 0);
    const total = ((await db.prepare(
      `SELECT count(*)::int AS n FROM shop_drawings sd
       LEFT JOIN zones z ON z.id = sd.zone_id WHERE ${where}`
    ).allAsync(...params))[0]?.n || 0);
    const byStatus = await db.prepare(
      `SELECT sd.status, count(*)::int AS n FROM shop_drawings sd
       LEFT JOIN zones z ON z.id = sd.zone_id WHERE ${where} GROUP BY sd.status`
    ).allAsync(...params);
    res.json({
      project_id: Number(project_id),
      filters: { status: req.query.status || null, search: req.query.search || null, zone: req.query.zone || null },
      total,
      approved: await one("sd.status = 'APPROVED'"),
      review_pending: await one("sd.status IN ('SUBMITTED','REVIEW')"),
      submission_late: await one("sd.planned_submit_date < CURRENT_DATE AND sd.actual_submit_date IS NULL AND sd.planned_submit_date IS NOT NULL AND sd.status NOT IN ('APPROVED','REJECTED')"),
      revision: await one("sd.rs1_actual_date IS NOT NULL"),
      conflict: await one("sd.approval_date IS NOT NULL AND sd.status <> 'APPROVED'"),
      statuses: byStatus,
    });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ===== Get single shop drawing =====
router.get('/:id', async (req, res) => {
  const db = getDb();
  const r = await db.prepare('SELECT sd.*, z.code AS zone_code FROM shop_drawings sd LEFT JOIN zones z ON z.id = sd.zone_id WHERE sd.id = $1').getAsync(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  res.json(r);
});

// ===== PATCH (edit DRAFT/REJECTED) =====
router.patch('/:id', async (req, res) => {
  const db = getDb();
  const old = await db.prepare('SELECT * FROM shop_drawings WHERE id = $1').getAsync(req.params.id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  if (!['DRAFT', 'REJECTED'].includes(old.status)) {
    return res.status(422).json({ error: `Chỉ sửa được khi DRAFT/REJECTED. Hiện tại: ${old.status}` });
  }
  const allowed = ['name_vi', 'name_en', 'progress_pct', 'planned_submit_date', 'notes', 'drawing_code', 'work_item_id'];
  const updates = [];
  const params = [];
  const fieldChanges = [];
  let i = 1;
  for (const k of allowed) {
    if (k in (req.body || {})) {
      updates.push(`${k} = $${i++}`);
      params.push(req.body[k]);
      fieldChanges.push({ field: k, from: old[k], to: req.body[k] });
    }
  }
  if (!updates.length) return res.status(400).json({ error: 'No editable fields provided' });
  if ('work_item_id' in (req.body || {}) && req.body.work_item_id != null) {
    const linked = await db.prepare('SELECT id FROM work_items WHERE id = ? AND project_id = ?').getAsync(req.body.work_item_id, old.project_id);
    if (!linked) return res.status(404).json({ error: 'Work item not found' });
  }
  params.push(req.params.id);
  try {
    const result = await withAudit(req, {
      action: 'UPDATE', resourceType: 'shop_drawing', resourceId: Number(req.params.id),
      context: { project_id: old.project_id, zone_id: old.zone_id, drawing_code: old.drawing_code },
      before: old,
      after: { ...old, ...req.body },
      fieldChanges,
      note: `Edit shop drawing (${old.status})`,
    }, async (client) => {
      // `AND status IN ('DRAFT','REJECTED')` trong **chính câu UPDATE**, không chỉ ở
      // kiểm tra ngoài transaction. Nếu không, một `POST /:id/transition` (→ SUBMITTED)
      // đi qua giữa lúc đọc và lúc ghi thì PATCH vẫn sửa được bản vẽ đã trình duyệt —
      // kể cả đổi `drawing_code` của một tài liệu đã duyệt, phá vỡ danh tính mà cả
      // chuỗi duyệt BQL dựa vào. Các route anh em trong chính file này đã làm đúng
      // (`AND status = $5` ở L183/L299).
      const r = await client.query(
        `UPDATE shop_drawings SET ${updates.join(', ')} WHERE id = $${i} AND status IN ('DRAFT', 'REJECTED') RETURNING *`,
        params
      );
      if (!r.rows[0]) {
        throw Object.assign(
          new Error('Bản vẽ đã chuyển trạng thái, không sửa được nữa — tải lại và thử lại'),
          { status: 409 },
        );
      }
      return r.rows[0];
    });
    res.json(result);
  } catch (e) {
    // Đổi `drawing_code` sang mã đã có ở hồ sơ khác cũng dính `shop_project_code_idx`.
    if (String(e.code) === '23505') {
      return res.status(409).json({
        error: 'drawing_code đã tồn tại ở hồ sơ khác trong dự án',
        code: 'DUPLICATE_DRAWING_CODE',
        field: 'drawing_code',
      });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ===== Transition: submit / approve / reject (single-level) =====
router.post('/:id/transition', async (req, res) => {
  const db = getDb();
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be integer' });
  const { to_status, comment } = {
    to_status: req.body?.to_status ?? req.body?.new_status,
    comment: req.body?.comment ?? req.body?.reason ?? null,
  };
  const old = await db.prepare('SELECT * FROM shop_drawings WHERE id = $1').getAsync(id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  if (!['SUBMITTED', 'APPROVED', 'REJECTED'].includes(to_status)) {
    return res.status(400).json({ error: `Invalid to_status: ${to_status}` });
  }
  const t = checkTransition('shop_drawing', old.status, to_status);
  if (!t.ok) {
    return res.status(422).json({ error: t.error });
  }
  // Chain-aware: a multi-level chain must be approved level by level —
  // the single-step shortcut is only legal with no chain (legacy) or 1 level.
  if (to_status === 'APPROVED') {
    const chain = await resolveChain(db, req.user.tenant_id, old.project_id, 'shop_drawing');
    if (chain && chain.length > 1) {
      return res.status(422).json({ error: `Chain ${chain.length} levels: duyệt từng level qua /approve-level` });
    }
  }
  try {
    const result = await withAudit(req, {
      action: to_status === 'APPROVED' ? 'APPROVE' : to_status === 'REJECTED' ? 'REJECT' : 'STATUS_CHANGE',
      resourceType: 'shop_drawing', resourceId: id,
      context: { project_id: old.project_id, drawing_code: old.drawing_code },
      before: old,
      after: { ...old, status: to_status },
      fieldChanges: [{ field: 'status', from: old.status, to: to_status }],
      note: comment || `${old.status} → ${to_status}`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE shop_drawings SET status = $1::workflow_status, approval_date = CASE WHEN $1::workflow_status = 'APPROVED' THEN CURRENT_DATE ELSE approval_date END, actual_submit_date = CASE WHEN $1::workflow_status = 'SUBMITTED' AND actual_submit_date IS NULL THEN CURRENT_DATE ELSE actual_submit_date END, rejected_reason = CASE WHEN $1::workflow_status = 'REJECTED' THEN $2 ELSE rejected_reason END, rejected_at = CASE WHEN $1::workflow_status = 'REJECTED' THEN now() ELSE rejected_at END, rejected_by = CASE WHEN $1::workflow_status = 'REJECTED' THEN $3 ELSE rejected_by END WHERE id = $4 AND status = $5::workflow_status RETURNING *`,
        [to_status, comment || null, req.user.id, id, old.status]
      );
      if (!r.rows[0]) throw Object.assign(new Error('Shop drawing changed; reload and retry'), { status: 409 });
      return r.rows[0];
    });
    const { emitDecision } = await import('../lib/events.js');
    await emitDecision(db, req.user.tenant_id, { kind: 'shop_drawing', id, label: old.drawing_code, decision: to_status, projectId: old.project_id });
    res.json(result);
  } catch (e) {
    console.error('[shop transition]', req.params.id, '→', to_status, '|', e.message);
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Record the construction revision after an IFC drawing has been approved.
router.post('/:id/as-built', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be integer' });
  const db = getDb();
  const old = await db.prepare('SELECT * FROM shop_drawings WHERE id = ?').getAsync(id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  if (old.status !== 'APPROVED') return res.status(422).json({ error: 'Chỉ shopdrawing APPROVED mới cập nhật as-built' });
  const lifecycle = checkLifecycle('shop_as_built', old.as_built_status || 'PENDING', 'RECORDED');
  if (!lifecycle.ok) return res.status(409).json({ error: lifecycle.error });
  const notes = req.body?.notes == null ? null : String(req.body.notes).slice(0, 4000);
  try {
    const row = await withAudit(req, {
      action: 'AS_BUILT', resourceType: 'shop_drawing', resourceId: id,
      context: { project_id: old.project_id, drawing_code: old.drawing_code },
      before: { as_built_status: old.as_built_status, as_built_at: old.as_built_at },
      after: { as_built_status: 'RECORDED', as_built_at: new Date().toISOString(), notes },
      fieldChanges: [{ field: 'as_built_status', from: old.as_built_status, to: 'RECORDED' }],
      note: `Cập nhật as-built cho ${old.drawing_code}`,
    }, async (client) => {
      const result = await client.query(
        `UPDATE shop_drawings
         SET as_built_status = 'RECORDED', as_built_at = now(), as_built_by = $1, as_built_notes = $2
         WHERE id = $3 AND status = 'APPROVED' AND as_built_status = 'PENDING'
         RETURNING *`,
        [req.user.id, notes, id]
      );
      if (result.rowCount !== 1) throw Object.assign(new Error('As-built đã được cập nhật bởi phiên khác'), { status: 409 });
      return result.rows[0];
    });
    res.status(201).json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ===== L1-L5 approve at specific level =====
// POST /api/shop-drawings/:id/approve-level { level: 1, response: 'P'|'F'|'C', comment: '...' }
// Role gate is chain-aware: with a chain, the level's role decides (ADMIN/CEO
// bypass); without a chain, legacy admin/ceo/pmo may approve any level.
router.post('/:id/approve-level', async (req, res) => {
  const db = getDb();
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be integer' });
  const { level, response, comment } = req.body || {};
  const lvl = parseInt(level, 10);
  if (!Number.isInteger(lvl) || lvl < 1 || lvl > MAX_LEVEL) {
    return res.status(400).json({ error: `level must be 1-${MAX_LEVEL}` });
  }
  if (!['P', 'F', 'C'].includes(response)) {
    return res.status(400).json({ error: "response must be 'P' (Pass), 'F' (Fail), 'C' (Conditional)" });
  }
  const old = await db.prepare('SELECT * FROM shop_drawings WHERE id = $1').getAsync(id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  // Chain-aware cap + per-level role (no chain = legacy: 5 levels, admin/ceo/pmo).
  const chain = await resolveChain(db, req.user.tenant_id, old.project_id, 'shop_drawing');
  const maxLvl = chain?.length ?? MAX_LEVEL;
  if (lvl > maxLvl) {
    return res.status(400).json({ error: `level must be 1-${maxLvl} (chain)` });
  }
  const requiredRole = chain?.[lvl - 1]?.role;
  if (chain) {
    if (requiredRole && !satisfiesLevel(req.user, requiredRole)) {
      return res.status(403).json({ error: `L${lvl} yêu cầu role ${requiredRole}` });
    }
  } else if (!['admin', 'ceo', 'pmo'].includes(req.user.role) && !req.user.is_ceo) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (old.status === 'APPROVED') {
    return res.status(422).json({ error: 'Đã approved rồi, không thể duyệt thêm' });
  }
  if (old.status === 'DRAFT' || old.status === 'REJECTED') {
    return res.status(422).json({ error: `Phải submit trước khi approve. Hiện tại: ${old.status}` });
  }
  if (old[`bql_l${lvl}_response`]) {
    return res.status(409).json({ error: `L${lvl} đã có quyết định; không thể ghi đè` });
  }

  // Check previous levels passed
  for (let i = 1; i < lvl; i++) {
    if (old[`bql_l${i}_response`] !== 'P' && old[`bql_l${i}_response`] !== 'C') {
      return res.status(422).json({ error: `L${i} chưa được duyệt Pass. Hiện tại: ${old[`bql_l${i}_response`] || 'pending'}` });
    }
  }

  // Update (chain-aware: final level approves, earlier levels keep SUBMITTED)
  const newStatus = response === 'F' ? 'REJECTED' : (lvl === maxLvl ? 'APPROVED' : 'SUBMITTED');
  const approvalDate = newStatus === 'APPROVED' ? new Date().toISOString() : null;

  try {
    const result = await withAudit(req, {
      action: response === 'F' ? 'REJECT' : 'APPROVE',
      resourceType: 'shop_drawing', resourceId: id,
      context: { project_id: old.project_id, drawing_code: old.drawing_code, level: lvl },
      before: old,
      after: { ...old, [`bql_l${lvl}_response`]: response, status: newStatus, approval_date: approvalDate },
      fieldChanges: [
        { field: `bql_l${lvl}_response`, from: old[`bql_l${lvl}_response`], to: response },
        { field: 'status', from: old.status, to: newStatus },
      ],
      note: `L${lvl} ${response === 'F' ? 'FAIL' : 'PASS'}${comment ? ': ' + comment : ''}`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE shop_drawings SET bql_l${lvl}_response = $1, bql_l${lvl}_date = CURRENT_DATE, bql_l${lvl}_comment = $2, status = $3::workflow_status, approval_date = $4, rejected_reason = CASE WHEN $3::workflow_status = 'REJECTED' THEN $5 ELSE rejected_reason END, rejected_at = CASE WHEN $3::workflow_status = 'REJECTED' THEN now() ELSE rejected_at END, rejected_by = CASE WHEN $3::workflow_status = 'REJECTED' THEN $6 ELSE rejected_by END WHERE id = $7 AND status = $8::workflow_status AND bql_l${lvl}_response IS NULL RETURNING *`,
        [response, comment || null, newStatus, approvalDate, comment || null, req.user.id, id, old.status]
      );
      if (!r.rows[0]) throw Object.assign(new Error('Shop drawing changed; reload and retry'), { status: 409 });
      return r.rows[0];
    });
    if (newStatus === 'APPROVED' || newStatus === 'REJECTED') {
      const { emitDecision } = await import('../lib/events.js');
      await emitDecision(db, req.user.tenant_id, { kind: 'shop_drawing', id, label: old.drawing_code, decision: newStatus, projectId: old.project_id });
    }
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ===== Get current approval state =====
router.get('/:id/approval-state', async (req, res) => {
  const db = getDb();
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be integer' });
  const sd = await db.prepare('SELECT id, project_id, drawing_code, status, bql_l1_response, bql_l1_date, bql_l1_comment, bql_l2_response, bql_l2_date, bql_l2_comment, bql_l3_response, bql_l3_date, bql_l3_comment, bql_l4_response, bql_l4_date, bql_l4_comment, bql_l5_response, bql_l5_date, bql_l5_comment, approval_date, rejected_reason FROM shop_drawings WHERE id = $1').getAsync(id);
  if (!sd) return res.status(404).json({ error: 'Not found' });
  const levels = [];
  for (let i = 1; i <= MAX_LEVEL; i++) {
    const resp = sd[`bql_l${i}_response`];
    const date = sd[`bql_l${i}_date`];
    const comment = sd[`bql_l${i}_comment`];
    levels.push({
      level: i,
      response: resp || 'PENDING',
      date,
      comment,
      is_current: !resp && sd.status === 'SUBMITTED' && (i === 1 || sd[`bql_l${i-1}_response`] === 'P' || sd[`bql_l${i-1}_response`] === 'C'),
    });
  }
  const currentLevel = levels.find(l => l.is_current);
  const chain = await resolveChain(db, req.user.tenant_id, sd.project_id ?? null, 'shop_drawing');
  res.json({
    id: sd.id,
    drawing_code: sd.drawing_code,
    status: sd.status,
    approval_date: sd.approval_date,
    rejected_reason: sd.rejected_reason,
    chain: chain ?? null,
    max_level: chain?.length ?? MAX_LEVEL,
    levels,
    current_level: currentLevel?.level || null,
    is_fully_approved: sd.status === 'APPROVED',
  });
});

// ===== History =====
router.get('/:id/history', async (req, res) => {
  const db = getDb();
  const rows = await db.prepare(`
    SELECT id, action, created_at, user_name, field_changes, note
    FROM audit_log
    WHERE resource_type = 'shop_drawing' AND resource_id = $1
    ORDER BY created_at DESC
  `).allAsync(req.params.id);
  res.json(rows);
});

export default router;
