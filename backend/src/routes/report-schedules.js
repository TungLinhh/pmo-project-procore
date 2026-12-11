// Lịch snapshot điều hành theo dự án (Batch E).
// Mount: /api/projects/:id/report-schedules — requireProjectAccess lo phạm vi;
// job nền trong routes/jobs.js (runReportSchedules) chụp snapshot tới hạn.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';

export const projectReportSchedulesRouter = Router({ mergeParams: true });
projectReportSchedulesRouter.use(requireAuth);
projectReportSchedulesRouter.use(permissionMiddleware);
projectReportSchedulesRouter.use(requireProjectAccess());

const bad = (res, message, code = 'INVALID_REPORT_SCHEDULE') => res.status(422).json({ error: message, code });

projectReportSchedulesRouter.get('/', async (req, res) => {
  try {
    const row = await getDb().prepare(
      'SELECT * FROM report_schedules WHERE tenant_id = ? AND project_id = ?',
    ).getAsync(req.user.tenant_id, Number(req.params.id));
    res.json(row || null);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectReportSchedulesRouter.post('/', async (req, res) => {
  const weekday = Number(req.body?.weekday ?? 1);
  const hour = Number(req.body?.hour ?? 8);
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return bad(res, 'weekday must be 1..7 (1=Thứ 2, 7=Chủ nhật)');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return bad(res, 'hour must be 0..23');
  const projectId = Number(req.params.id);
  try {
    const saved = await withAudit(req, {
      action: 'CREATE', resourceType: 'report_schedule', resourceId: null,
      context: { project_id: projectId },
      after: { weekday, hour },
      note: `Đặt lịch snapshot T${weekday} ${String(hour).padStart(2, '0')}:00 cho dự án #${projectId}`,
    }, async (client) => {
      const r = await client.query(
        `INSERT INTO report_schedules (tenant_id, project_id, weekday, hour, enabled, created_by)
         VALUES ($1,$2,$3,$4,true,$5)
         ON CONFLICT (tenant_id, project_id)
         DO UPDATE SET weekday = EXCLUDED.weekday, hour = EXCLUDED.hour, enabled = true, updated_at = now()
         RETURNING *`,
        [req.user.tenant_id, projectId, weekday, hour, req.user.id],
      );
      return r.rows[0];
    });
    return res.status(201).json(saved);
  } catch (e) { return res.status(e.status || 500).json(errorBody(e)); }
});

projectReportSchedulesRouter.delete('/', async (req, res) => {
  const projectId = Number(req.params.id);
  try {
    await withAudit(req, {
      action: 'DELETE', resourceType: 'report_schedule', resourceId: null,
      context: { project_id: projectId },
      note: `Tắt lịch snapshot dự án #${projectId}`,
    }, async (client) => {
      await client.query('DELETE FROM report_schedules WHERE tenant_id = $1 AND project_id = $2',
        [req.user.tenant_id, projectId]);
      return { ok: true };
    });
    return res.json({ ok: true });
  } catch (e) { return res.status(e.status || 500).json(errorBody(e)); }
});
