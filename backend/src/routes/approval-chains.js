// Approval chain configuration (Wave 2).
// One chain per (department|default, resource_type). No chain = legacy single-step.
// Writes: admin/ceo only. Reads: any authenticated member.
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { validateLevels, CHAINABLE_RESOURCES } from '../lib/approval.js';
import { requireFeature } from '../lib/entitlements.js';
import { errorBody } from '../lib/error-body.js';
import { intParam } from '../lib/params.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

router.get('/', async (req, res) => {
  const db = getDb();
  const { resource_type } = req.query;
  const where = ['c.tenant_id = $1'];
  const params = [req.user.tenant_id];
  let i = 2;
  if (resource_type) { where.push(`c.resource_type = $${i++}`); params.push(resource_type); }
  res.json(await db.prepare(
    `SELECT c.*, d.code AS department_code, d.name_vi AS department_name
     FROM approval_chains c LEFT JOIN departments d ON d.id = c.department_id
     WHERE ${where.join(' AND ')} ORDER BY c.resource_type, c.department_id NULLS FIRST`
  ).allAsync(...params));
});

router.post('/', requireRole('admin', 'ceo'), requireFeature('chains'), async (req, res) => {
  const db = getDb();
  const { department_id = null, resource_type, levels } = req.body || {};
  if (!CHAINABLE_RESOURCES.includes(resource_type)) {
    return res.status(400).json({ error: `resource_type must be one of: ${CHAINABLE_RESOURCES.join(', ')}` });
  }
  const v = validateLevels(levels);
  if (!v.ok) return res.status(400).json({ error: v.error });
  // Audit M7: role của cấp phải qua được gate của route duyệt tương ứng —
  // cấu hình role không có quyền duyệt (vd TECHNICAL cho submittal) làm vòng
  // kẹt vĩnh viễn. Ánh xạ tài nguyên -> (module, action) của gate thật.
  {
    const { PERMISSION_MATRIX, FULL_ACCESS_ROLES } = await import('../lib/permissions.js');
    const GATE = {
      submittal: ['shop', 'approve'], shop_drawing: ['shop', 'approve'],
      material_request: ['material', 'approve'], purchase_order: ['material', 'approve'],
      material_submittal: ['shop', 'approve'],
      ncr: ['issue', 'write'], hse_incident: ['issue', 'write'],
    };
    const gate = GATE[resource_type];
    if (gate) {
      const [mod, act] = gate;
      for (const lv of levels) {
        const role = String(lv.role).trim().toUpperCase();
        if (FULL_ACCESS_ROLES.includes(role)) continue;
        const scope = PERMISSION_MATRIX[role]?.[mod]?.[act];
        if (scope === false || scope === undefined) {
          return res.status(422).json({
            error: `Cấp ${lv.level}: vai trò ${role} không có quyền duyệt ${resource_type} (${mod}.${act}) — vòng duyệt sẽ kẹt`,
            code: 'CHAIN_ROLE_CANNOT_APPROVE',
          });
        }
      }
    }
  }
  let departmentId = null;
  if (department_id != null && department_id !== '') {
    try {
      departmentId = intParam(department_id, { name: 'department_id' });
    } catch (e) {
      return res.status(e.status || 400).json(errorBody(e));
    }
  }
  if (departmentId != null) {
    const dept = await db.prepare('SELECT id FROM departments WHERE id = ? AND tenant_id = ?').getAsync(departmentId, req.user.tenant_id);
    if (!dept) return res.status(404).json({ error: 'Department not found' });
  }
  try {
    const result = await withAudit(req, {
      action: 'CONFIG', resourceType: 'approval_chain',
      context: { department_id: departmentId, resource_type },
      after: { department_id: departmentId, resource_type, levels },
      note: `Cấu hình chain ${resource_type} (${departmentId ? 'dept #' + departmentId : 'default'})`,
    }, async (client) => {
      // Một câu upsert thay check-then-insert: hai request cùng tạo chain mặc
      // định/phòng ban đua nhau sẽ không còn rơi xuống 23505. Hai partial
      // unique index (0001) tách nhánh NULL/không-NULL nên phải nêu đúng
      // predicate của index đích trong ON CONFLICT.
      const sql = departmentId != null
        ? `INSERT INTO approval_chains (tenant_id, department_id, resource_type, levels)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, department_id, resource_type) WHERE department_id IS NOT NULL
           DO UPDATE SET levels = EXCLUDED.levels RETURNING *`
        : `INSERT INTO approval_chains (tenant_id, department_id, resource_type, levels)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, resource_type) WHERE department_id IS NULL
           DO UPDATE SET levels = EXCLUDED.levels RETURNING *`;
      const r = await client.query(sql, [req.user.tenant_id, departmentId, resource_type, JSON.stringify(levels)]);
      return r.rows[0];
    });
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.delete('/:id', requireRole('admin', 'ceo'), requireFeature('chains'), async (req, res) => {
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });
  const old = await db.prepare('SELECT * FROM approval_chains WHERE id = ? AND tenant_id = ?').getAsync(id, req.user.tenant_id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  try {
    await withAudit(req, {
      action: 'CONFIG', resourceType: 'approval_chain', resourceId: id,
      before: old, after: null,
      note: `Xóa chain ${old.resource_type} (về legacy single-step)`,
    }, async (client) => {
      await client.query(`DELETE FROM approval_chains WHERE id = $1`, [id]);
      return { ok: true };
    });
    res.json({ ok: true });
  } catch (e) {
    // Lưới an toàn cho DB chưa áp 9999bt: FK cũ (NO ACTION) chặn xoá chain còn
    // instance tham chiếu. Sau migration, FK là ON DELETE SET NULL nên không tới đây.
    if (String(e.code) === '23503') {
      return res.status(409).json({ error: 'Chain đang được dùng bởi lần duyệt chưa xong', code: 'CHAIN_IN_USE' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
