// QA/QC inspections (trụ cột mở rộng — NFR, SRS Mục 5 sau L4).
// Nghiệm thu: POST tạo OPEN → PATCH chuyển PASSED/FAILED (422 nếu sai).
// RBAC qua module issue (PM own / SITE assigned ghi; PMO đọc) — xem map
// permission-middleware. Mount: /api (xem index.js).
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireProjectAccess, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { checkQaTransition } from '../lib/pillars.js';
import { autoNcrCode, autoNcrTitle } from '../lib/quality.js';
import { errorBody } from '../lib/error-body.js';
import { parseDateOnly } from '../lib/dates.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use('/projects/:id', requireProjectAccess());
router.use(permissionMiddleware);

// Biên vào: id khoá chính và zone_id là số nguyên dương; inspected_at là
// cột `date` nên chuỗi sai (hoặc ngày không tồn tại như 2026-02-30) trước đây
// xuống thẳng Postgres và thành 500 thay vì lỗi người dùng.
const asPositiveId = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const isDateValue = (value) => {
  if (typeof value !== 'string' || !value.trim()) return false;
  const raw = value.trim();
  const day = raw.slice(0, 10);
  if (!parseDateOnly(day)) return false;
  return raw.length === 10 || (!Number.isNaN(new Date(raw).getTime()) && /[T ]/.test(raw[10]));
};

router.get('/projects/:id/qa-inspections', async (req, res) => {
  const db = getDb();
  const { limit, offset } = readPage(req.query);
  const projectId = Number(req.params.id);
  const rows = await db.prepare(
    `SELECT q.*, z.code AS zone_code FROM qa_inspections q
     LEFT JOIN zones z ON z.id = q.zone_id
     WHERE q.project_id = ? ORDER BY q.id DESC LIMIT ? OFFSET ?`
  ).allAsync(projectId, limit, offset);
  const [{ total }] = await db.prepare(
    'SELECT count(*)::int AS total FROM qa_inspections WHERE project_id = ?'
  ).allAsync(projectId);
  withTotal(res, total);
  res.json(rows);
});

router.post('/projects/:id/qa-inspections', async (req, res) => {
  const db = getDb();
  const pid = Number(req.params.id);
  const { code, title_vi, zone_id, inspected_at, inspector, note } = req.body || {};
  if (!code || !title_vi) return res.status(400).json({ error: 'code + title_vi required' });
  if (zone_id != null && zone_id !== '' && asPositiveId(zone_id) == null) {
    return res.status(400).json({ error: 'zone_id must be a positive integer', code: 'ZONE_INVALID' });
  }
  if (inspected_at != null && inspected_at !== '' && !isDateValue(inspected_at)) {
    return res.status(422).json({ error: 'inspected_at must be a valid date (YYYY-MM-DD)', code: 'DATE_INVALID' });
  }
  try {
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'qa_inspection',
      context: { project_id: pid },
      after: { code, title_vi, status: 'OPEN' },
      note: `Nghiệm thu ${code}: ${String(title_vi).slice(0, 80)}`,
    }, async (client) => {
      // The zone FK is existence-only, so an unvalidated zone_id let a member
      // of project A attach project B's zone — and the list query then leaked
      // B's zone_code into A's view.
      const zoneId = zone_id == null || zone_id === '' ? null : asPositiveId(zone_id);
      if (zoneId != null) {
        const zone = (await client.query('SELECT id FROM zones WHERE id = $1 AND project_id = $2', [zoneId, pid])).rows[0];
        if (!zone) throw Object.assign(new Error('Zone not found in this project'), { status: 404 });
      }
      const r = await client.query(
        `INSERT INTO qa_inspections (tenant_id, project_id, zone_id, code, title_vi, inspected_at, inspector, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [req.user.tenant_id, pid, zoneId, String(code).slice(0, 50), String(title_vi),
          inspected_at || null, inspector ? String(inspector).slice(0, 200) : null,
          note ? String(note).slice(0, 2000) : null, req.user.id]
      );
      return r.rows[0];
    });
    res.status(201).json(row);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Mã nghiệm thu đã tồn tại trong dự án' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Tạo (hoặc trả) NCR của một nghiệm thu FAILED — gọi BÊN TRONG transaction của
// withAudit ở PATCH bên dưới, nên NCR, audit_log của NCR và lần đổi trạng thái
// nghiệm thu cùng COMMIT/ROLLBACK.
//
// Vì sao có savepoint: Postgres đánh hỏng cả transaction khi một câu lỗi. Nếu
// insert NCR hỏng mà không rollback về savepoint thì câu audit sau đó chỉ nhận
// "current transaction is aborted". Sau rollback: 23505 vì mã NCR đã bị chiếm thì
// thử lại với mã kế tiếp (đọc lại danh sách mã); 23505 vì nghiệm thu đã có NCR thì
// trả NCR đó; hết lượt thử thì 409 có `code`. Lỗi khác vẫn ném lại để cả
// transaction (kể cả đổi trạng thái) rollback.
const AUTO_NCR_ATTEMPTS = 3;

async function ensureInspectionNcr(client, req, inspection) {
  for (let attempt = 1; attempt <= AUTO_NCR_ATTEMPTS; attempt += 1) {
    const existing = (await client.query(
      `SELECT id, code FROM ncrs
        WHERE inspection_id = $1 AND status <> 'VOID'
        ORDER BY id LIMIT 1 FOR UPDATE`,
      [inspection.id],
    )).rows[0];
    if (existing) return { id: existing.id, code: existing.code, created: false };

    // Lấy mọi mã của dự án (kể cả VOID) vì unique (project_id, code) không phân
    // biệt trạng thái; LIKE trên mã nghiệm thu sẽ hỏng nếu mã chứa % hoặc _.
    const taken = (await client.query('SELECT code FROM ncrs WHERE project_id = $1', [inspection.project_id]))
      .rows.map((row) => row.code);
    const code = autoNcrCode(inspection.code, taken);
    const title = autoNcrTitle(inspection);

    // Tên savepoint đổi mỗi vòng: sau ROLLBACK TO, savepoint cũ vẫn nằm trên
    // stack; đặt trùng tên sẽ chồng thêm một tầng sau mỗi lần thử.
    const sp = `auto_ncr_${attempt}`;
    await client.query(`SAVEPOINT ${sp}`);
    try {
      const ncr = (await client.query(
        `INSERT INTO ncrs (tenant_id, project_id, zone_id, inspection_id, code, title_vi, raised_by, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$7) RETURNING *`,
        [req.user.tenant_id, inspection.project_id, inspection.zone_id || null,
          inspection.id, code, title, req.user.id],
      )).rows[0];
      // Audit cho NCR trong cùng transaction. Không gọi withAudit lồng nhau:
      // nó mở connection thứ hai từ pool và không thấy transaction này.
      await client.query(
        `INSERT INTO audit_log (tenant_id, user_id, user_name, action, resource_type, resource_id,
                                context, before, after, field_changes, actor_role, note)
         VALUES ($1,$2,$3,'CREATE','ncr',$4,$5,NULL,$6,NULL,$7,$8)`,
        [req.user.tenant_id, req.user.id, req.user.name ?? null, ncr.id,
          JSON.stringify({ project_id: inspection.project_id, inspection_id: inspection.id }),
          JSON.stringify({ code: ncr.code, title_vi: ncr.title_vi, status: ncr.status, auto_from_inspection: true }),
          req.user.role ?? null, `NCR tự sinh ${ncr.code} từ nghiệm thu ${inspection.code}`],
      );
      await client.query(`RELEASE SAVEPOINT ${sp}`);
      return { id: ncr.id, code: ncr.code, created: true };
    } catch (e) {
      await client.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
      await client.query(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
      if (String(e.code) !== '23505') throw e;
      if (String(e.constraint || '').includes('inspection')) {
        // Đua với NCR thủ công/khác cho CÙNG nghiệm thu: unique index là lưới
        // cuối. Sau rollback savepoint, đọc lại (READ COMMITTED thấy dòng vừa
        // commit) và trả nó thay vì biến một lần đua hợp lệ thành 500.
        const raced = (await client.query(
          `SELECT id, code FROM ncrs
            WHERE inspection_id = $1 AND status <> 'VOID' ORDER BY id LIMIT 1`,
          [inspection.id],
        )).rows[0];
        if (raced) return { id: raced.id, code: raced.code, created: false };
        throw Object.assign(new Error('Nghiệm thu đã có NCR khác'), { status: 409, code: 'NCR_EXISTS_FOR_INSPECTION' });
      }
      // Mã NCR vừa bị NCR khác chiếm (unique project_id+code): vòng sau đọc lại
      // danh sách mã đã có nên `autoNcrCode` chọn mã kế tiếp.
    }
  }
  throw Object.assign(new Error(`Không cấp được mã NCR không trùng sau ${AUTO_NCR_ATTEMPTS} lần thử`), {
    status: 409, code: 'NCR_CODE_CONFLICT',
  });
}

router.patch('/qa-inspections/:id', async (req, res) => {
  const id = asPositiveId(req.params.id);
  if (id == null) return res.status(400).json({ error: 'id must be a positive integer', code: 'ID_INVALID' });
  try {
    const db = getDb();
    const sc = await db.prepare('SELECT * FROM qa_inspections WHERE id = ?').getAsync(id);
    if (!sc) return res.status(404).json({ error: 'Not found' });
    if (!(await checkProjectAccess(req.user, sc.project_id))) return res.status(404).json({ error: 'Not found' });
    const to = String(req.body?.status || '').toUpperCase();
    const t = checkQaTransition(sc.status, to);
    if (!t.ok) return res.status(422).json({ error: t.error });
    const row = await withAudit(req, {
      action: 'TRANSITION', resourceType: 'qa_inspection', resourceId: Number(sc.id),
      context: { project_id: sc.project_id },
      before: { status: sc.status },
      after: { status: to },
      fieldChanges: [{ field: 'status', from: sc.status, to }],
      note: `Nghiệm thu ${sc.code}: ${sc.status} → ${to}`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE qa_inspections SET status = $1, updated_at = now() WHERE id = $2 AND status = $3 RETURNING *`,
        [to, sc.id, sc.status]
      );
      if (r.rowCount !== 1) throw Object.assign(new Error('Inspection đã được cập nhật bởi phiên khác'), { status: 409 });
      const updated = r.rows[0];
      if (to === 'FAILED') {
        updated.auto_ncr = await ensureInspectionNcr(client, req, updated);
      }
      return updated;
    });
    res.json(row);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
