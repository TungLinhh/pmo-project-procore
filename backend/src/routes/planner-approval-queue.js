import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { evaluateProposalAuthority } from '../lib/proposal-approval.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { readDecisionSet } from '../lib/schedule-planner/decision-sets.js';
import { errorBody } from '../lib/error-body.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  if (!evaluateProposalAuthority(req.user).allowed) return res.status(403).json({ error: 'CEO/Admin approval required' });
  try {
    const { limit, offset } = readPage(req.query, { defaultLimit: 25, maxLimit: 100 });
    const db = getDb();
    const tenantId = req.user.tenant_id;
    const total = await db.prepare(`
      SELECT count(*)::integer AS n
      FROM planner_decision_sets s
      WHERE s.tenant_id = ? AND s.status = 'DRAFT'
        AND EXISTS (
          SELECT 1 FROM planner_drafts d
          WHERE d.tenant_id = s.tenant_id AND d.project_id = s.project_id
            AND d.decision_set_id = s.id AND d.status = 'DRAFT'
        )
    `).getAsync(tenantId);
    const rows = await db.prepare(`
      SELECT s.id, s.project_id, p.code AS project_code, p.name_vi, p.name_en,
        s.created_at, count(d.id)::integer AS pending_count
      FROM planner_decision_sets s
      JOIN projects p ON p.id = s.project_id AND p.tenant_id = s.tenant_id
      JOIN planner_drafts d ON d.decision_set_id = s.id AND d.project_id = s.project_id
        AND d.tenant_id = s.tenant_id AND d.status = 'DRAFT'
      WHERE s.tenant_id = ? AND s.status = 'DRAFT'
      GROUP BY s.id, p.id
      ORDER BY s.created_at ASC, s.id ASC
      LIMIT ? OFFSET ?
    `).allAsync(tenantId, limit, offset);

    const visible = [];
    for (const row of rows) {
      // The endpoint is CEO/Admin-only; retain project-level access as an explicit boundary.
      if (!await checkProjectAccess(req.user, row.project_id)) continue;
      const set = await readDecisionSet({ id: row.id, projectId: row.project_id, tenantId });
      visible.push({
        ...set,
        project: { id: row.project_id, code: row.project_code, name_vi: row.name_vi, name_en: row.name_en },
        pending_count: row.pending_count,
        created_at: row.created_at,
      });
    }
    withTotal(res, total.n).json(visible);
  } catch (error) {
    res.status(error.status || 500).json(errorBody(error));
  }
});

export default router;
