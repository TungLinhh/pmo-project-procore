// Submittal v2 routes.
//
// `/api/projects/:id/submittals` — danh sách + tạo mới (project-scoped).
// `/api/submittals/:id/...`      — chi tiết, chuyển trạng thái, bản sửa, review,
//                                   transmittal.
//
// Mọi thay đổi đi qua `withAudit` trong cùng transaction; chuyển trạng thái đi
// qua `checkTransition('submittal', …)`. Bản sửa là append-only: từ chối sửa
// nội dung một revision đã có review, phải tạo revision mới.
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
import { parseDateOnly } from '../lib/dates.js';
import { SUBMITTAL_TYPES, REVIEW_RESULTS, REVISABLE_FROM, REVIEWABLE_FROM, holderStint } from '../lib/submittals.js';

// P0-4: ghi ball-in-court trong cùng transaction với thay đổi trạng thái —
// holder luôn khớp stint hiện tại, không bao giờ là bản sao suy ra sau này.
async function setHolder(client, submittalId, stint) {
  await client.query(
    `UPDATE submittals
        SET current_holder_id = $1, current_holder_role = $2, holder_since = $3, due_at = $4, escalated_at = $5
      WHERE id = $6`,
    [stint.current_holder_id, stint.current_holder_role, stint.holder_since, stint.due_at, stint.escalated_at, submittalId],
  );
}
import {
  startApproval, recordDecision, approvalSummary, cancelApproval, openApproval,
  submittalStatusFor, clientQ, dbQ, DECISIONS,
} from '../lib/approvals.js';
import { MAX_CHAIN_LEVELS } from '../lib/approval.js';
import { canAccess } from '../lib/permissions.js';

// files[] của revision/transmittal: phần tử có upload_id phải trỏ tới file đã
// stage thuộc đúng dự án và được snapshot hash/tên (mẫu correspondence);
// phần tử chỉ có name là nhãn hiển thị; storage_key tự khai bị từ chối.
async function resolveFiles(client, tenantId, projectId, files) {
  if (files == null) return [];
  if (!Array.isArray(files)) throw Object.assign(new Error('files must be an array'), { status: 422 });
  const out = [];
  for (const item of files) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw Object.assign(new Error('files[] entries must be objects'), { status: 422 });
    }
    if (item.upload_id != null) {
      if (!/^\d+$/.test(String(item.upload_id)) || Number(item.upload_id) > 2147483647) {
        throw Object.assign(new Error('files[] upload_id must be a positive integer'), { status: 422 });
      }
      const up = (await client.query(
        'SELECT id, original_filename, file_hash, storage_key FROM file_uploads WHERE id = $1 AND tenant_id = $2 AND project_id = $3',
        [Number(item.upload_id), tenantId, projectId],
      )).rows[0];
      if (!up) throw Object.assign(new Error('Upload not found in this project'), { status: 404 });
      out.push({ upload_id: up.id, name: up.original_filename, file_hash: up.file_hash, storage_key: up.storage_key });
    } else if (item.storage_key != null) {
      throw Object.assign(new Error('files[] storage_key tự khai không được chấp nhận; hãy gắn upload_id'), { status: 422 });
    } else if (item.name != null) {
      out.push({ name: String(item.name).slice(0, 200) });
    } else {
      throw Object.assign(new Error('files[] entry needs name or upload_id'), { status: 422 });
    }
  }
  return out;
}

const bad = (res, message, code = 'INVALID_SUBMITTAL') => res.status(422).json({ error: message, code });
// Ngày giờ ở biên transmittal: `new Date('2026-02-31')` tự nhảy sang 03/03, còn
// chuỗi rác/quá dài để Postgres ném 500. Kiểm phần ngày trước rồi mới tin
// constructor; `null`/rỗng = không truyền (route tự lấy now()).
function validInstant(value) {
  if (value == null || value === '') return true;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  const s = String(value).trim();
  if (!s || s.length > 64) return false;
  const head = /^(\d{4}-\d{2}-\d{2})/.exec(s)?.[1];
  if (head && !parseDateOnly(head)) return false;
  return !Number.isNaN(new Date(s).getTime());
}
const invalidReference = (body) => ['zone_id', 'work_item_id'].find((field) => {
  const value = body[field];
  if (value == null || value === '') return false;
  const id = Number(value);
  return !['number', 'string'].includes(typeof value) || !Number.isInteger(id) || id < 1 || id > 2147483647;
});

// ── Project-scoped ────────────────────────────────────────────────────────────
export const projectSubmittalsRouter = Router({ mergeParams: true });
projectSubmittalsRouter.use(requireAuth);
projectSubmittalsRouter.use(permissionMiddleware);

projectSubmittalsRouter.get('/', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!(await checkProjectAccess(req.user, projectId))) return res.status(404).json({ error: 'Project not found' });
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['s.tenant_id = ?', 's.project_id = ?'];
    const params = [req.user.tenant_id, projectId];
    if (req.query.status) { where.push('s.status = ?'); params.push(String(req.query.status)); }
    // Nhiều trạng thái cho Approval Center: hồ sơ đang chờ có thể là SUBMITTED
    // (chưa ai duyệt) hoặc REVIEWING (đã qua cấp 1 nhưng chưa xong).
    if (req.query.status_in) {
      const statuses = String(req.query.status_in).split(',').map((value) => value.trim()).filter(Boolean);
      if (statuses.length) {
        where.push(`s.status IN (${statuses.map(() => '?').join(', ')})`);
        params.push(...statuses);
      }
    }
    if (req.query.type) { where.push('s.type = ?'); params.push(String(req.query.type)); }
    if (req.query.zone_id) { where.push('s.zone_id = ?'); params.push(intQuery(req.query.zone_id, { name: 'zone_id' })); }
    if (req.query.search) {
      // Escape `%`/`_` để người dùng tìm đúng ký tự, không mở rộng mẫu ILIKE.
      const term = `%${String(req.query.search).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push('(s.code ILIKE ? OR s.title_vi ILIKE ?)');
      params.push(term, term);
    }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM submittals s WHERE ${where.join(' AND ')}`).getAsync(...params);
    const rows = await db.prepare(
      // Người trình = submitted_by của bản sửa MỚI NHẤT. LATERAL + LIMIT 1 giữ
      // quan hệ 1-1 (không nhân dòng, không N+1); users join theo khoá chính.
      `SELECT s.*,
              (SELECT count(*)::int FROM submittal_revisions r WHERE r.submittal_id = s.id) AS revision_count,
              (SELECT count(*)::int FROM submittal_reviews v
                 JOIN submittal_revisions r ON r.id = v.revision_id
                WHERE r.submittal_id = s.id) AS review_count,
              latest.submitted_by, latest.submitted_at AS latest_submitted_at,
              u.name AS submitted_by_name
         FROM submittals s
         LEFT JOIN LATERAL (
           SELECT r.submitted_by, r.submitted_at
             FROM submittal_revisions r
            WHERE r.submittal_id = s.id
            ORDER BY r.revision_no DESC
            LIMIT 1
         ) latest ON true
         LEFT JOIN users u ON u.id = latest.submitted_by
        WHERE ${where.join(' AND ')}
        ORDER BY s.id DESC
        LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectSubmittalsRouter.post('/', async (req, res) => {
  const b = req.body || {};
  try {
    const db = getDb();
    const projectId = Number(req.params.id);
    if (!b.code || !String(b.code).trim()) return bad(res, 'code required', 'CODE_REQUIRED');
    if (!SUBMITTAL_TYPES.includes(b.type)) return bad(res, `type must be one of: ${SUBMITTAL_TYPES.join(', ')}`);
    const invalid = invalidReference(b);
    if (invalid) return bad(res, `${invalid} must be a positive integer`);
    if (!(await checkProjectAccess(req.user, projectId))) return res.status(404).json({ error: 'Project not found' });
    const project = await db.prepare('SELECT id, tenant_id FROM projects WHERE id = ?').getAsync(projectId);
    if (!project || project.tenant_id !== req.user.tenant_id) return res.status(404).json({ error: 'Project not found' });
    if (b.zone_id) {
      const zone = await db.prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(Number(b.zone_id), projectId);
      if (!zone) return res.status(404).json({ error: 'Zone not found' });
    }
    if (b.work_item_id) {
      const wi = await db.prepare('SELECT id FROM work_items WHERE id = ? AND project_id = ?').getAsync(Number(b.work_item_id), projectId);
      if (!wi) return res.status(404).json({ error: 'Work item not found' });
    }
    const requiredLevels = b.required_levels == null || b.required_levels === '' ? 1 : Number(b.required_levels);
    if (!Number.isInteger(requiredLevels) || requiredLevels < 1) {
      return bad(res, 'required_levels must be a positive integer');
    }
    // Không nhận rồi âm thầm cắt còn 5 cấp: engine chỉ giữ tối đa
    // MAX_CHAIN_LEVELS cấp, nên số lớn hơn là hợp đồng sai ngay từ đầu.
    if (requiredLevels > MAX_CHAIN_LEVELS) {
      return bad(res, `required_levels tối đa là ${MAX_CHAIN_LEVELS}`, 'REQUIRED_LEVELS_EXCEEDED');
    }
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'submittal',
      context: { project_id: projectId, code: b.code },
      after: { project_id: projectId, code: b.code, type: b.type, status: 'DRAFT' },
      note: `Tạo submittal ${b.code}`,
    }, async (client) => {
      const stint = holderStint({ status: 'DRAFT', createdBy: req.user.id });
      const ins = await client.query(
        `INSERT INTO submittals
           (tenant_id, project_id, zone_id, work_item_id, type, code, title_vi, title_en, required_levels, created_by,
            current_holder_id, current_holder_role, holder_since, due_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [req.user.tenant_id, projectId, b.zone_id ? Number(b.zone_id) : null, b.work_item_id ? Number(b.work_item_id) : null, b.type,
          String(b.code).trim(), b.title_vi || null, b.title_en || null, requiredLevels, req.user.id,
          stint.current_holder_id, stint.current_holder_role, stint.holder_since, stint.due_at],
      );
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') {
      return res.status(409).json({ error: `Mã submittal đã tồn tại trong dự án: ${b.code}`, code: 'DUPLICATE_SUBMITTAL_CODE' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Resource-scoped ───────────────────────────────────────────────────────────
const router = Router();
router.use(requireAuth);
// id rác ('abc', vượt int4) phải là 404, không lọt xuống Postgres thành 500.
router.use('/:id', (req, res, next) => {
  if (!/^\d+$/.test(String(req.params.id || '')) || Number(req.params.id) > 2147483647) {
    return res.status(404).json({ error: 'Submittal not found' });
  }
  return next();
});
router.use('/:id', requireResourceProject({ table: 'submittals' }));
router.use(permissionMiddleware);

router.get('/:id', async (req, res) => {
  try {
    const db = getDb();
    const row = await db.prepare('SELECT * FROM submittals WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!row) return res.status(404).json({ error: 'Submittal not found' });
    const revisions = await db.prepare(
      'SELECT * FROM submittal_revisions WHERE submittal_id = ? ORDER BY revision_no DESC',
    ).allAsync(row.id);
    const reviews = await db.prepare(
      `SELECT v.* FROM submittal_reviews v
         JOIN submittal_revisions r ON r.id = v.revision_id
        WHERE r.submittal_id = ? ORDER BY v.level, v.id`,
    ).allAsync(row.id);
    const transmittals = await db.prepare(
      'SELECT * FROM submittal_transmittals WHERE submittal_id = ? ORDER BY id DESC',
    ).allAsync(row.id);
    // Lịch sử duyệt dùng chung (Pha 8) — engine giữ cấp đang chờ + các bước.
    const approval = await approvalSummary(dbQ(db), req.user.tenant_id, 'submittal', row.id);
    res.json({ ...row, revisions, reviews, transmittals, approval });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.patch('/:id', async (req, res) => {
  try {
    const db = getDb();
    const b = req.body || {};
    const invalid = invalidReference(b);
    if (invalid) return bad(res, `${invalid} must be a positive integer`);
    const allowed = ['title_vi', 'title_en', 'zone_id', 'work_item_id'];
    const sets = [];
    const params = [];
    const applied = {};
    for (const col of allowed) {
      if (b[col] === undefined) continue;
      sets.push(`${col} = $${params.length + 1}`);
      const value = ['zone_id', 'work_item_id'].includes(col)
        ? (b[col] == null || b[col] === '' ? null : Number(b[col]))
        : b[col] === '' ? null : b[col];
      params.push(value);
      applied[col] = value;
    }
    if (!sets.length) return bad(res, 'no editable field');
    const old = await db.prepare('SELECT * FROM submittals WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!old) return res.status(404).json({ error: 'Submittal not found' });
    if (b.zone_id) {
      const zone = await db.prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(Number(b.zone_id), old.project_id);
      if (!zone) return res.status(404).json({ error: 'Zone not found' });
    }
    if (b.work_item_id) {
      const workItem = await db.prepare('SELECT id FROM work_items WHERE id = ? AND project_id = ?')
        .getAsync(Number(b.work_item_id), old.project_id);
      if (!workItem) return res.status(404).json({ error: 'Work item not found' });
    }
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'submittal', resourceId: old.id,
      context: { project_id: old.project_id, code: old.code },
      before: old, after: { ...old, ...applied }, note: 'Cập nhật submittal',
    }, async (client) => {
      params.push(old.id);
      const r = await client.query(`UPDATE submittals SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`, params);
      return r.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.post('/:id/transition', async (req, res) => {
  try {
    const db = getDb();
    const to = String(req.body?.to_status || '');
    const old = await db.prepare('SELECT * FROM submittals WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!old) return res.status(404).json({ error: 'Submittal not found' });
    // Một đường quyết định duyệt duy nhất: transition chỉ đổi trạng thái quy
    // trình (IFC/AS_BUILT/VOID…). Duyệt/từ chối phải qua engine bốn mắt để
    // approval_instances/approval_steps và trạng thái submittal không lệch nhau.
    if (DECISIONS.includes(to)) {
      return bad(res, 'Duyệt hoặc từ chối phải qua POST /api/submittals/:id/reviews', 'APPROVAL_REQUIRED');
    }
    // VOID hồ sơ đã phát hành (APPROVED/IFC/AS_BUILT) là hành vi nghiệp vụ
    // không hoàn tác: bắt buộc lý do + quyền approve (audit M4).
    const voidReason = String(req.body?.reason || '').trim();
    if (to === 'VOID' && ['APPROVED', 'APPROVED_WITH_COMMENTS', 'IFC', 'AS_BUILT'].includes(old.status)) {
      if (!voidReason) return bad(res, 'reason required to void an issued submittal', 'REASON_REQUIRED');
      if (!(await canAccess(req.user.is_ceo ? 'CEO' : req.user.role, 'shop', 'approve', old.project_id, req.user.id))) {
        return res.status(403).json({ error: 'Chỉ người có quyền duyệt mới huỷ được hồ sơ đã phát hành', code: 'APPROVAL_REQUIRED' });
      }
    }
    const check = checkTransition('submittal', old.status, to);
    if (!check.ok) return bad(res, check.error, 'INVALID_TRANSITION');
    if (to === 'SUBMITTED' && Number(old.current_revision_no) < 1) {
      return bad(res, 'Tạo bản sửa trước khi trình duyệt', 'REVISION_REQUIRED');
    }
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'submittal', resourceId: old.id,
      context: { project_id: old.project_id, code: old.code, from: old.status, to },
      before: old, after: { ...old, status: to }, note: `Chuyển submittal ${old.status} → ${to}${voidReason ? `: ${voidReason}` : ''}`,
    }, async (client) => {
      const r = await client.query(
        // Không nội suy tên cột: schema-audit đọc SQL và sẽ coi `${stamp}` là cột
        // không tồn tại. CASE tường minh giữ đúng hành vi, không cần whitelist.
        `UPDATE submittals
            SET status = $1,
                submitted_at = CASE WHEN $1 = 'SUBMITTED' THEN now() ELSE submitted_at END,
                ifc_at = CASE WHEN $1 = 'IFC' THEN now() ELSE ifc_at END,
                as_built_at = CASE WHEN $1 = 'AS_BUILT' THEN now() ELSE as_built_at END
          WHERE id = $2 AND status = $3 AND current_revision_no = $4 RETURNING *`,
        [to, old.id, old.status, old.current_revision_no],
      );
      if (!r.rows[0]) throw Object.assign(new Error('Submittal đã thay đổi, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_SUBMITTAL' });
      const q = clientQ(client);
      let stintInstance = null;
      if (to === 'SUBMITTED') {
        // Trình duyệt = mở instance dùng cấu hình hiện hành. Không có chain
        // cấu hình ⇒ `required_levels` của submittal quyết định.
        const started = await startApproval(q, {
          tenantId: req.user.tenant_id, projectId: old.project_id,
          resourceType: 'submittal', resourceId: old.id,
          createdBy: old.created_by, startedBy: req.user.id,
          fallbackCount: old.required_levels,
        });
        stintInstance = started.instance;
      } else if (to === 'VOID') {
        const open = await openApproval(q, req.user.tenant_id, 'submittal', old.id);
        if (open) await cancelApproval(q, open, { userId: req.user.id, reason: 'Submittal bị huỷ' });
      }
      await setHolder(client, old.id, holderStint({ status: to, instance: stintInstance, createdBy: old.created_by }));
      return r.rows[0];
    });
    // Kèm lịch sử duyệt để UI không phải gọi thêm.
    row.approval = await approvalSummary(dbQ(db), req.user.tenant_id, 'submittal', row.id);
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.get('/:id/revisions', async (req, res) => {
  try {
    const db = getDb();
    const sub = await db.prepare('SELECT id FROM submittals WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!sub) return res.status(404).json({ error: 'Submittal not found' });
    const rows = await db.prepare('SELECT * FROM submittal_revisions WHERE submittal_id = ? ORDER BY revision_no DESC')
      .allAsync(sub.id);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.post('/:id/revisions', async (req, res) => {
  try {
    const b = req.body || {};
    const files = b.files == null ? [] : b.files;
    if (!Array.isArray(files)) return bad(res, 'files must be an array');
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'submittal_revision', resourceId: Number(req.params.id),
      context: { submittal_id: Number(req.params.id) }, defer: true,
      note: 'Tạo bản sửa submittal',
    }, async (client) => {
      const s = (await client.query(
        'SELECT * FROM submittals WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [Number(req.params.id), req.user.tenant_id],
      )).rows[0];
      if (!s) throw Object.assign(new Error('Submittal not found'), { status: 404 });
      if (!REVISABLE_FROM.has(s.status)) {
        throw Object.assign(new Error(`Không tạo bản sửa khi submittal ở trạng thái ${s.status}`), { status: 422 });
      }
      const resolvedFiles = await resolveFiles(client, req.user.tenant_id, s.project_id, files);
      const next = Number(s.current_revision_no) + 1;
      const rev = (await client.query(
        `INSERT INTO submittal_revisions (submittal_id, revision_no, files, note, submitted_at, submitted_by)
         VALUES ($1,$2,$3::jsonb,$4,now(),$5) RETURNING *`,
        [s.id, next, JSON.stringify(resolvedFiles), b.note || null, req.user.id],
      )).rows[0];
      await client.query(
        `UPDATE submittals
            SET current_revision_no = $2, status = 'SUBMITTED', submitted_at = now(),
                approved_at = NULL, ifc_at = NULL, as_built_at = NULL
          WHERE id = $1`,
        [s.id, next],
      );
      // Bản sửa mới = vòng duyệt mới. Đóng instance cũ rồi mở instance mới với
      // cấu hình hiện hành; lịch sử các vòng trước vẫn còn nguyên.
      const q = clientQ(client);
      const open = await openApproval(q, req.user.tenant_id, 'submittal', s.id);
      if (open) await cancelApproval(q, open, { userId: req.user.id, reason: `Có bản sửa ${next}` });
      const started = await startApproval(q, {
        tenantId: req.user.tenant_id, projectId: s.project_id,
        resourceType: 'submittal', resourceId: s.id,
        createdBy: s.created_by, startedBy: req.user.id,
        fallbackCount: s.required_levels,
      });
      await setHolder(client, s.id, holderStint({ status: 'SUBMITTED', instance: started.instance, createdBy: s.created_by }));
      return rev;
    });
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Số bản sửa đã tồn tại', code: 'DUPLICATE_REVISION' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.post('/:id/reviews', async (req, res) => {
  try {
    const b = req.body || {};
    const level = Number(b.level);
    if (!Number.isInteger(level) || level < 1) return bad(res, 'level must be an integer >= 1');
    if (!REVIEW_RESULTS.includes(b.result)) return bad(res, `result must be one of: ${REVIEW_RESULTS.join(', ')}`);
    // Dùng để phát `approval.decided` sau khi transaction commit. Đọc trong
    // callback (đã có `s` khoá FOR UPDATE), không mở thêm truy vấn ngoài tx.
    let decisionEvent = null;
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'submittal_review', resourceId: Number(req.params.id),
      context: { submittal_id: Number(req.params.id), level, result: b.result }, defer: true,
      note: `Review cấp ${level}: ${b.result}`,
    }, async (client) => {
      const s = (await client.query(
        'SELECT * FROM submittals WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [Number(req.params.id), req.user.tenant_id],
      )).rows[0];
      if (!s) throw Object.assign(new Error('Submittal not found'), { status: 404 });
      if (!REVIEWABLE_FROM.has(s.status)) {
        throw Object.assign(new Error(`Không review khi submittal ở trạng thái ${s.status}`), { status: 422 });
      }
      const rev = (await client.query(
        'SELECT * FROM submittal_revisions WHERE submittal_id = $1 AND revision_no = $2',
        [s.id, s.current_revision_no],
      )).rows[0];
      if (!rev) throw Object.assign(new Error('Chưa có bản sửa để review'), { status: 422 });
      const existing = (await client.query(
        'SELECT id FROM submittal_reviews WHERE revision_id = $1 AND level = $2', [rev.id, level],
      )).rows[0];
      if (existing) throw Object.assign(new Error(`Cấp ${level} đã được review`), { status: 409, code: 'DUPLICATE_REVIEW_LEVEL' });
      const q = clientQ(client);
      // Engine giữ cấp đang chờ và quyết định trạng thái; `submittal_reviews`
      // vẫn là bản ghi chi tiết của từng lần review (UI và báo cáo đọc bảng này).
      const { instance } = await startApproval(q, {
        tenantId: req.user.tenant_id, projectId: s.project_id,
        resourceType: 'submittal', resourceId: s.id,
        createdBy: s.created_by, startedBy: req.user.id,
        fallbackCount: s.required_levels,
      });
      const decision = await recordDecision(q, instance, {
        level, decision: b.result, userId: req.user.id, user: req.user, comment: b.comment || null,
      });
      const ins = await client.query(
        `INSERT INTO submittal_reviews (revision_id, level, reviewer_id, result, comment)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [rev.id, level, req.user.id, b.result, b.comment || null],
      );
      const status = submittalStatusFor(decision.instance);
      await client.query(
        `UPDATE submittals
            SET status = $2,
                approved_at = CASE WHEN $2 IN ('APPROVED','APPROVED_WITH_COMMENTS') THEN now() ELSE NULL END
          WHERE id = $1`,
        [s.id, status],
      );
      await setHolder(client, s.id, holderStint({
        status: decision.instance.status === 'PENDING'
          ? (Number(decision.instance.current_level) > 1 ? 'REVIEWING' : 'SUBMITTED')
          : status,
        instance: decision.instance, createdBy: s.created_by,
      }));
      decisionEvent = { id: s.id, label: s.code, projectId: s.project_id };
      return {
        ...ins.rows[0], submittal_status: status,
        approval: {
          id: decision.instance.id,
          status: decision.instance.status,
          current_level: decision.instance.current_level,
          total_levels: decision.instance.total_levels,
        },
      };
    });
    // Hợp đồng realtime: quyết định duyệt phát tới admin/CEO của tenant. Route
    // legacy `material-submittals` từng làm việc này; v2 phải giữ tương đương.
    if (decisionEvent) {
      const { emitDecision } = await import('../lib/events.js');
      await emitDecision(getDb(), req.user.tenant_id, {
        kind: 'submittal', id: decisionEvent.id, label: decisionEvent.label,
        decision: row?.submittal_status || b.result, projectId: decisionEvent.projectId,
      });
    }
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: `Cấp ${req.body?.level} đã được review`, code: 'DUPLICATE_REVIEW_LEVEL' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/:id/transmittals', async (req, res) => {
  try {
    const db = getDb();
    const sub = await db.prepare('SELECT id FROM submittals WHERE id = ? AND tenant_id = ?')
      .getAsync(Number(req.params.id), req.user.tenant_id);
    if (!sub) return res.status(404).json({ error: 'Submittal not found' });
    res.json(await db.prepare('SELECT * FROM submittal_transmittals WHERE submittal_id = ? ORDER BY id DESC').allAsync(sub.id));
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.post('/:id/transmittals', async (req, res) => {
  try {
    const b = req.body || {};
    if (!['OUT', 'IN'].includes(b.direction)) return bad(res, 'direction must be OUT or IN');
    if (!b.counterparty || !String(b.counterparty).trim()) return bad(res, 'counterparty required');
    if (!validInstant(b.sent_at) || !validInstant(b.received_at)) {
      return res.status(400).json({ error: 'sent_at/received_at is invalid', code: 'INVALID_DATE' });
    }
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'submittal_transmittal', resourceId: Number(req.params.id),
      context: { submittal_id: Number(req.params.id), direction: b.direction }, defer: true,
      note: `Transmittal ${b.direction} → ${b.counterparty}`,
    }, async (client) => {
      const s = (await client.query(
        'SELECT * FROM submittals WHERE id = $1 AND tenant_id = $2',
        [Number(req.params.id), req.user.tenant_id],
      )).rows[0];
      if (!s) throw Object.assign(new Error('Submittal not found'), { status: 404 });
      if (s.status === 'VOID') {
        throw Object.assign(new Error('Không ghi transmittal cho hồ sơ đã huỷ'), { status: 409 });
      }
      const sentAt = b.sent_at ? new Date(b.sent_at) : (b.direction === 'OUT' ? new Date() : null);
      const receivedAt = b.received_at ? new Date(b.received_at) : (b.direction === 'IN' ? new Date() : null);
      if (sentAt && receivedAt && receivedAt < sentAt) {
        throw Object.assign(new Error('received_at phải sau sent_at'), { status: 422 });
      }
      const resolvedFiles = await resolveFiles(client, req.user.tenant_id, s.project_id, b.files);
      const rev = (await client.query(
        'SELECT id FROM submittal_revisions WHERE submittal_id = $1 AND revision_no = $2',
        [s.id, s.current_revision_no],
      )).rows[0];
      const ins = await client.query(
        `INSERT INTO submittal_transmittals
           (submittal_id, revision_id, direction, counterparty, sent_at, received_at, files, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING *`,
        [s.id, rev?.id || null, b.direction, String(b.counterparty).trim(),
          sentAt, receivedAt,
          JSON.stringify(resolvedFiles), b.note || null, req.user.id],
      );
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

export default router;
