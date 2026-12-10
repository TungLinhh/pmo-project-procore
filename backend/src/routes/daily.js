// Daily reports routes — site báo cáo hàng ngày
// Decision 2026-09-04: ảnh đính kèm OK (sếp confirm Q5)

import { Router } from 'express';
import { readPage, withTotal } from '../lib/pagination.js';
import multer from 'multer';
import { decodeUploadNames } from '../lib/upload-names.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireProjectAccess, requireResourceProject, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { checkTransition } from '../lib/transitions.js';
import { isDailyReportEditable, dailyReportLocked } from '../lib/daily-report-status.js';
import { saveFile, fileExists, storage } from '../lib/storage.js';
import { errorBody } from '../lib/error-body.js';
import { intParam } from '../lib/params.js';
import { localDateStr } from '../lib/dates.js';
import { quantize4 } from '../lib/num.js';
import { canAccess } from '../lib/permissions.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use('/projects/:id', requireProjectAccess());
// `:id(\\d+)`: route tải ảnh `/daily-reports/photos/:photoId/download` không có
// id báo cáo, nhưng trước đây middleware này khớp `photos` vào `:id`, rồi
// `router.param('id')` bên dưới ném 400 vì `photos` không phải số. Chỉ áp
// middleware cho id số.
router.use('/daily-reports/:id(\\d+)', requireResourceProject({ table: 'daily_reports' }));
// Mọi tham số id trên đường dẫn của báo cáo ngày phải là số nguyên dương kiểu
// int4 trước khi xuống SQL. `router.param` chạy trước handler của mọi route
// trong file này (kể cả route sinh trong vòng lặp), nên một chỗ là đủ.
for (const name of ['id', 'itemId', 'logId', 'photoId']) {
  router.param(name, (req, res, next, value) => {
    try {
      req.params[name] = String(intParam(value, { name }));
      next();
    } catch (e) {
      next(e);
    }
  });
}
router.use(permissionMiddleware);

const upload = decodeUploadNames(multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } })); // 10MB

// ── Nhập liệu hiện trường ────────────────────────────────────────────────────
// Báo cáo ngày là chứng từ gốc; mỗi dòng khối lượng tạo đúng một
// `progress_entries` DRAFT. Trình báo cáo = trình các dòng; duyệt báo cáo =
// VERIFIED các dòng. Sửa sau khi duyệt bị chặn (409 DAILY_REPORT_LOCKED), sai
// thì huỷ báo cáo (CLOSED + lý do) rồi nhập bản mới.
const EDITABLE_ENTRY_STATUSES = new Set(['DRAFT', 'REJECTED']);
const isAdminOrCeo = (user) => user?.role === 'admin' || Number(user?.is_ceo) === 1;
const asQty = (value) => {
  // Cột khối lượng là NUMERIC(18,4) (progress_entries.qty, daily_work_items.quantity
  // có CHECK > 0): Postgres làm tròn khi ghi, nên 0.00004 qua được `> 0` ở đây
  // rồi thành 0.0000 và CHECK ném 23514 → 500. Quantize TRƯỚC khi kiểm để giá trị
  // đem so chính là giá trị sẽ lưu; từ chối 4xx thay vì để DB ném.
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const qty = quantize4(n);
  return qty > 0 ? qty : null;
};
const dateKey = (value) => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  : String(value).slice(0, 10);
const badField = (res, message, code = 'INVALID_DAILY_INPUT') => res.status(422).json({ error: message, code });

async function loadDailyReport(id) {
  return getDb().prepare(
    `SELECT dr.*, p.tenant_id
       FROM daily_reports dr JOIN projects p ON p.id = dr.project_id
      WHERE dr.id = ?`,
  ).getAsync(Number(id));
}

async function editableReport(req, res) {
  const report = await loadDailyReport(req.params.id);
  if (!report || Number(report.tenant_id) !== Number(req.user.tenant_id)) {
    res.status(404).json({ error: 'Daily report not found', code: 'DAILY_REPORT_NOT_FOUND' });
    return null;
  }
  if (!isDailyReportEditable(report.status)) {
    res.status(409).json({
      error: `Báo cáo đang ở trạng thái ${report.status}; không sửa được. Huỷ báo cáo rồi nhập bản mới.`,
      code: 'DAILY_REPORT_LOCKED',
      status: report.status,
    });
    return null;
  }
  return report;
}

// Khoá lại ngay trong transaction: trạng thái có thể đổi giữa lần đọc và lần ghi.
async function assertReportEditable(client, reportId) {
  const r = await client.query('SELECT status FROM daily_reports WHERE id = $1 FOR UPDATE', [reportId]);
  if (!r.rows[0]) throw Object.assign(new Error('Daily report not found'), { status: 404, code: 'DAILY_REPORT_NOT_FOUND' });
  if (!isDailyReportEditable(r.rows[0].status)) throw dailyReportLocked(r.rows[0].status);
}

async function touchDailyCounts(client, reportId) {
  await client.query(
    `UPDATE daily_reports SET
       work_items_count = (SELECT count(*) FROM daily_work_items WHERE daily_report_id = $1),
       materials_count = (SELECT count(*) FROM daily_materials WHERE daily_report_id = $1),
       manpower_count = (SELECT count(*) FROM daily_manpower WHERE daily_report_id = $1),
       updated_at = now()
     WHERE id = $1`,
    [reportId],
  );
}

async function workItemView(id) {
  return getDb().prepare(
    `SELECT w.*, b.code AS boq_code, b.description_vi AS boq_name, b.unit AS boq_unit,
            p.status AS progress_status, p.entry_date AS progress_entry_date
       FROM daily_work_items w
       LEFT JOIN boq_items b ON b.id = w.boq_item_id
       LEFT JOIN progress_entries p ON p.id = w.progress_entry_id
      WHERE w.id = ?`,
  ).getAsync(Number(id));
}


// List daily reports
// `limit` chỉ có tác dụng khi **được truyền**. Trước đây route này không có
// `LIMIT` nên `?limit=2` trả về đủ 7 dòng — im lặng, không lỗi, không dấu vết.
// Đặt mặc định phân trang luôn thì màn nào đang dựa vào việc nhận hết sẽ bị cắt
// mà không biết; nên mặc định vẫn là hết, chỉ tôn trọng giá trị người gọi đưa và
// kèm `X-Total-Count` để bên gọi biết còn bao nhiêu.
router.get('/projects/:id/daily-reports', async (req, res) => {
  const db = getDb();
  const { limit, offset } = readPage(req.query, { defaultLimit: null, maxLimit: 500 });
  const rows = await db.prepare(
    `SELECT dr.*,
            (SELECT COALESCE(SUM(m.headcount), 0) FROM daily_manpower m
              WHERE m.daily_report_id = dr.id AND dr.status IS DISTINCT FROM 'CLOSED'
                AND COALESCE(m.kind, 'labor') = 'labor')::int AS manpower_total
       FROM daily_reports dr WHERE dr.project_id = ? ORDER BY dr.report_date DESC, dr.id DESC LIMIT ? OFFSET ?`
  ).allAsync(req.params.id, limit, offset);
  const total = await db.prepare('SELECT count(*)::int AS n FROM daily_reports WHERE project_id = ?').getAsync(req.params.id);
  withTotal(res, total.n);
  return res.json(rows);
});

// Get full daily report (with items, materials, manpower, photos)
router.get('/daily-reports/:id/full', async (req, res) => {
  const db = getDb();
  const dr = await db.prepare('SELECT * FROM daily_reports WHERE id = ?').getAsync(req.params.id);
  if (!dr) return res.status(404).json({ error: 'Not found' });
  const [items, materials, manpower, photos, recommendations, safety, infos] = await Promise.all([
    db.prepare(
      `SELECT w.*, b.code AS boq_code, b.description_vi AS boq_name, b.unit AS boq_unit,
              pe.status AS progress_status, pe.entry_date AS progress_entry_date
         FROM daily_work_items w
         LEFT JOIN boq_items b ON b.id = w.boq_item_id
         LEFT JOIN progress_entries pe ON pe.id = w.progress_entry_id
        WHERE w.daily_report_id = ?
        ORDER BY w.id`,
    ).allAsync(req.params.id),
    db.prepare('SELECT * FROM daily_materials WHERE daily_report_id = ? ORDER BY id').allAsync(req.params.id),
    db.prepare('SELECT * FROM daily_manpower WHERE daily_report_id = ? ORDER BY id').allAsync(req.params.id),
    db.prepare('SELECT * FROM daily_photos WHERE daily_report_id = ? ORDER BY id').allAsync(req.params.id),
    db.prepare('SELECT * FROM daily_recommendations WHERE daily_report_id = ? ORDER BY id').allAsync(req.params.id),
    db.prepare('SELECT * FROM daily_safety WHERE daily_report_id = ? ORDER BY id').allAsync(req.params.id),
    db.prepare('SELECT * FROM daily_infos WHERE daily_report_id = ? ORDER BY id').allAsync(req.params.id),
  ]);
  // can_* theo từng user (trạng thái + ma trận + người trình) — FE chỉ tin
  // các cờ này, không tự suy quyền bằng danh sách role local (audit M2).
  const pid = dr.project_id;
  const roleKey = req.user.is_ceo ? 'CEO' : String(req.user.role || '').toUpperCase();
  const [canWriteDaily, canApproveDaily] = await Promise.all([
    canAccess(roleKey, 'daily_report', 'write', pid, req.user.id),
    canAccess(roleKey, 'daily_report', 'approve', pid, req.user.id),
  ]);
  const isSubmitter = dr.submitted_by != null && Number(dr.submitted_by) === Number(req.user.id);
  const exempt = isAdminOrCeo(req.user);
  const editableStatus = isDailyReportEditable(dr.status);
  res.json({
    ...dr, items, materials, manpower, photos, recommendations, safety, infos,
    can_edit: editableStatus && canWriteDaily,
    can_submit: editableStatus && canWriteDaily,
    can_approve: dr.status === 'SUBMITTED' && canApproveDaily && (exempt || !isSubmitter),
    can_void: ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'].includes(dr.status) && canApproveDaily,
  });
});

// Create daily report (basic metadata)
router.post('/projects/:id/daily-reports', async (req, res) => {
  const db = getDb();
  const { report_date, weather_am, weather_pm, weather, notes, note, source_sheet_name } = req.body || {};
  // Accept the single-field spelling the field form sends; the table has the
  // split am/pm columns, so a one-line answer lands in the morning slot.
  const wAm = weather_am ?? weather ?? null;
  const date = report_date || localDateStr();
  try {
    // Báo cáo CLOSED (đã huỷ) không đại diện cho ngày đó nữa: trả nó cho
    // người dùng nghĩa là họ không bao giờ nhập lại được sau khi huỷ. Ngày chỉ
    // còn một báo cáo "sống" nhờ unique index một phần (9999bv).
    const existing = await db.prepare(
      "SELECT * FROM daily_reports WHERE project_id = ? AND report_date = ? AND status IS DISTINCT FROM 'CLOSED' ORDER BY id DESC LIMIT 1",
    ).getAsync(req.params.id, date);
    if (existing) return res.json(existing);
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'daily_report',
      context: { project_id: Number(req.params.id), report_date: date },
      after: { report_date: date, weather_am: wAm, weather_pm },
      note: `Tạo daily report ${date}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO daily_reports (project_id, report_date, weather_am, weather_pm, source_sheet_name, notes, prepared_by, status) VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT') RETURNING *`,
        [req.params.id, date, wAm || null, weather_pm || null, source_sheet_name || null, (notes ?? note) || null, req.user.id]
      );
      return ins.rows[0];
    });
    res.json(r);
  } catch (e) {
    if (e.code === '23505') {
      const existing = await db.prepare(
        "SELECT * FROM daily_reports WHERE project_id = ? AND report_date = ? AND status IS DISTINCT FROM 'CLOSED' ORDER BY id DESC LIMIT 1",
      ).getAsync(req.params.id, date);
      if (existing) return res.json(existing);
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Sửa đầu báo cáo (tự lưu nháp) ───────────────────────────────────────────
router.patch('/daily-reports/:id', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const b = req.body || {};
    const weatherAm = b.weather_am !== undefined ? b.weather_am : b.weather;
    const weatherPm = b.weather_pm;
    const notes = b.notes !== undefined ? b.notes : b.note;
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 1}`); params.push(value); };
    if (weatherAm !== undefined) set('weather_am', weatherAm == null ? null : String(weatherAm).slice(0, 500));
    if (weatherPm !== undefined) set('weather_pm', weatherPm == null ? null : String(weatherPm).slice(0, 500));
    if (notes !== undefined) set('notes', notes == null ? null : String(notes).slice(0, 5000));
    if (fields.length === 0) return badField(res, 'no updatable fields');
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'daily_report', resourceId: report.id,
      context: { project_id: report.project_id },
      before: { weather_am: report.weather_am, weather_pm: report.weather_pm, notes: report.notes },
      after: b,
      note: `Sửa báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      params.push(report.id);
      const upd = await client.query(
        `UPDATE daily_reports SET ${fields.join(', ')}, updated_at = now()
          WHERE id = $${params.length} RETURNING *`,
        params,
      );
      return upd.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── Dòng khối lượng: BOQ/hạng mục → progress_entries ─────────────────────────
router.post('/daily-reports/:id/work-items', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const b = req.body || {};
    const boqId = Number(b.boq_item_id);
    const boq = Number.isInteger(boqId) && boqId > 0
      ? await getDb().prepare('SELECT * FROM boq_items WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(boqId, report.project_id, req.user.tenant_id)
      : null;
    if (!boq) return res.status(404).json({ error: 'BOQ item not found', code: 'BOQ_NOT_FOUND' });
    const qty = asQty(b.qty ?? b.quantity);
    if (qty === null) return badField(res, 'qty must be > 0', 'INVALID_QTY');

    let activity = null;
    if (b.activity_id != null && b.activity_id !== '') {
      activity = await getDb().prepare('SELECT * FROM activities WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(Number(b.activity_id), report.project_id, req.user.tenant_id);
      if (!activity) return res.status(404).json({ error: 'Activity not found', code: 'ACTIVITY_NOT_FOUND' });
      if (activity.boq_item_id && Number(activity.boq_item_id) !== Number(boq.id)) {
        return badField(res, 'activity does not belong to the selected BOQ item', 'ACTIVITY_BOQ_MISMATCH');
      }
    }
    const note = b.note == null ? null : String(b.note).slice(0, 2000);
    const name = String(b.name_vi || boq.description_vi || boq.code).slice(0, 1000);

    const inserted = await withAudit(req, {
      action: 'CREATE', resourceType: 'daily_work_item',
      context: { daily_report_id: report.id, project_id: report.project_id, boq_item_id: boq.id },
      after: { report_date: dateKey(report.report_date), boq_item_id: boq.id, qty },
      note: `Nhập khối lượng ${boq.code} vào báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      const entry = await client.query(
        `INSERT INTO progress_entries
           (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [req.user.tenant_id, report.project_id, boq.id, activity?.id || null, dateKey(report.report_date), qty, note, req.user.id],
      );
      const item = await client.query(
        `INSERT INTO daily_work_items
           (daily_report_id, ordinal, name_vi, system_vi, quantity, unit, notes, boq_item_id, activity_id, progress_entry_id)
         VALUES ($1, (SELECT COALESCE(MAX(ordinal), 0) + 1 FROM daily_work_items WHERE daily_report_id = $1),
                 $2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING *`,
        [report.id, name, boq.code, qty, boq.unit, note, boq.id, activity?.id || null, entry.rows[0].id],
      );
      await touchDailyCounts(client, report.id);
      return item.rows[0];
    });
    res.status(201).json(await workItemView(inserted.id));
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.patch('/daily-reports/:id/work-items/:itemId', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const item = await getDb().prepare('SELECT * FROM daily_work_items WHERE id = ? AND daily_report_id = ?')
      .getAsync(Number(req.params.itemId), report.id);
    if (!item) return res.status(404).json({ error: 'Daily work item not found', code: 'WORK_ITEM_NOT_FOUND' });
    const b = req.body || {};

    let boqId = item.boq_item_id;
    if (b.boq_item_id !== undefined) {
      boqId = b.boq_item_id === null ? null : Number(b.boq_item_id);
    }
    const boq = boqId == null ? null
      : await getDb().prepare('SELECT * FROM boq_items WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(boqId, report.project_id, req.user.tenant_id);
    if (boqId != null && !boq) return res.status(404).json({ error: 'BOQ item not found', code: 'BOQ_NOT_FOUND' });

    let activityId = item.activity_id;
    if (b.activity_id !== undefined) activityId = b.activity_id === null || b.activity_id === '' ? null : Number(b.activity_id);
    const activity = activityId == null ? null
      : await getDb().prepare('SELECT * FROM activities WHERE id = ? AND project_id = ? AND tenant_id = ?')
        .getAsync(activityId, report.project_id, req.user.tenant_id);
    if (activityId != null && !activity) return res.status(404).json({ error: 'Activity not found', code: 'ACTIVITY_NOT_FOUND' });
    if (activity?.boq_item_id && Number(activity.boq_item_id) !== Number(boqId)) {
      return badField(res, 'activity does not belong to the selected BOQ item', 'ACTIVITY_BOQ_MISMATCH');
    }
    // `progress_entries.boq_item_id` là NOT NULL: bỏ BOQ khỏi một dòng đã có
    // bản ghi tiến độ chỉ có thể làm trigger ném 500. Từ chối tường minh.
    if (boqId == null && item.progress_entry_id) {
      return badField(res, 'Dòng đã có bản ghi tiến độ nên không bỏ được BOQ; xoá dòng rồi nhập lại', 'BOQ_REQUIRED');
    }

    const qtyProvided = b.qty !== undefined || b.quantity !== undefined;
    const qty = qtyProvided
      ? asQty(b.qty ?? b.quantity)
      : (item.quantity == null ? null : Number(item.quantity));
    if (qtyProvided && qty === null) {
      return badField(res, 'qty must be > 0 after NUMERIC(18,4) rounding', 'INVALID_QTY');
    }
    if (item.progress_entry_id && (qty === null || !Number.isFinite(qty) || qty <= 0)) {
      return badField(res, 'qty must be > 0', 'INVALID_QTY');
    }
    const note = b.note !== undefined ? (b.note == null ? null : String(b.note).slice(0, 2000)) : item.notes;
    const name = b.name_vi !== undefined
      ? (b.name_vi == null ? null : String(b.name_vi).slice(0, 1000))
      : item.name_vi;
    const unit = boq ? boq.unit : item.unit;

    const updated = await withAudit(req, {
      action: 'UPDATE', resourceType: 'daily_work_item', resourceId: item.id,
      context: { daily_report_id: report.id, project_id: report.project_id },
      before: { quantity: item.quantity, boq_item_id: item.boq_item_id, activity_id: item.activity_id, notes: item.notes },
      after: { quantity: qty, boq_item_id: boqId, activity_id: activityId, notes: note },
      note: `Sửa dòng khối lượng #${item.id} của báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      const fresh = await client.query('SELECT * FROM daily_work_items WHERE id = $1 AND daily_report_id = $2 FOR UPDATE', [item.id, report.id]);
      if (!fresh.rows[0]) throw Object.assign(new Error('Daily work item not found'), { status: 404, code: 'WORK_ITEM_NOT_FOUND' });
      if (boqId == null && fresh.rows[0].progress_entry_id) {
        throw Object.assign(new Error('Dòng đã có bản ghi tiến độ nên không bỏ được BOQ; xoá dòng rồi nhập lại'), { status: 422, code: 'BOQ_REQUIRED' });
      }
      if (fresh.rows[0].progress_entry_id) {
        const entry = await client.query('SELECT status FROM progress_entries WHERE id = $1 FOR UPDATE', [fresh.rows[0].progress_entry_id]);
        if (!entry.rows[0] || !EDITABLE_ENTRY_STATUSES.has(entry.rows[0].status)) {
          throw Object.assign(new Error('Dòng khối lượng đã được duyệt; không sửa được'), { status: 409, code: 'WORK_ITEM_LOCKED' });
        }
        await client.query(
          `UPDATE progress_entries SET qty = $2, boq_item_id = $3, activity_id = $4, note = $5, updated_at = now()
            WHERE id = $1`,
          [fresh.rows[0].progress_entry_id, qty, boqId, activityId, note],
        );
      }
      const upd = await client.query(
        `UPDATE daily_work_items SET quantity = $2, unit = $3, notes = $4, name_vi = $5, boq_item_id = $6, activity_id = $7
          WHERE id = $1 RETURNING *`,
        [item.id, qty, unit, note, name, boqId, activityId],
      );
      return upd.rows[0];
    });
    res.json(await workItemView(updated.id));
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.delete('/daily-reports/:id/work-items/:itemId', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const item = await getDb().prepare('SELECT * FROM daily_work_items WHERE id = ? AND daily_report_id = ?')
      .getAsync(Number(req.params.itemId), report.id);
    if (!item) return res.status(404).json({ error: 'Daily work item not found', code: 'WORK_ITEM_NOT_FOUND' });
    await withAudit(req, {
      action: 'DELETE', resourceType: 'daily_work_item', resourceId: item.id,
      context: { daily_report_id: report.id, project_id: report.project_id },
      before: { quantity: item.quantity, boq_item_id: item.boq_item_id },
      note: `Xoá dòng khối lượng #${item.id} của báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      const fresh = await client.query('SELECT * FROM daily_work_items WHERE id = $1 AND daily_report_id = $2 FOR UPDATE', [item.id, report.id]);
      if (!fresh.rows[0]) throw Object.assign(new Error('Daily work item not found'), { status: 404, code: 'WORK_ITEM_NOT_FOUND' });
      if (fresh.rows[0].progress_entry_id) {
        const entry = await client.query('SELECT status FROM progress_entries WHERE id = $1 FOR UPDATE', [fresh.rows[0].progress_entry_id]);
        if (!entry.rows[0] || !EDITABLE_ENTRY_STATUSES.has(entry.rows[0].status)) {
          throw Object.assign(new Error('Dòng khối lượng đã được duyệt; không xoá được'), { status: 409, code: 'WORK_ITEM_LOCKED' });
        }
      }
      await client.query('DELETE FROM daily_work_items WHERE id = $1', [item.id]);
      if (fresh.rows[0].progress_entry_id) {
        await client.query('DELETE FROM progress_entries WHERE id = $1', [fresh.rows[0].progress_entry_id]);
      }
      await touchDailyCounts(client, report.id);
      return { ok: true };
    });
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── Vật tư tiêu hao trong ngày ──────────────────────────────────────────────
router.post('/daily-reports/:id/materials', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const b = req.body || {};
    const name = String(b.name_vi || b.material_name_vi || '').trim();
    const code = b.material_code == null ? null : String(b.material_code).trim().slice(0, 50);
    if (!name && !code) return badField(res, 'name_vi or material_code required', 'MATERIAL_NAME_REQUIRED');
    const qty = asQty(b.quantity ?? b.qty);
    if (qty === null) return badField(res, 'quantity must be > 0', 'INVALID_QTY');
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'daily_material',
      context: { daily_report_id: report.id, project_id: report.project_id },
      after: { material_code: code, name_vi: name, quantity: qty },
      note: `Nhập vật tư ${name || code} vào báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      const ins = await client.query(
        `INSERT INTO daily_materials (daily_report_id, material_code, name_vi, unit, quantity, notes)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [report.id, code, name || code, b.unit ? String(b.unit).slice(0, 20) : null, qty,
          b.notes == null ? null : String(b.notes).slice(0, 2000)],
      );
      await touchDailyCounts(client, report.id);
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.patch('/daily-reports/:id/materials/:itemId', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const item = await getDb().prepare('SELECT * FROM daily_materials WHERE id = ? AND daily_report_id = ?')
      .getAsync(Number(req.params.itemId), report.id);
    if (!item) return res.status(404).json({ error: 'Daily material not found', code: 'MATERIAL_NOT_FOUND' });
    const b = req.body || {};
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 2}`); params.push(value); };
    if (b.material_code !== undefined) set('material_code', b.material_code == null ? null : String(b.material_code).trim().slice(0, 50));
    if (b.name_vi !== undefined || b.material_name_vi !== undefined) {
      const value = b.name_vi !== undefined ? b.name_vi : b.material_name_vi;
      set('name_vi', value == null ? null : String(value).trim().slice(0, 1000));
    }
    if (b.unit !== undefined) set('unit', b.unit == null ? null : String(b.unit).slice(0, 20));
    if (b.notes !== undefined) set('notes', b.notes == null ? null : String(b.notes).slice(0, 2000));
    if (b.quantity !== undefined || b.qty !== undefined) {
      const qty = asQty(b.quantity ?? b.qty);
      if (qty === null) return badField(res, 'quantity must be > 0', 'INVALID_QTY');
      set('quantity', qty);
    }
    if (fields.length === 0) return badField(res, 'no updatable fields');
    params.push(item.id);
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'daily_material', resourceId: item.id,
      context: { daily_report_id: report.id, project_id: report.project_id },
      before: { name_vi: item.name_vi, quantity: item.quantity },
      after: b,
      note: `Sửa vật tư #${item.id} của báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      const upd = await client.query(
        `UPDATE daily_materials SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
        params,
      );
      return upd.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.delete('/daily-reports/:id/materials/:itemId', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const item = await getDb().prepare('SELECT * FROM daily_materials WHERE id = ? AND daily_report_id = ?')
      .getAsync(Number(req.params.itemId), report.id);
    if (!item) return res.status(404).json({ error: 'Daily material not found', code: 'MATERIAL_NOT_FOUND' });
    await withAudit(req, {
      action: 'DELETE', resourceType: 'daily_material', resourceId: item.id,
      context: { daily_report_id: report.id, project_id: report.project_id },
      before: { name_vi: item.name_vi, quantity: item.quantity },
      note: `Xoá vật tư #${item.id} của báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      await client.query('DELETE FROM daily_materials WHERE id = $1', [item.id]);
      await touchDailyCounts(client, report.id);
      return { ok: true };
    });
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── An toàn / thông tin / kiến nghị: ba bảng cùng dạng dòng chữ ─────────────
function registerTextChildren({ route, table, columns, required, resourceType, label }) {
  router.post(`/daily-reports/:id/${route}`, async (req, res) => {
    try {
      const report = await editableReport(req, res);
      if (!report) return;
      const b = req.body || {};
      for (const key of required) {
        if (!String(b[key] ?? '').trim()) return badField(res, `${key} required`, 'FIELD_REQUIRED');
      }
      const values = columns.map((column) => {
        const raw = b[column];
        return raw == null || raw === '' ? null : String(raw).trim().slice(0, 4000);
      });
      const row = await withAudit(req, {
        action: 'CREATE', resourceType,
        context: { daily_report_id: report.id, project_id: report.project_id },
        after: Object.fromEntries(columns.map((c, i) => [c, values[i]])),
        note: `${label} vào báo cáo ngày #${report.id}`,
      }, async (client) => {
        await assertReportEditable(client, report.id);
        const ins = await client.query(
          `INSERT INTO ${table} (daily_report_id, ${columns.join(', ')})
           VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
          [report.id, ...values],
        );
        return ins.rows[0];
      });
      res.status(201).json(row);
    } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
  });

  router.patch(`/daily-reports/:id/${route}/:itemId`, async (req, res) => {
    try {
      const report = await editableReport(req, res);
      if (!report) return;
      const item = await getDb().prepare(`SELECT * FROM ${table} WHERE id = ? AND daily_report_id = ?`)
        .getAsync(Number(req.params.itemId), report.id);
      if (!item) return res.status(404).json({ error: `${label} not found`, code: 'CHILD_NOT_FOUND' });
      const b = req.body || {};
      const fields = [];
      const params = [];
      for (const column of columns) {
        if (b[column] === undefined) continue;
        fields.push(`${column} = $${params.length + 2}`);
        params.push(b[column] == null || b[column] === '' ? null : String(b[column]).trim().slice(0, 4000));
      }
      if (fields.length === 0) return badField(res, 'no updatable fields');
      params.push(item.id);
      const row = await withAudit(req, {
        action: 'UPDATE', resourceType, resourceId: item.id,
        context: { daily_report_id: report.id, project_id: report.project_id },
        before: item, after: b,
        note: `Sửa ${label} #${item.id} của báo cáo ngày #${report.id}`,
      }, async (client) => {
        await assertReportEditable(client, report.id);
        const upd = await client.query(
          `UPDATE ${table} SET ${fields.join(', ')} WHERE id = $1 RETURNING *`,
          params,
        );
        return upd.rows[0];
      });
      res.json(row);
    } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
  });

  router.delete(`/daily-reports/:id/${route}/:itemId`, async (req, res) => {
    try {
      const report = await editableReport(req, res);
      if (!report) return;
      const item = await getDb().prepare(`SELECT * FROM ${table} WHERE id = ? AND daily_report_id = ?`)
        .getAsync(Number(req.params.itemId), report.id);
      if (!item) return res.status(404).json({ error: `${label} not found`, code: 'CHILD_NOT_FOUND' });
      await withAudit(req, {
        action: 'DELETE', resourceType, resourceId: item.id,
        context: { daily_report_id: report.id, project_id: report.project_id },
        before: item,
        note: `Xoá ${label} #${item.id} của báo cáo ngày #${report.id}`,
      }, async (client) => {
        await assertReportEditable(client, report.id);
        await client.query(`DELETE FROM ${table} WHERE id = $1`, [item.id]);
        return { ok: true };
      });
      res.json({ ok: true });
    } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
  });
}

registerTextChildren({
  route: 'safety', table: 'daily_safety', columns: ['category', 'description'],
  required: ['description'], resourceType: 'daily_safety', label: 'An toàn',
});
registerTextChildren({
  route: 'infos', table: 'daily_infos', columns: ['category', 'description'],
  required: ['description'], resourceType: 'daily_info', label: 'Thông tin',
});
registerTextChildren({
  route: 'recommendations', table: 'daily_recommendations', columns: ['text'],
  required: ['text'], resourceType: 'daily_recommendation', label: 'Kiến nghị',
});

// ── Trình / duyệt / từ chối / huỷ báo cáo ngày ──────────────────────────────
const REPORT_TRANSITIONS = {
  submit: { to: 'SUBMITTED', action: 'SUBMIT' },
  approve: { to: 'APPROVED', action: 'APPROVE' },
  reject: { to: 'REJECTED', action: 'REJECT' },
  void: { to: 'CLOSED', action: 'VOID' },
};

async function transitionDailyReport(req, res, kind) {
  const { to, action } = REPORT_TRANSITIONS[kind];
  const id = Number(req.params.id);
  try {
    const row = await withAudit(req, {
      action, resourceType: 'daily_report', resourceId: id,
      context: { daily_report_id: id, to },
      after: { status: to },
      note: `Báo cáo ngày #${id}: → ${to}`,
    }, async (client) => {
      const locked = await client.query('SELECT * FROM daily_reports WHERE id = $1 FOR UPDATE', [id]);
      const report = locked.rows[0];
      if (!report) throw Object.assign(new Error('Daily report not found'), { status: 404, code: 'DAILY_REPORT_NOT_FOUND' });
      const check = checkTransition('daily_report', report.status, to);
      if (!check.ok) throw Object.assign(new Error(check.error), { status: 422, code: 'INVALID_TRANSITION' });

      const reason = String(req.body?.reason || '').trim();
      if ((to === 'REJECTED' || to === 'CLOSED') && !reason) {
        throw Object.assign(new Error('reason required'), { status: 422, code: 'REASON_REQUIRED' });
      }
      if ((to === 'APPROVED' || to === 'REJECTED')
          && Number(report.submitted_by) === Number(req.user.id) && !isAdminOrCeo(req.user)) {
        throw Object.assign(new Error('Người trình không tự duyệt báo cáo của chính mình'), {
          status: 403, code: 'SELF_APPROVAL_FORBIDDEN',
        });
      }

      const linked = `SELECT progress_entry_id FROM daily_work_items
                       WHERE daily_report_id = $1 AND progress_entry_id IS NOT NULL`;
      if (to === 'SUBMITTED') {
        const count = await client.query(
          `SELECT ((SELECT count(*) FROM daily_work_items WHERE daily_report_id = $1)
                 + (SELECT count(*) FROM daily_materials WHERE daily_report_id = $1)
                 + (SELECT count(*) FROM daily_safety WHERE daily_report_id = $1)
                 + (SELECT count(*) FROM daily_manpower WHERE daily_report_id = $1))::int AS n`, [id],
        );
        if (count.rows[0].n === 0) {
          throw Object.assign(new Error('Báo cáo chưa có dòng nào để trình'), { status: 422, code: 'NO_DAILY_LINES' });
        }
        await client.query(
          `UPDATE progress_entries SET status = 'SUBMITTED', submitted_by = $2, submitted_at = now(),
                  rejection_reason = NULL, updated_at = now()
            WHERE id IN (${linked}) AND status IN ('DRAFT','REJECTED')`,
          [id, req.user.id],
        );
      } else if (to === 'APPROVED') {
        // Khoá các dòng khối lượng TRƯỚC khi kiểm trạng thái: một request từ
        // chối entry chạy song song có thể đổi SUBMITTED → REJECTED sau lần đọc
        // đầu. Không khoá thì báo cáo thành APPROVED trong khi dòng đã REJECTED
        // (UPDATE bên dưới chỉ khớp status = 'SUBMITTED' nên bỏ qua nó).
        await client.query(
          `SELECT id FROM progress_entries WHERE id IN (${linked}) ORDER BY id FOR UPDATE`, [id],
        );
        // Dòng không có progress entry là dòng thông tin (nhập Excel) nên không
        // có khối lượng để duyệt. VERIFIED/VOIDED là trạng thái cuối: đã duyệt
        // xong hoặc đã huỷ, không còn gì để duyệt lại. Trước đây chỉ chấp nhận
        // SUBMITTED nên một dòng đã VERIFIED (duyệt riêng qua /progress-entries)
        // khoá vĩnh viễn báo cáo ở 409 ENTRY_NOT_SUBMITTED.
        const pending = await client.query(
          `SELECT count(*)::int AS n FROM daily_work_items w
             JOIN progress_entries p ON p.id = w.progress_entry_id
            WHERE w.daily_report_id = $1 AND p.status NOT IN ('SUBMITTED','VERIFIED','VOIDED')`,
          [id],
        );
        if (pending.rows[0].n > 0) {
          throw Object.assign(new Error('Còn dòng khối lượng chưa ở trạng thái đã trình'), {
            status: 409, code: 'ENTRY_NOT_SUBMITTED',
          });
        }
        // Four-eyes từng dòng: header đã chặn người trình báo cáo, nhưng một
        // dòng có thể được trình riêng qua /progress-entries/:id/submit bởi
        // chính người đang duyệt.
        if (!isAdminOrCeo(req.user)) {
          const own = await client.query(
            `SELECT count(*)::int AS n FROM daily_work_items w
               JOIN progress_entries p ON p.id = w.progress_entry_id
              WHERE w.daily_report_id = $1 AND p.status = 'SUBMITTED' AND p.submitted_by = $2`,
            [id, req.user.id],
          );
          if (own.rows[0].n > 0) {
            throw Object.assign(new Error('Người trình không tự duyệt dòng khối lượng của chính mình'), {
              status: 403, code: 'SELF_APPROVAL_FORBIDDEN',
            });
          }
        }
        await client.query(
          `UPDATE progress_entries SET status = 'VERIFIED', verified_by = $2, verified_at = now(), updated_at = now()
            WHERE id IN (${linked}) AND status = 'SUBMITTED'`,
          [id, req.user.id],
        );
      } else if (to === 'REJECTED') {
        await client.query(
          `SELECT id FROM progress_entries WHERE id IN (${linked}) ORDER BY id FOR UPDATE`, [id],
        );
        const verified = await client.query(
          `SELECT count(*)::int AS n FROM progress_entries
            WHERE id IN (${linked}) AND status = 'VERIFIED'`, [id],
        );
        if (verified.rows[0].n > 0) {
          throw Object.assign(new Error('Còn dòng khối lượng đã được duyệt riêng qua màn thi công; không thể từ chối báo cáo — hãy huỷ báo cáo hoặc xử lý các dòng đã duyệt trước'), {
            status: 409, code: 'ENTRY_VERIFIED_EXISTS',
          });
        }
        await client.query(
          `UPDATE progress_entries SET status = 'REJECTED', rejected_by = $2, rejected_at = now(),
                  rejection_reason = $3, updated_at = now()
            WHERE id IN (${linked}) AND status = 'SUBMITTED'`,
          [id, req.user.id, reason],
        );
      } else if (to === 'CLOSED') {
        await client.query(
          `UPDATE progress_entries SET status = 'VOIDED', voided_by = $2, voided_at = now(), updated_at = now()
            WHERE id IN (${linked}) AND status IN ('DRAFT','SUBMITTED','VERIFIED','REJECTED')`,
          [id, req.user.id],
        );
      }

      const sets = ['status = $2', 'updated_at = now()'];
      const params = [id, to];
      if (to === 'SUBMITTED') {
        sets.push('submitted_by = $3', 'submitted_at = now()', 'rejection_reason = NULL');
        params.push(req.user.id);
      } else if (to === 'APPROVED') {
        sets.push('approved_by = $3', 'approved_at = now()');
        params.push(req.user.id);
      } else if (to === 'REJECTED') {
        sets.push('rejected_by = $3', 'rejected_at = now()', 'rejection_reason = $4');
        params.push(req.user.id, reason);
      } else if (to === 'CLOSED') {
        sets.push('voided_by = $3', 'voided_at = now()', 'void_reason = $4');
        params.push(req.user.id, reason);
      }
      const upd = await client.query(
        `UPDATE daily_reports SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
        params,
      );
      return upd.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
}

for (const kind of Object.keys(REPORT_TRANSITIONS)) {
  router.post(`/daily-reports/:id/${kind}`, (req, res) => transitionDailyReport(req, res, kind));
}

// Add manpower log
router.post('/daily-reports/:id/manpower', async (req, res) => {
  const db = getDb();
  const report = await editableReport(req, res);
  if (!report) return;
  const { role_code, role_name_vi, headcount, notes } = req.body || {};
  const kind = req.body?.kind === 'equipment' ? 'equipment' : 'labor';
  if (!role_code && !role_name_vi) return res.status(400).json({ error: 'role_code or role_name_vi required' });
  if (!Number.isInteger(Number(headcount || 0)) || Number(headcount || 0) < 0 || Number(headcount || 0) > 100000) {
    return res.status(400).json({ error: 'headcount must be integer 0..100000' });
  }
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'daily_manpower',
      context: { daily_report_id: Number(req.params.id) },
      after: { role_code, role_name_vi, headcount, kind },
      note: `${kind === 'equipment' ? 'Thiết bị' : 'Manpower'}: ${role_name_vi || role_code} (${headcount || 0})`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      const ins = await client.query(
        `INSERT INTO daily_manpower (daily_report_id, role_code, role_name_vi, headcount, notes, kind) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.params.id, role_code, role_name_vi, headcount || 0, notes, kind]
      );
      await touchDailyCounts(client, report.id);
      return ins.rows[0];
    });
    res.status(201).json(r);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.patch('/daily-reports/:id/manpower/:logId', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const item = await getDb().prepare('SELECT * FROM daily_manpower WHERE id = ? AND daily_report_id = ?')
      .getAsync(Number(req.params.logId), report.id);
    if (!item) return res.status(404).json({ error: 'Manpower log not found', code: 'MANPOWER_NOT_FOUND' });
    const b = req.body || {};
    const fields = [];
    const params = [];
    const set = (column, value) => { fields.push(`${column} = $${params.length + 2}`); params.push(value); };
    if (b.role_code !== undefined) set('role_code', b.role_code == null ? null : String(b.role_code).slice(0, 50));
    if (b.role_name_vi !== undefined) set('role_name_vi', b.role_name_vi == null ? null : String(b.role_name_vi).slice(0, 500));
    if (b.notes !== undefined) set('notes', b.notes == null ? null : String(b.notes).slice(0, 2000));
    if (b.kind !== undefined) {
      if (!['labor', 'equipment'].includes(b.kind)) return badField(res, 'kind must be labor or equipment', 'INVALID_KIND');
      set('kind', b.kind);
    }
    if (b.headcount !== undefined) {
      const headcount = Number(b.headcount);
      if (!Number.isInteger(headcount) || headcount < 0 || headcount > 100000) {
        return badField(res, 'headcount must be integer 0..100000', 'INVALID_HEADCOUNT');
      }
      set('headcount', headcount);
    }
    if (fields.length === 0) return badField(res, 'no updatable fields');
    params.push(item.id);
    const row = await withAudit(req, {
      action: 'UPDATE', resourceType: 'daily_manpower', resourceId: item.id,
      context: { daily_report_id: report.id, project_id: report.project_id },
      before: { role_name_vi: item.role_name_vi, headcount: item.headcount, kind: item.kind },
      after: b,
      note: `Sửa nhân lực #${item.id} của báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      const upd = await client.query(`UPDATE daily_manpower SET ${fields.join(', ')} WHERE id = $1 RETURNING *`, params);
      return upd.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

router.delete('/daily-reports/:id/manpower/:logId', async (req, res) => {
  try {
    const report = await editableReport(req, res);
    if (!report) return;
    const item = await getDb().prepare('SELECT * FROM daily_manpower WHERE id = ? AND daily_report_id = ?')
      .getAsync(Number(req.params.logId), report.id);
    if (!item) return res.status(404).json({ error: 'Manpower log not found', code: 'MANPOWER_NOT_FOUND' });
    await withAudit(req, {
      action: 'DELETE', resourceType: 'daily_manpower', resourceId: item.id,
      context: { daily_report_id: report.id, project_id: report.project_id },
      before: { role_name_vi: item.role_name_vi, headcount: item.headcount },
      note: `Xoá nhân lực #${item.id} của báo cáo ngày #${report.id}`,
    }, async (client) => {
      await assertReportEditable(client, report.id);
      await client.query('DELETE FROM daily_manpower WHERE id = $1', [item.id]);
      await touchDailyCounts(client, report.id);
      return { ok: true };
    });
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// Photo upload (multipart/form-data)
router.post('/daily-reports/:id/photos', upload.array('photos', 20), async (req, res) => {
  if (!req.files?.length) return res.status(400).json({ error: 'No files' });
  const editable = await editableReport(req, res);
  if (!editable) return;
  const db = getDb();
  const results = [];

  // Store bytes before opening the SQL transaction. Keys are content-addressed
  // and may already be referenced by another report, so a rollback must leave
  // them intact. storage-gc reclaims aged files after checking all references.
  const savedFiles = [];
  for (const f of req.files) {
    savedFiles.push({ file: f, saved: await saveFile(f.buffer, f.originalname) });
  }

  try {
    const uploaded = await withAudit(req, {
      action: 'UPLOAD', resourceType: 'daily_photo', resourceId: editable.id,
      context: { daily_report_id: Number(req.params.id), count: savedFiles.length },
      note: `Upload ${savedFiles.length} ảnh vào daily report ${req.params.id}`,
    }, async (client) => {
      await assertReportEditable(client, editable.id);
      for (const { file, saved } of savedFiles) {
        const ins = await client.query(
          `INSERT INTO daily_photos (daily_report_id, file_path, file_name, mime_type, file_size, uploaded_by, uploaded_at) VALUES ($1, $2, $3, $4, $5, $6, now()) RETURNING *`,
          [req.params.id, saved.key, file.originalname, file.mimetype, file.size, req.user.id]
        );
        results.push(ins.rows[0]);
      }
      return results;
    });
    res.json({ ok: true, count: uploaded.length, photos: uploaded });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// List photos of a daily report
router.get('/daily-reports/:id/photos', async (req, res) => {
  const db = getDb();
  res.json(await db.prepare('SELECT id, file_name, mime_type, file_size, uploaded_at, uploaded_by FROM daily_photos WHERE daily_report_id = ? ORDER BY id').allAsync(req.params.id));
});

// Download one photo (DailyReportForm thumbs load via authenticated blob fetch).
router.get('/daily-reports/photos/:photoId/download', async (req, res) => {
  const db = getDb();
  const row = await db.prepare(
    `SELECT p.id, p.file_path, p.file_name, p.mime_type, dr.project_id
     FROM daily_photos p JOIN daily_reports dr ON dr.id = p.daily_report_id
     WHERE p.id = ?`
  ).getAsync(req.params.photoId);
  if (!row || !(await checkProjectAccess(req.user, row.project_id))) {
    return res.status(404).json({ error: 'Photo not found' });
  }
  if (!(await fileExists(row.file_path))) return res.status(404).json({ error: 'File missing from storage' });
  await storage.download(res, row.file_path, row.file_name || `photo-${row.id}`);
});

// Manpower plan (SRS FR-1.3): PMO nhập kế hoạch huy động theo tuần;
// thực tế từ daily_manpower. GET cho mọi member; PUT chỉ admin/ceo/pmo
// (planning-input như KPI targets — PM nhập actual qua báo cáo ngày).
router.get('/projects/:id/manpower-plan', async (req, res) => {
  const db = getDb();
  const { from, to } = req.query;
  const where = ['project_id = $1'];
  const params = [req.params.id];
  let i = 2;
  if (from) { where.push(`week_start >= $${i++}`); params.push(from); }
  if (to) { where.push(`week_start <= $${i++}`); params.push(to); }
  res.json(await db.prepare(
    `SELECT * FROM manpower_plans WHERE ${where.join(' AND ')} ORDER BY week_start, role_name_vi`
  ).allAsync(...params));
});

router.put('/projects/:id/manpower-plan', requireRole('admin', 'ceo', 'pmo'), async (req, res) => {
  const { toMonday, validatePlanRow } = await import('../lib/manpower-plan.js');
  const db = getDb();
  const list = req.body?.rows;
  if (!Array.isArray(list) || !list.length || list.length > 200) {
    return res.status(400).json({ error: 'rows must be a non-empty array (≤200)' });
  }
  const clean = [];
  for (const r of list) {
    const err = validatePlanRow(r);
    if (err) return res.status(400).json({ error: `${r?.role_name_vi || '?'}: ${err}` });
    clean.push({
      role: String(r.role_name_vi).trim().slice(0, 200),
      kind: r.kind === 'equipment' ? 'equipment' : 'labor',
      week: toMonday(r.week_start),
      headcount: Number(r.planned_headcount),
      unit: r.unit || null, workingDays: r.unit ? Number(r.working_days) : null,
      note: typeof r.note === 'string' ? r.note.slice(0, 500) : null,
    });
  }
  try {
    const before = await db.prepare(
      'SELECT * FROM manpower_plans WHERE project_id = ?'
    ).allAsync(req.params.id);
    const result = await withAudit(req, {
      action: 'UPDATE', resourceType: 'manpower_plan', resourceId: Number(req.params.id),
      context: { project_id: Number(req.params.id), rows: clean.length },
      before,
      after: clean,
      fieldChanges: clean.map((c) => ({ field: `${c.role}@${c.week}`, from: null, to: c.headcount })),
      note: `PMO nhập kế hoạch nhân lực project ${req.params.id} (${clean.length} dòng)`,
    }, async (client) => {
      const out = [];
      for (const c of clean) {
        const r = await client.query(
          `INSERT INTO manpower_plans (project_id, kind, role_name_vi, week_start, planned_headcount, note, created_by, planned_unit, working_days)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (project_id, kind, role_name_vi, week_start)
           DO UPDATE SET planned_headcount = EXCLUDED.planned_headcount, note = EXCLUDED.note, planned_unit=EXCLUDED.planned_unit, working_days=EXCLUDED.working_days,
                         created_by = EXCLUDED.created_by, updated_at = now()
           RETURNING *`,
          [Number(req.params.id), c.kind, c.role, c.week, c.headcount, c.note, req.user.id, c.unit, c.workingDays]
        );
        out.push(r.rows[0]);
      }
      return out;
    });
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Loading curve: kế hoạch vs. thực tế theo tuần (actual = daily_manpower
// gộp theo tuần thứ Hai) + % huy động. 8 tuần gần nhất mặc định.
router.get('/projects/:id/manpower-loading', async (req, res) => {
  const { getManpowerLoading } = await import('../lib/manpower-plan.js');
  try {
    res.json(await getManpowerLoading(req.params.id, req.query.weeks));
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Cross-project manpower rollup (week / month)
router.get('/manpower/rollup', async (req, res) => {
  const db = getDb();
  const { from, to, group_by = 'day', project_id } = req.query;
  const start = from || localDateStr(new Date(Date.now() - 30 * 86400000));
  const end = to || localDateStr();
  const trunc = group_by === 'month' ? 'month' : group_by === 'week' ? 'week' : 'day';
  if (project_id && !(await checkProjectAccess(req.user, Number(project_id)))) return res.status(404).json({ error: 'Project not found' });
  const rows = await db.prepare(`
    SELECT date_trunc($1, dr.report_date) AS period,
           dr.project_id,
           p.code AS project_code,
           dm.role_code,
           dm.role_name_vi,
           COALESCE(dm.kind, 'labor') AS kind,
           SUM(COALESCE(dm.headcount, 0)) AS total_workers
    FROM daily_manpower dm
    JOIN daily_reports dr ON dr.id = dm.daily_report_id
    JOIN projects p ON p.id = dr.project_id
    WHERE dr.report_date BETWEEN $2 AND $3
      AND dr.status IS DISTINCT FROM 'CLOSED'
      AND ($4::int IS NULL OR dr.project_id = $4)
    GROUP BY 1, dr.project_id, p.code, dm.role_code, dm.role_name_vi, COALESCE(dm.kind, 'labor')
    ORDER BY 1 DESC, total_workers DESC
  `).allAsync(trunc, start, end, project_id ? Number(project_id) : null);
  const visible = [];
  for (const row of rows) if (await checkProjectAccess(req.user, Number(row.project_id))) visible.push(row);
  res.json({ from: start, to: end, group_by: trunc, rows: visible });
});

export default router;
