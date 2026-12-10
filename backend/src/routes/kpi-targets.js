// KPI target update — tạo version mới
// Mount: /api/kpi-targets

import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireResourceProject } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';
import { intParam, dateParam } from '../lib/params.js';
import { BUSINESS_TODAY_SQL } from '../lib/dates.js';

const NUMERIC_18_4_LIMIT = 1e14; // numeric(18,4) chứa tối đa 14 chữ số phần nguyên
const badParam = (name, reason) => Object.assign(
  new Error(`Tham số ${name} không hợp lệ: ${reason}`),
  { status: 400, code: 'INVALID_PARAM', param: name },
);

const router = Router({ mergeParams: true });
router.use(requireAuth);
// Resolve the target's project before the matrix. Without this the map entry
// `kpi write` evaluated with projectId=null and canAccess() returned true, so
// PMO could retarget any project's KPI version from anywhere in the tenant.
router.use('/:id', requireResourceProject({ table: 'kpi_targets' }));
router.use(permissionMiddleware);

router.put('/:id', async (req, res) => {
  const id = intParam(req.params.id, { name: 'id' });
  const db = getDb();
  const old = await db.prepare('SELECT * FROM kpi_targets WHERE id = $1').getAsync(id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  const { target_value, name_vi, unit, period_start, period_end, period_lock, notes } = req.body || {};
  let targetValue; // undefined = giữ nguyên giá trị cũ
  try {
    // Biên: giá trị sẽ đi thẳng vào numeric(18,4)/date/varchar(20). Sai ở đây là
    // 400 có mã, không để Postgres ném lỗi cast rồi thành 500.
    if (target_value != null && target_value !== '') {
      if (typeof target_value !== 'number' && typeof target_value !== 'string') throw badParam('target_value', 'phải là số');
      if (typeof target_value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(target_value.trim())) {
        throw badParam('target_value', 'phải là số thập phân');
      }
      const n = Number(target_value);
      if (!Number.isFinite(n)) throw badParam('target_value', 'phải là số');
      if (Math.abs(n) >= NUMERIC_18_4_LIMIT) throw badParam('target_value', 'vượt quá numeric(18,4)');
      targetValue = n; // gửi số đã chuẩn hoá: '0x10' qua được Number nhưng Postgres thì không
    }
    if (period_start) dateParam(period_start, { name: 'period_start' });
    if (period_end) dateParam(period_end, { name: 'period_end' });
    if (unit != null && unit !== '') {
      if (typeof unit !== 'string') throw badParam('unit', 'phải là chuỗi');
      if (unit.length > 20) throw badParam('unit', 'tối đa 20 ký tự');
    }
    const updated = await withAudit(req, {
      action: 'UPDATE', resourceType: 'kpi_target', resourceId: old.id,
      context: { project_id: old.project_id, kpi_code: old.kpi_code },
      before: old,
      after: { ...old, target_value, name_vi, unit, version: old.version + 1 },
      fieldChanges: [
        { field: 'target_value', from: old.target_value, to: target_value },
        { field: 'version', from: old.version, to: old.version + 1 },
      ],
      note: `Update KPI ${old.kpi_code} v${old.version} → v${old.version + 1}`,
    }, async (client) => {
      // Same serialization as POST /projects/:id/kpi-targets (see routes/kpi.js).
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [`kpi:${old.project_id}`, old.kpi_code]);
      // Đọc lại dưới khoá: `old` lấy ngoài transaction, có thể vừa bị một PUT
      // khác đóng. Đóng một dòng đã đóng rồi chèn bản mở mới sẽ đụng
      // `kpi_targets_open_uq` và trả 500 khó hiểu; 409 tường minh chỉ đúng việc
      // người dùng phải làm (sửa bản đang mở).
      const fresh = (await client.query(
        'SELECT id, version, effective_to FROM kpi_targets WHERE id = $1 AND project_id = $2 FOR UPDATE',
        [old.id, old.project_id],
      )).rows[0];
      if (!fresh) throw Object.assign(new Error('KPI target not found'), { status: 404, code: 'KPI_TARGET_NOT_FOUND' });
      if (fresh.effective_to != null) {
        const open = (await client.query(
          'SELECT id, version FROM kpi_targets WHERE project_id = $1 AND kpi_code = $2 AND effective_to IS NULL ORDER BY version DESC LIMIT 1',
          [old.project_id, old.kpi_code],
        )).rows[0];
        throw Object.assign(
          new Error(`KPI ${old.kpi_code} v${fresh.version} đã đóng${open ? `; bản đang mở là v${open.version} (#${open.id})` : '; không còn bản mở'}`),
          { status: 409, code: 'KPI_VERSION_CLOSED', open_target_id: open?.id ?? null, open_version: open?.version ?? null },
        );
      }
      // Close old
      await client.query(
        `UPDATE kpi_targets SET effective_to = ${BUSINESS_TODAY_SQL} WHERE id = $1 AND effective_to IS NULL`,
        [old.id]
      );
      const lastV = await client.query(
        `SELECT COALESCE(MAX(version), 0) as v FROM kpi_targets WHERE project_id = $1 AND kpi_code = $2`,
        [old.project_id, old.kpi_code]
      );
      const v = (lastV.rows[0]?.v || 0) + 1;
      const ins = await client.query(
        `INSERT INTO kpi_targets (project_id, kpi_code, name_vi, target_value, unit, period_start, period_end, period_lock, version, effective_from, effective_to, notes, approved_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ${BUSINESS_TODAY_SQL}, NULL, $10, $11) RETURNING *`,
        [old.project_id, old.kpi_code, name_vi || old.name_vi,
         targetValue ?? old.target_value, unit || old.unit, period_start || old.period_start, period_end || old.period_end,
         period_lock !== undefined ? !!period_lock : old.period_lock,
         v, notes || old.notes, req.user.id]
      );
      return ins.rows[0];
    });
    res.json(updated);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
