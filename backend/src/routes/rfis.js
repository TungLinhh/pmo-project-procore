// RFI + sổ bản vẽ theo revision (P0-3).
//
// `/api/projects/:id/rfis` + tờ bản vẽ  — project-scoped (list/create).
// `/api/rfis/:id`           — chi tiết + transition (OPEN/ANSWERED/CLOSED/VOID).
// `/api/drawing-sheets/:id` — chi tiết tờ + tạo revision.
// `/api/drawing-revisions/:id/transition` — phát hành (ISSUED) / huỷ.
//
// Mọi thay đổi qua `withAudit` + `checkTransition`. Số RFI cấp bằng
// pg_advisory_xact_lock + MAX(seq)+1 trong cùng transaction với INSERT
// (mẫu routes/kpi.js) — UNIQUE(project_id, seq) ở DB là lưới cuối.
// Revision bản vẽ: khóa dòng tờ FOR UPDATE rồi +1 (mẫu submittals).
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireResourceProject, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { checkTransition } from '../lib/transitions.js';
import { errorBody } from '../lib/error-body.js';
import { intQuery } from '../lib/params.js';
import { parseDateOnly, businessToday, BUSINESS_TODAY_SQL } from '../lib/dates.js';
import { rfiCode } from '../lib/rfis.js';

const bad = (res, message, code = 'INVALID_RFI') => res.status(422).json({ error: message, code });

function invalidReference(b, fields) {
  return fields.find((field) => {
    const value = b[field];
    if (value == null || value === '') return false;
    const id = Number(value);
    return !['number', 'string'].includes(typeof value) || !Number.isInteger(id) || id < 1 || id > 2147483647;
  });
}

async function projectOr404(req, res, projectId) {
  if (!(await checkProjectAccess(req.user, projectId))) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  const project = await getDb().prepare('SELECT id, tenant_id FROM projects WHERE id = ?').getAsync(projectId);
  if (!project || project.tenant_id !== req.user.tenant_id) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  return project;
}

// ── RFI project-scoped ────────────────────────────────────────────────────────
export const projectRfisRouter = Router({ mergeParams: true });
projectRfisRouter.use(requireAuth);
projectRfisRouter.use(permissionMiddleware);

projectRfisRouter.get('/', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!(await projectOr404(req, res, projectId))) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['tenant_id = ?', 'project_id = ?'];
    const params = [req.user.tenant_id, projectId];
    if (req.query.status) { where.push('status = ?'); params.push(String(req.query.status)); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM rfis WHERE ${where.join(' AND ')}`).getAsync(...params);
    const rows = await db.prepare(
      `SELECT * FROM rfis WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectRfisRouter.post('/', async (req, res) => {
  const b = req.body || {};
  try {
    const projectId = Number(req.params.id);
    if (!String(b.title_vi || '').trim()) return bad(res, 'title_vi required', 'TITLE_REQUIRED');
    if (!String(b.question || '').trim()) return bad(res, 'question required', 'QUESTION_REQUIRED');
    const invalid = invalidReference(b, ['zone_id', 'work_item_id', 'drawing_revision_id', 'submittal_id', 'respondent_id']);
    if (invalid) return bad(res, `${invalid} must be a positive integer`);
    let dueOn = null;
    if (b.due_on != null && b.due_on !== '') {
      if (!parseDateOnly(String(b.due_on))) return bad(res, 'due_on must be a valid YYYY-MM-DD date', 'INVALID_DATE');
      dueOn = String(b.due_on).slice(0, 10);
    }
    const db = getDb();
    if (!(await projectOr404(req, res, projectId))) return;
    if (b.zone_id) {
      const zone = await db.prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(Number(b.zone_id), projectId);
      if (!zone) return res.status(404).json({ error: 'Zone not found' });
    }
    if (b.work_item_id) {
      const wi = await db.prepare('SELECT id FROM work_items WHERE id = ? AND project_id = ?').getAsync(Number(b.work_item_id), projectId);
      if (!wi) return res.status(404).json({ error: 'Work item not found' });
    }
    if (b.submittal_id) {
      const sub = await db.prepare('SELECT id FROM submittals WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(Number(b.submittal_id), projectId, req.user.tenant_id);
      if (!sub) return res.status(404).json({ error: 'Submittal not found' });
    }
    if (b.drawing_revision_id) {
      const rev = await db.prepare(
        `SELECT r.id FROM drawing_revisions r JOIN drawing_sheets s ON s.id = r.sheet_id
         WHERE r.id = ? AND s.project_id = ? AND s.tenant_id = ?`,
      ).getAsync(Number(b.drawing_revision_id), projectId, req.user.tenant_id);
      if (!rev) return res.status(404).json({ error: 'Drawing revision not found' });
    }
    if (b.respondent_id) {
      const user = await db.prepare('SELECT id FROM users WHERE id = ? AND tenant_id = ?')
        .getAsync(Number(b.respondent_id), req.user.tenant_id);
      if (!user) return res.status(404).json({ error: 'Respondent not found' });
      // Người được hỏi phải là thành viên dự án (hoặc PM của dự án) — gán
      // cho người ngoài dự án là ball-in-court trên giấy (audit M5).
      const member = await db.prepare(
        `SELECT 1 AS ok FROM projects p
         WHERE p.id = ? AND (p.pm_user_id = ? OR EXISTS (
           SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?))`,
      ).getAsync(projectId, Number(b.respondent_id), Number(b.respondent_id));
      if (!member) return bad(res, 'respondent must be a member of this project', 'RESPONDENT_NOT_MEMBER');
    }
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'rfi',
      context: { project_id: projectId },
      after: { project_id: projectId, title_vi: String(b.title_vi).trim(), status: 'DRAFT' },
      note: `Tạo RFI: ${String(b.title_vi).trim()}`,
    }, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [`rfi:${projectId}`, 'seq']);
      const lastSeq = await client.query(
        'SELECT COALESCE(MAX(seq), 0) AS seq FROM rfis WHERE tenant_id = $1 AND project_id = $2',
        [req.user.tenant_id, projectId],
      );
      const seq = Number(lastSeq.rows[0]?.seq || 0) + 1;
      const ins = await client.query(
        `INSERT INTO rfis
           (tenant_id, project_id, seq, code, title_vi, question, discipline, zone_id, work_item_id,
            drawing_revision_id, submittal_id, respondent_id, due_on, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [req.user.tenant_id, projectId, seq, rfiCode(seq), String(b.title_vi).trim(), String(b.question).trim(),
          b.discipline || null, b.zone_id ? Number(b.zone_id) : null, b.work_item_id ? Number(b.work_item_id) : null,
          b.drawing_revision_id ? Number(b.drawing_revision_id) : null, b.submittal_id ? Number(b.submittal_id) : null,
          b.respondent_id ? Number(b.respondent_id) : null, dueOn ?? businessToday(), req.user.id],
      );
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') {
      return res.status(409).json({ error: 'Số RFI vừa bị cấp cho yêu cầu khác — thử lại', code: 'DUPLICATE_RFI_SEQ' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── RFI resource-scoped ───────────────────────────────────────────────────────
export const rfiResourceRouter = Router();
rfiResourceRouter.use(requireAuth);
rfiResourceRouter.use('/:id', requireResourceProject({ table: 'rfis' }));
rfiResourceRouter.use(permissionMiddleware);

rfiResourceRouter.get('/:id', async (req, res) => {
  try {
    const db = getDb();
    const row = await db.prepare('SELECT * FROM rfis WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!row) return res.status(404).json({ error: 'RFI not found' });
    // can_answer: UI ẩn nút Trả lời cho người không có quyền (verify defect 2)
    // — cùng điều kiện backend dùng khi transition sang ANSWERED.
    const proj = await db.prepare('SELECT pm_user_id FROM projects WHERE id = ?').getAsync(row.project_id);
    const canAnswer = (row.respondent_id != null && Number(row.respondent_id) === Number(req.user.id))
      || (proj?.pm_user_id != null && Number(proj.pm_user_id) === Number(req.user.id))
      || req.user.role === 'admin' || !!req.user.is_ceo;
    res.json({ ...row, can_answer: canAnswer });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

rfiResourceRouter.post('/:id/transition', async (req, res) => {
  try {
    const db = getDb();
    const to = String(req.body?.to_status || '');
    const old = await db.prepare('SELECT * FROM rfis WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!old) return res.status(404).json({ error: 'RFI not found' });
    const check = checkTransition('rfi', old.status, to);
    if (!check.ok) return bad(res, check.error, 'INVALID_TRANSITION');
    const answer = String(req.body?.answer || '').trim();
    if (to === 'ANSWERED' && !answer) return bad(res, 'answer required to answer an RFI', 'ANSWER_REQUIRED');
    const voidReason = String(req.body?.reason || '').trim();
    if (to === 'VOID' && !voidReason) return bad(res, 'reason required to void an RFI', 'REASON_REQUIRED');
    if (to === 'ANSWERED') {
      // Chỉ respondent được gán, PM dự án, hoặc admin/CEO mới trả lời được.
      const proj = await db.prepare('SELECT pm_user_id FROM projects WHERE id = ?').getAsync(old.project_id);
      const isRespondent = old.respondent_id != null && Number(old.respondent_id) === Number(req.user.id);
      const isPm = proj?.pm_user_id != null && Number(proj.pm_user_id) === Number(req.user.id);
      if (!isRespondent && !isPm && req.user.role !== 'admin' && !req.user.is_ceo) {
        return res.status(403).json({ error: 'Chỉ người được hỏi, PM dự án hoặc admin/CEO mới trả lời RFI này', code: 'NOT_RESPONDENT' });
      }
    }
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'rfi', resourceId: old.id,
      context: { project_id: old.project_id, code: old.code, from: old.status, to },
      before: old, after: { ...old, status: to }, note: `Chuyển RFI ${old.code} ${old.status} → ${to}${voidReason ? `: ${voidReason}` : ''}`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE rfis
            SET status = $1,
                submitted_at = CASE WHEN $1 = 'OPEN' AND submitted_at IS NULL THEN now() ELSE submitted_at END,
                answer = CASE WHEN $1 = 'ANSWERED' THEN $4 WHEN $1 = 'OPEN' THEN NULL ELSE answer END,
                answered_at = CASE WHEN $1 = 'ANSWERED' THEN now() WHEN $1 = 'OPEN' THEN NULL ELSE answered_at END,
                answered_by = CASE WHEN $1 = 'ANSWERED' THEN $5 WHEN $1 = 'OPEN' THEN NULL ELSE answered_by END,
                void_reason = CASE WHEN $1 = 'VOID' THEN $6 ELSE void_reason END
          WHERE id = $2 AND status = $3 RETURNING *`,
        [to, old.id, old.status, answer || null, req.user.id, voidReason || null],
      );
      if (!r.rows[0]) throw Object.assign(new Error('RFI đã thay đổi, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RFI' });
      return r.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── Sổ bản vẽ project-scoped ──────────────────────────────────────────────────
export const projectDrawingSheetsRouter = Router({ mergeParams: true });
projectDrawingSheetsRouter.use(requireAuth);
projectDrawingSheetsRouter.use(permissionMiddleware);

projectDrawingSheetsRouter.get('/', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!(await projectOr404(req, res, projectId))) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['tenant_id = ?', 'project_id = ?'];
    const params = [req.user.tenant_id, projectId];
    if (req.query.zone_id) { where.push('zone_id = ?'); params.push(intQuery(req.query.zone_id, { name: 'zone_id' })); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM drawing_sheets WHERE ${where.join(' AND ')}`).getAsync(...params);
    const rows = await db.prepare(
      `SELECT * FROM drawing_sheets WHERE ${where.join(' AND ')} ORDER BY code LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectDrawingSheetsRouter.post('/', async (req, res) => {
  const b = req.body || {};
  try {
    const projectId = Number(req.params.id);
    if (!String(b.code || '').trim()) return bad(res, 'code required', 'CODE_REQUIRED');
    const invalid = invalidReference(b, ['zone_id']);
    if (invalid) return bad(res, `${invalid} must be a positive integer`);
    const db = getDb();
    if (!(await projectOr404(req, res, projectId))) return;
    if (b.zone_id) {
      const zone = await db.prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(Number(b.zone_id), projectId);
      if (!zone) return res.status(404).json({ error: 'Zone not found' });
    }
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'drawing_sheet',
      context: { project_id: projectId, code: String(b.code).trim() },
      after: { project_id: projectId, code: String(b.code).trim() },
      note: `Tạo tờ bản vẽ ${String(b.code).trim()}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO drawing_sheets (tenant_id, project_id, code, title_vi, title_en, discipline, zone_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [req.user.tenant_id, projectId, String(b.code).trim(), b.title_vi || null, b.title_en || null,
          b.discipline || null, b.zone_id ? Number(b.zone_id) : null, req.user.id],
      );
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') {
      return res.status(409).json({ error: `Mã bản vẽ đã tồn tại trong dự án: ${b.code}`, code: 'DUPLICATE_DRAWING_CODE' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Tờ bản vẽ resource-scoped ─────────────────────────────────────────────────
export const drawingSheetResourceRouter = Router();
drawingSheetResourceRouter.use(requireAuth);
drawingSheetResourceRouter.use('/:id', requireResourceProject({ table: 'drawing_sheets' }));
drawingSheetResourceRouter.use(permissionMiddleware);

drawingSheetResourceRouter.get('/:id', async (req, res) => {
  try {
    const db = getDb();
    const row = await db.prepare('SELECT * FROM drawing_sheets WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!row) return res.status(404).json({ error: 'Drawing sheet not found' });
    const revisions = await db.prepare(
      'SELECT * FROM drawing_revisions WHERE sheet_id = ? ORDER BY revision_no DESC',
    ).allAsync(row.id);
    res.json({ ...row, revisions });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

drawingSheetResourceRouter.post('/:id/revisions', async (req, res) => {
  const b = req.body || {};
  try {
    const db = getDb();
    const invalid = invalidReference(b, ['upload_id']);
    if (invalid) return bad(res, `${invalid} must be a positive integer`);
    const sheetPre = await db.prepare('SELECT id, project_id FROM drawing_sheets WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!sheetPre) return res.status(404).json({ error: 'Drawing sheet not found' });
    let upload = null;
    if (b.upload_id) {
      upload = await db.prepare(
        'SELECT id, original_filename, file_hash, file_size FROM file_uploads WHERE id = ? AND tenant_id = ? AND project_id = ?',
      ).getAsync(Number(b.upload_id), req.user.tenant_id, sheetPre.project_id);
      if (!upload) return res.status(404).json({ error: 'Upload not found in this project' });
    }
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'drawing_revision',
      context: { project_id: sheetPre.project_id, sheet_id: sheetPre.id },
      after: { sheet_id: sheetPre.id, rev_label: b.rev_label || null },
      note: `Tạo revision bản vẽ cho tờ ${sheetPre.id}`,
    }, async (client) => {
      const locked = await client.query(
        'SELECT id, current_revision_no FROM drawing_sheets WHERE id = $1 FOR UPDATE', [sheetPre.id],
      );
      if (!locked.rows[0]) throw Object.assign(new Error('Drawing sheet not found'), { status: 404 });
      const revisionNo = Number(locked.rows[0].current_revision_no || 0) + 1;
      const ins = await client.query(
        `INSERT INTO drawing_revisions
           (tenant_id, sheet_id, revision_no, rev_label, upload_id, file_hash, file_name, file_size, change_note, submitted_by, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [req.user.tenant_id, sheetPre.id, revisionNo, b.rev_label ? String(b.rev_label).slice(0, 50) : null,
          upload ? Number(upload.id) : null, upload?.file_hash || null, upload?.original_filename || null,
          upload?.file_size != null ? Number(upload.file_size) : null, b.change_note || null,
          req.user.id, req.user.id],
      );
      await client.query(
        'UPDATE drawing_sheets SET current_revision_no = $1 WHERE id = $2', [revisionNo, sheetPre.id],
      );
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') {
      return res.status(409).json({ error: 'Revision vừa được tạo bởi yêu cầu khác — thử lại', code: 'DUPLICATE_REVISION' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Revision resource-scoped ──────────────────────────────────────────────────
export const drawingRevisionResourceRouter = Router();
drawingRevisionResourceRouter.use(requireAuth);
drawingRevisionResourceRouter.use('/:id', requireResourceProject({
  table: 'drawing_revisions',
  via: { table: 'drawing_sheets', from: 'sheet_id' },
}));
drawingRevisionResourceRouter.use(permissionMiddleware);

drawingRevisionResourceRouter.post('/:id/transition', async (req, res) => {
  try {
    const db = getDb();
    const to = String(req.body?.to_status || '');
    const old = await db.prepare(
      `SELECT r.*, s.project_id FROM drawing_revisions r JOIN drawing_sheets s ON s.id = r.sheet_id
       WHERE r.id = ? AND r.tenant_id = ?`,
    ).getAsync(Number(req.params.id), req.user.tenant_id);
    if (!old) return res.status(404).json({ error: 'Drawing revision not found' });
    const check = checkTransition('drawing_revision', old.status, to);
    if (!check.ok) return bad(res, check.error, 'INVALID_TRANSITION');
    let issuedOn = null;
    if (req.body?.issued_on != null && req.body.issued_on !== '') {
      if (!parseDateOnly(String(req.body.issued_on))) return bad(res, 'issued_on must be a valid YYYY-MM-DD date', 'INVALID_DATE');
      issuedOn = String(req.body.issued_on).slice(0, 10);
    }
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'drawing_revision', resourceId: old.id,
      context: { project_id: old.project_id, sheet_id: old.sheet_id, from: old.status, to },
      before: old, after: { ...old, status: to }, note: `Chuyển revision bản vẽ ${old.status} → ${to}`,
    }, async (client) => {
      const locked = await client.query(
        'SELECT id, status FROM drawing_revisions WHERE id = $1 FOR UPDATE', [old.id],
      );
      if (!locked.rows[0] || locked.rows[0].status !== old.status) {
        throw Object.assign(new Error('Revision đã thay đổi, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_REVISION' });
      }
      if (to === 'ISSUED') {
        await client.query(
          `UPDATE drawing_revisions SET status = 'SUPERSEDED'
           WHERE sheet_id = $1 AND status = 'ISSUED' AND id <> $2`,
          [old.sheet_id, old.id],
        );
      }
      const r = await client.query(
        `UPDATE drawing_revisions
            SET status = $1,
                issued_on = CASE WHEN $1 = 'ISSUED' THEN COALESCE($4::date, issued_on, ${BUSINESS_TODAY_SQL}) ELSE issued_on END,
                issued_by = CASE WHEN $1 = 'ISSUED' THEN $5 ELSE issued_by END
          WHERE id = $2 AND status = $3 RETURNING *`,
        [to, old.id, old.status, issuedOn, req.user.id],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Revision đã thay đổi, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_REVISION' });
      return r.rows[0];
    });
    res.json(row);
  } catch (e) {
    if (String(e.code) === '23505') {
      return res.status(409).json({ error: 'Tờ bản vẽ đã có một bản ISSUED khác', code: 'ISSUED_EXISTS' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});
