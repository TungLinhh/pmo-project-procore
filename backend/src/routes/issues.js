// Issues routes — list, create, detail

import { Router } from 'express';
import { requireAuth, currentUser } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireResourceProject, checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';
import { intParam, intQuery } from '../lib/params.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use('/:id', requireResourceProject({ table: 'issues' }));
router.use(async (req, res, next) => {
  if (req.path === '/' && req.query.project_id) {
    let projectId;
    try {
      projectId = intQuery(req.query.project_id, { name: 'project_id' });
    } catch (e) {
      return res.status(e.status || 400).json(errorBody(e));
    }
    const allowed = await checkProjectAccess(req.user, projectId);
    if (!allowed) return res.status(404).json({ error: 'Project not found' });
    req.resourceProjectId = projectId;
  }
  next();
});
router.use(permissionMiddleware);

router.get('/', async (req, res) => {
  const db = getDb();
  const { project_id, status } = req.query;
  if (!project_id) return res.status(400).json({ error: 'project_id required' });
  const { limit: lim, offset } = readPage(req.query, { defaultLimit: 25, maxLimit: 500 });
  const where = ['1=1'];
  const params = [];
  let i = 1;
  if (project_id) { where.push(`project_id = $${i++}`); params.push(project_id); }
  if (status) { where.push(`status = $${i++}`); params.push(status); }
  const clause = where.join(' AND ');
  params.push(lim, offset);
  const rows = await db.prepare(`SELECT * FROM issues WHERE ${clause} ORDER BY created_at DESC LIMIT $${i++} OFFSET $${i}`).allAsync(...params);
  const [{ total }] = await db.prepare(`SELECT count(*)::int AS total FROM issues WHERE ${clause}`).allAsync(...params.slice(0, -2));
  withTotal(res, total);
  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });
  // Tên người phụ trách đi cùng sự cố. Trước đây UI tự dò tên trong danh sách
  // người nhận chỉ thị, mà danh sách đó chỉ tải được cho CEO/Admin/PMO — người
  // xem khác thấy "Chưa phân công" dù sự cố có người phụ trách.
  const r = await db.prepare(
    `SELECT i.*, COALESCE(u.name, u.email) AS owner_name
       FROM issues i LEFT JOIN users u ON u.id = i.owner_user_id AND u.tenant_id = i.tenant_id
      WHERE i.id = $1`,
  ).getAsync(id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  res.json(r);
});

// Body id: cùng luật với path id (`intParam`). `Number('abc')` = NaN đi thẳng
// vào câu SQL ⇒ 500; `0`/âm thì FK (hoặc cột integer trơ) nhận rồi mới hỏng.
function parseOptionalId(value, name) {
  if (value === undefined || value === null || value === '') return null;
  return intParam(value, { name });
}

export async function createIssue(req, res) {
  const { project_id, title, body, category, severity, source_resource, source_id, zone_id } = req.body || {};
  if (!title) return res.status(400).json({ error: 'project_id and title required' });
  let projectId, zoneId, sourceId;
  try {
    // Vắng project_id cũng rơi vào đây (intParam báo "thiếu giá trị") để mọi
    // trường hợp id sai đều có cùng mã lỗi thay vì 400 trần không `code`.
    projectId = intParam(project_id, { name: 'project_id' });
    zoneId = parseOptionalId(zone_id, 'zone_id');
    sourceId = parseOptionalId(source_id, 'source_id');
  } catch (e) {
    return res.status(e.status || 400).json(errorBody(e));
  }
  if (!(await checkProjectAccess(req.user, projectId))) {
    return res.status(404).json({ error: 'Project not found' });
  }
  if (zoneId != null) {
    const zone = await getDb().prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?').getAsync(zoneId, projectId);
    if (!zone) return res.status(404).json({ error: 'Zone not found' });
  }
  try {
    const result = await withAudit(req, {
      action: 'CREATE', resourceType: 'issue',
      context: { project_id: projectId, zone_id: zoneId, source_resource, source_id: sourceId },
      after: { project_id: projectId, title, body, category, severity, source_resource, source_id: sourceId, zone_id: zoneId },
      note: `Tạo issue: ${title}`,
    }, async (client) => {
      const ins = await client.query(
        `INSERT INTO issues (tenant_id, project_id, title, body, category, severity, status, source_resource, source_id, zone_id, owner_user_id, created_at)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'NORMAL'), 'OPEN', $7, $8, $9, $10, now()) RETURNING *`,
        [req.user.tenant_id, projectId, title, body, category, severity, source_resource, sourceId, zoneId, req.user.id]
      );
      const r = ins.rows[0];
      // KHÔNG "sửa lại" audit cũ có resource_id = 0/NULL: `withAudit` đã suy
      // resource_id từ dòng INSERT trả về (lib/with-audit.js:resolveResourceId),
      // nên dòng audit của lần tạo này đã trỏ đúng issue. Các dòng 0/NULL là
      // lịch sử cũ không truy được nguồn; gán chúng sang issue mới là viết sai
      // lịch sử (và bỏ qua tenant_id thì còn gán chéo tenant). Truy vấn nào sửa
      // audit_log cũng phải khoá tenant_id và không được nhận resource_id 0/NULL.
      return r;
    });
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
}

router.post('/', createIssue);

export default router;
