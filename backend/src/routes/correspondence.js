// Sổ văn bản đi/đến (P0-6).
//
// `/api/projects/:id/correspondences` — list + tạo (project-scoped).
// `/api/correspondences/:id`           — chi tiết.
// `/api/correspondences/:id/replies`   — thư trả lời (thread bằng parent_id).
// `/api/correspondences/:id/ack`       — xác nhận đã nhận (ghi acknowledged_*).
// `/api/correspondences/:id/void`      — huỷ kèm lý do (không sửa sau gửi).
// `/api/correspondences/:id/print.html`— bản in kèm hash đính kèm + mốc xuất.
//
// Số văn bản cấp bằng pg_advisory_xact_lock + MAX(seq)+1 trong cùng
// transaction với INSERT (mẫu routes/kpi.js); UNIQUE(project_id, seq) là lưới.
// Đính kèm chỉ nhận upload đã stage thuộc đúng dự án và snapshot hash —
// không đi qua pipeline ingest Excel (file thư/PDF không phải workbook).
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireResourceProject, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { checkTransition } from '../lib/transitions.js';
import { errorBody } from '../lib/error-body.js';
import { parseDateOnly, businessToday } from '../lib/dates.js';
import { CORRESPONDENCE_KINDS, CORRESPONDENCE_METHODS, correspondenceCode, buildCorrespondencePrintHtml } from '../lib/correspondence.js';
import { resolveLegalTemplate, legalLineText } from '../lib/legal-templates.js';

const bad = (res, message, code = 'INVALID_CORRESPONDENCE') => res.status(422).json({ error: message, code });

function validInstant(value) {
  if (value == null || value === '') return true;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  const s = String(value).trim();
  if (!s || s.length > 64) return false;
  const head = /^(\d{4}-\d{2}-\d{2})/.exec(s)?.[1];
  if (head && !parseDateOnly(head)) return false;
  return !Number.isNaN(new Date(s).getTime());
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

// Validate + snapshot danh sách upload đính kèm trước transaction.
async function resolveAttachments(req, res, projectId, raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) { bad(res, 'attachments must be an array'); return null; }
  const db = getDb();
  const out = [];
  for (const item of raw) {
    const uploadId = Number(item?.upload_id);
    if (!Number.isInteger(uploadId) || uploadId < 1) { bad(res, 'attachments[].upload_id must be a positive integer'); return null; }
    const upload = await db.prepare(
      'SELECT id, original_filename, file_hash, storage_key FROM file_uploads WHERE id = ? AND tenant_id = ? AND project_id = ?',
    ).getAsync(uploadId, req.user.tenant_id, projectId);
    if (!upload) { res.status(404).json({ error: 'Upload not found in this project' }); return null; }
    out.push(upload);
  }
  return out;
}

async function insertLetter(req, client, { projectId, parentId, b, attachments }) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [`correspondence:${projectId}`, 'seq']);
  const lastSeq = await client.query(
    'SELECT COALESCE(MAX(seq), 0) AS seq FROM correspondences WHERE tenant_id = $1 AND project_id = $2',
    [req.user.tenant_id, projectId],
  );
  const seq = Number(lastSeq.rows[0]?.seq || 0) + 1;
  const sentAt = b.sent_at ? new Date(b.sent_at).toISOString() : null;
  const ins = await client.query(
    `INSERT INTO correspondences
       (tenant_id, project_id, seq, code, kind, direction, subject, body,
        counterparty_org, counterparty_name, counterparty_email, method, status,
        parent_id, submittal_id, sent_at, proof_no, response_due_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
    [req.user.tenant_id, projectId, seq, correspondenceCode(seq),
      b.kind || (parentId ? 'REPLY' : 'LETTER'), b.direction || 'OUT', String(b.subject).trim(), b.body || null,
      b.counterparty_org || null, b.counterparty_name || null, b.counterparty_email || null,
      b.method || null, sentAt ? 'SENT' : 'DRAFT',
      parentId, b.submittal_id ? Number(b.submittal_id) : null, sentAt,
      b.proof_no || null, b.response_due_at ? new Date(b.response_due_at).toISOString() : null, req.user.id],
  );
  const letter = ins.rows[0];
  for (const up of attachments) {
    await client.query(
      `INSERT INTO correspondence_files (tenant_id, correspondence_id, upload_id, file_hash, original_filename, storage_key)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (correspondence_id, upload_id) DO NOTHING`,
      [req.user.tenant_id, letter.id, Number(up.id), up.file_hash || null, up.original_filename || null, up.storage_key || null],
    );
  }
  if (parentId) {
    await client.query(
      `UPDATE correspondences SET status = 'REPLIED'
        WHERE id = $1 AND status IN ('SENT','DELIVERED','ACKNOWLEDGED')`,
      [parentId],
    );
  }
  return letter;
}

function validateLetterBody(b, { requireSubject = true } = {}) {
  if (requireSubject && !String(b.subject || '').trim()) return 'subject required';
  if (b.kind != null && b.kind !== '' && !CORRESPONDENCE_KINDS.includes(b.kind)) return `kind must be one of: ${CORRESPONDENCE_KINDS.join(', ')}`;
  if (b.direction != null && b.direction !== '' && !['OUT', 'IN'].includes(b.direction)) return 'direction must be OUT or IN';
  if (b.method != null && b.method !== '' && !CORRESPONDENCE_METHODS.includes(b.method)) return `method must be one of: ${CORRESPONDENCE_METHODS.join(', ')}`;
  for (const f of ['sent_at', 'response_due_at']) {
    if (b[f] != null && b[f] !== '' && !validInstant(b[f])) return `${f} must be a valid date-time`;
  }
  if (b.submittal_id != null && b.submittal_id !== '') {
    const id = Number(b.submittal_id);
    if (!Number.isInteger(id) || id < 1) return 'submittal_id must be a positive integer';
  }
  return null;
}

// ── Project-scoped ────────────────────────────────────────────────────────────
export const projectCorrespondencesRouter = Router({ mergeParams: true });
projectCorrespondencesRouter.use(requireAuth);
projectCorrespondencesRouter.use(permissionMiddleware);

projectCorrespondencesRouter.get('/', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!(await projectOr404(req, res, projectId))) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['c.tenant_id = ?', 'c.project_id = ?'];
    const params = [req.user.tenant_id, projectId];
    if (req.query.status) { where.push('c.status = ?'); params.push(String(req.query.status)); }
    if (req.query.kind) { where.push('c.kind = ?'); params.push(String(req.query.kind)); }
    if (req.query.parent_id) {
      const parentId = Number(req.query.parent_id);
      if (!Number.isInteger(parentId) || parentId < 1) return res.status(400).json({ error: 'parent_id must be a positive integer', code: 'INVALID_PARAM' });
      where.push('c.parent_id = ?'); params.push(parentId);
    }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM correspondences c WHERE ${where.join(' AND ')}`).getAsync(...params);
    const rows = await db.prepare(
      `SELECT c.* FROM correspondences c WHERE ${where.join(' AND ')} ORDER BY c.seq DESC LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectCorrespondencesRouter.post('/', async (req, res) => {
  const b = req.body || {};
  try {
    const projectId = Number(req.params.id);
    const invalid = validateLetterBody(b);
    if (invalid) return bad(res, invalid);
    const db = getDb();
    if (!(await projectOr404(req, res, projectId))) return;
    if (b.submittal_id) {
      const sub = await db.prepare('SELECT id FROM submittals WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(Number(b.submittal_id), projectId, req.user.tenant_id);
      if (!sub) return res.status(404).json({ error: 'Submittal not found' });
    }
    const attachments = await resolveAttachments(req, res, projectId, b.attachments);
    if (attachments === null) return;
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'correspondence',
      context: { project_id: projectId },
      after: { project_id: projectId, subject: String(b.subject).trim(), kind: b.kind || 'LETTER' },
      note: `Tạo văn bản: ${String(b.subject).trim()}`,
    }, async (client) => insertLetter(req, client, { projectId, parentId: null, b, attachments }));
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Số văn bản vừa bị cấp cho thư khác — thử lại', code: 'DUPLICATE_SEQ' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Resource-scoped ───────────────────────────────────────────────────────────
export const correspondenceResourceRouter = Router();
correspondenceResourceRouter.use(requireAuth);
correspondenceResourceRouter.use('/:id', requireResourceProject({ table: 'correspondences' }));
correspondenceResourceRouter.use(permissionMiddleware);

async function loadLetter(req, id) {
  if (!/^\d+$/.test(String(id || '')) || Number(id) > 2147483647) return null;
  return getDb().prepare('SELECT * FROM correspondences WHERE id = ? AND tenant_id = ?')
    .getAsync(Number(id), req.user.tenant_id);
}

correspondenceResourceRouter.get('/:id', async (req, res) => {
  try {
    const row = await loadLetter(req, req.params.id);
    if (!row) return res.status(404).json({ error: 'Correspondence not found' });
    const files = await getDb().prepare('SELECT * FROM correspondence_files WHERE correspondence_id = ? ORDER BY id')
      .allAsync(row.id);
    const replies = await getDb().prepare('SELECT * FROM correspondences WHERE parent_id = ? ORDER BY seq')
      .allAsync(row.id);
    res.json({ ...row, files, replies });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

correspondenceResourceRouter.post('/:id/replies', async (req, res) => {
  const b = req.body || {};
  try {
    const parent = await loadLetter(req, req.params.id);
    if (!parent) return res.status(404).json({ error: 'Correspondence not found' });
    const body = { ...b, subject: b.subject || `Re: ${parent.subject}` };
    const invalid = validateLetterBody(body);
    if (invalid) return bad(res, invalid);
    // M2: reply cũng phải kiểm submittal liên kết thuộc đúng dự án như create.
    if (body.submittal_id) {
      const sub = await getDb().prepare('SELECT id FROM submittals WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(Number(body.submittal_id), parent.project_id, req.user.tenant_id);
      if (!sub) return res.status(404).json({ error: 'Submittal not found' });
    }
    const attachments = await resolveAttachments(req, res, parent.project_id, b.attachments);
    if (attachments === null) return;
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'correspondence',
      context: { project_id: parent.project_id, parent_id: parent.id },
      after: { project_id: parent.project_id, parent_id: parent.id, subject: body.subject },
      note: `Trả lời văn bản ${parent.code}`,
    }, async (client) => {
      // M1: khoá cha trong tx và chỉ trả lời được thư đã gửi — void/DRAFT
      // không nhận thư trả lời (kể cả đua void giữa lúc load và insert).
      const locked = (await client.query(
        'SELECT status FROM correspondences WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [parent.id, req.user.tenant_id],
      )).rows[0];
      if (!locked || !['SENT', 'DELIVERED', 'ACKNOWLEDGED', 'REPLIED'].includes(locked.status)) {
        throw Object.assign(new Error('Chỉ trả lời được văn bản đã gửi'), { status: 422, code: 'PARENT_NOT_REPLIEDABLE' });
      }
      return insertLetter(req, client, { projectId: parent.project_id, parentId: parent.id, b: body, attachments });
    });
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Số văn bản vừa bị cấp cho thư khác — thử lại', code: 'DUPLICATE_SEQ' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

correspondenceResourceRouter.post('/:id/send', async (req, res) => {
  try {
    const old = await loadLetter(req, req.params.id);
    if (!old) return res.status(404).json({ error: 'Correspondence not found' });
    const check = checkTransition('correspondence', old.status, 'SENT');
    if (!check.ok) return bad(res, check.error, 'INVALID_TRANSITION');
    if (req.body?.sent_at != null && req.body.sent_at !== '' && !validInstant(req.body.sent_at)) {
      return res.status(400).json({ error: 'sent_at is invalid', code: 'INVALID_DATE' });
    }
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'correspondence', resourceId: old.id,
      context: { project_id: old.project_id, code: old.code, from: old.status, to: 'SENT' },
      before: old, after: { ...old, status: 'SENT' }, note: `Gửi văn bản ${old.code}`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE correspondences SET status = 'SENT', sent_at = COALESCE($4::timestamptz, now())
          WHERE id = $1 AND tenant_id = $2 AND status = $3 RETURNING *`,
        [old.id, req.user.tenant_id, old.status, req.body?.sent_at ? new Date(req.body.sent_at).toISOString() : null],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Văn bản đã thay đổi, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_CORRESPONDENCE' });
      return r.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

correspondenceResourceRouter.post('/:id/ack', async (req, res) => {
  try {
    const old = await loadLetter(req, req.params.id);
    if (!old) return res.status(404).json({ error: 'Correspondence not found' });
    const check = checkTransition('correspondence', old.status, 'ACKNOWLEDGED');
    if (!check.ok) return bad(res, check.error, 'INVALID_TRANSITION');
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'correspondence', resourceId: old.id,
      context: { project_id: old.project_id, code: old.code, from: old.status, to: 'ACKNOWLEDGED' },
      before: old, after: { ...old, status: 'ACKNOWLEDGED' }, note: `Xác nhận đã nhận ${old.code}`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE correspondences
            SET status = 'ACKNOWLEDGED', acknowledged_at = now(), acknowledged_by = $4
          WHERE id = $1 AND tenant_id = $2 AND status = $3 RETURNING *`,
        [old.id, req.user.tenant_id, old.status, req.user.id],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Văn bản đã thay đổi, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_CORRESPONDENCE' });
      return r.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

correspondenceResourceRouter.post('/:id/void', async (req, res) => {
  try {
    const old = await loadLetter(req, req.params.id);
    if (!old) return res.status(404).json({ error: 'Correspondence not found' });
    const check = checkTransition('correspondence', old.status, 'VOID');
    if (!check.ok) return bad(res, check.error, 'INVALID_TRANSITION');
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return bad(res, 'reason required to void a correspondence', 'REASON_REQUIRED');
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'correspondence', resourceId: old.id,
      context: { project_id: old.project_id, code: old.code, from: old.status, to: 'VOID' },
      before: old, after: { ...old, status: 'VOID', void_reason: reason }, note: `Huỷ văn bản ${old.code}: ${reason}`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE correspondences SET status = 'VOID', void_reason = $4
          WHERE id = $1 AND tenant_id = $2 AND status = $3 RETURNING *`,
        [old.id, req.user.tenant_id, old.status, reason],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Văn bản đã thay đổi, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_CORRESPONDENCE' });
      return r.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

correspondenceResourceRouter.get('/:id/print.html', async (req, res) => {
  try {
    const row = await loadLetter(req, req.params.id);
    if (!row) return res.status(404).json({ error: 'Correspondence not found' });
    const db = getDb();
    const files = await db.prepare('SELECT * FROM correspondence_files WHERE correspondence_id = ? ORDER BY id').allAsync(row.id);
    let parentCode = null;
    if (row.parent_id) {
      const parent = await db.prepare('SELECT code FROM correspondences WHERE id = ? AND tenant_id = ?')
        .getAsync(row.parent_id, req.user.tenant_id);
      parentCode = parent?.code || null;
    }
    const exportedAt = `${businessToday()} (Asia/Ho_Chi_Minh)`;
    // "Luật đang áp dụng" trên bản in (P0-1): regime của dự án + mẫu ACTIVE
    // đã qua cổng luật sư nếu có; chưa có mẫu thì chỉ nêu regime, không bịa mẫu.
    const proj = await db.prepare('SELECT legal_regime FROM projects WHERE id = ?').getAsync(row.project_id);
    const regime = proj?.legal_regime === 'pre_2026_07' ? 'pre_2026_07' : 'post_2026_07';
    const legalTemplate = await resolveLegalTemplate(db, { tenantId: req.user.tenant_id, code: 'correspondence_letter', regime, asOf: businessToday() });
    const html = buildCorrespondencePrintHtml({
      letter: { ...row, parent_code: parentCode }, files, exportedAt,
      legalLine: legalLineText(legalTemplate, regime),
    });
    await withAudit(req, {
      action: 'EXPORT', resourceType: 'correspondence', resourceId: row.id,
      context: { project_id: row.project_id, format: 'print_html' },
      after: { format: 'print_html', code: row.code }, note: `Xuất bản in văn bản ${row.code}`,
    }, null);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(html);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});
