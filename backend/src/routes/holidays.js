// Site holidays (v0.6.1): global VN calendar + per-tenant days off.
// Reads merge both; writes are always own-tenant (global rows are seed-managed).
// Compression auto-merges overlapping holidays as suspension gaps.
// Mount: /api.

import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';
import { intParam, dateParam } from '../lib/params.js';
import { dateOnly } from '../lib/dates.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

router.get('/holidays', async (req, res) => {
  const db = getDb();
  // T43-correction: date-only ở SQL (to_char), không serialize Date qua JSON —
  // pg parse DATE thành local-midnight nên toISOString lệch 1 ngày ở TZ dương
  // (đo: +07 biến 2026-10-10 thành 2026-10-09). Không đổi contract khác.
  res.json(await db.prepare(
    `SELECT id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, CASE WHEN tenant_id IS NULL THEN 'global' ELSE 'tenant' END AS scope
     FROM site_holidays WHERE tenant_id IS NULL OR tenant_id = ? ORDER BY holiday_date`
  ).allAsync(req.user.tenant_id));
});

// Ngày nghỉ là cấu hình toàn tenant ảnh hưởng CPM mọi dự án: chỉ admin.
// (Trước gồm cả pm/ceo nhưng ma trận schedule.write của CEO=false làm ceo
// chết ở middleware, còn pm bất kỳ lại sửa được lịch toàn tenant.)
router.post('/holidays', requireRole('admin'), async (req, res) => {
  const db = getDb();
  const { holiday_date, name } = req.body || {};
  // `2026-02-31` khớp regex nhưng không phải ngày trên lịch: trước đây nó tới
  // Postgres và ra 500. dateParam kiểm cả hình dạng lẫn ngày có thật.
  let day;
  try {
    day = dateParam(holiday_date, { name: 'holiday_date' });
  } catch (e) {
    return res.status(e.status || 400).json(errorBody(e));
  }
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name required', code: 'INVALID_PARAM' });
  }
  const label = name.trim();
  try {
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'site_holiday',
      after: { holiday_date: day, name: label },
      note: `Ngày nghỉ ${day} (${label})`,
    }, async (client) => {
      const r = await client.query(
        `INSERT INTO site_holidays (tenant_id, holiday_date, name) VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, holiday_date) DO NOTHING
         RETURNING id, tenant_id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name`,
        [req.user.tenant_id, day, label]
      );
      // Ném TRONG transaction để dòng audit CREATE cũng rollback: trùng ngày là
      // không tạo gì, nên nhật ký không được nói đã tạo.
      if (!r.rows[0]) throw Object.assign(new Error('holiday already exists'), { status: 409, code: 'DUPLICATE' });
      return r.rows[0];
    });
    res.status(201).json(row);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.delete('/holidays/:id', requireRole('admin'), async (req, res) => {
  const db = getDb();
  // `abc` từng thành tham số của `id = ?` ⇒ Postgres 22P02 ⇒ 500.
  const id = intParam(req.params.id, { name: 'id' });
  const old = await db.prepare('SELECT * FROM site_holidays WHERE id = ?').getAsync(id);
  // Global rows are seed-managed, never API-deletable (same 404, no leak signal).
  if (!old || old.tenant_id == null || old.tenant_id !== req.user.tenant_id) {
    return res.status(404).json({ error: 'Not found' });
  }
  // `holiday_date` là DATE ⇒ pg trả Date ở nửa đêm local. JSON.stringify(Date)
  // dùng toISOString nên ở +07 lưu thành ngày HÔM TRƯỚC, và String(Date).slice
  // ra "Thu Dec 31" (mất năm). Ghi ngày lịch bằng thành phần local.
  const day = dateOnly(old.holiday_date);
  try {
    await withAudit(req, {
      action: 'DELETE', resourceType: 'site_holiday', resourceId: id,
      before: { ...old, holiday_date: day }, after: null,
      note: `Xóa ngày nghỉ ${day}`,
    }, async (client) => {
      await client.query('DELETE FROM site_holidays WHERE id = $1', [id]);
      return { ok: true };
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
