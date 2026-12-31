// Object Explorer API — đọc tenant-scoped theo registry
// (backend/src/lib/entity-registry.js). Route này CHỈ đọc.
//
// Nối dây còn thiếu (việc của parent, file này không tự sửa):
//   1. Mount router tại /api/entities trong src/index.js.
//   2. Thêm pattern cho /api/entities vào ROUTE_MODULE_MAP trong
//      lib/permission-middleware.js — middleware fail-closed: chưa có
//      pattern thì mọi role không phải admin/CEO bị 403 `no permission
//      rule` dù router có dùng permissionMiddleware. Admin/CEO (theo
//      is_ceo) bypass ở middleware nên vẫn qua được trước khi thêm.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { errorBody } from '../lib/error-body.js';
import { ENTITIES, ENTITY_BY_CODE } from '../lib/entity-registry.js';
import { checkProjectAccess } from '../lib/project-access.js';

// Phạm vi dự án (vòng 5 §8): tenant-only chưa đủ — PM không phải thành viên
// vẫn đọc được dự án khác. null = toàn tenant (admin/CEO); mảng id = chỉ các
// dự án user được vào (pm được tính qua pm_user_id như checkProjectAccess).
async function accessibleProjectIds(db, user) {
  if (user.role === 'admin' || user.is_ceo) return null;
  const conds = ['EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = projects.id AND m.user_id = ?)'];
  const params = [user.tenant_id, user.id];
  if (user.role === 'pm') { conds[0] = `(projects.pm_user_id = ? OR ${conds[0]})`; params.push(user.id); }
  const rows = await db.prepare(
    `SELECT id FROM projects WHERE tenant_id = ? AND (${conds[0]})`,
  ).allAsync(...params);
  return rows.map((r) => Number(r.id));
}

async function assertProjectGate(req, res, projectId) {
  if (projectId == null) return true;
  if (!(await checkProjectAccess(req.user, projectId))) {
    res.status(404).json({ error: 'Project not found' });
    return false;
  }
  return true;
}

async function rowProjectId(db, entity, row) {
  if (!row) return null;
  if (entity.projectFilter === 'self') return Number(row.id);
  if (entity.projectFilter === 'viaContract') {
    const r = await db.prepare('SELECT project_id AS pid FROM contracts WHERE id = ?').getAsync(row.contract_id);
    return r?.pid != null ? Number(r.pid) : null;
  }
  if (entity.projectFilter === 'viaInvoice') {
    const r = await db.prepare(
      'SELECT _c.project_id AS pid FROM invoices _i JOIN contracts _c ON _c.id = _i.contract_id WHERE _i.id = ?',
    ).getAsync(row.invoice_id);
    return r?.pid != null ? Number(r.pid) : null;
  }
  return row.project_id != null ? Number(row.project_id) : null;
}

const router = Router({ mergeParams: true });
router.use(requireAuth, permissionMiddleware);

const IDENT = /^[a-z_][a-z0-9_]*$/;
const NULL_BUCKET = '__null__';
const SAMPLE_LIMIT = 5;
const FACET_BUCKET_LIMIT = 30;

function ident(name) {
  if (!IDENT.test(String(name))) throw new Error(`Invalid registry identifier: ${name}`);
  return String(name);
}

function publicLink(link) {
  return {
    fk: link.fk,
    toEntity: link.toEntity,
    labelKey: link.labelKey || null,
    label: link.labelEn,
    labelEn: link.labelEn,
    labelVi: link.labelVi,
  };
}

function entityOr404(req, res) {
  const entity = ENTITY_BY_CODE[String(req.params.type || '')];
  if (!entity) {
    res.status(404).json({ error: 'Unknown entity type' });
    return null;
  }
  return entity;
}

// null = không lọc; undefined = đã trả 400 (caller phải dừng).
function parseProjectId(req, res) {
  const raw = req.query.project_id;
  if (raw == null || raw === '') return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    res.status(400).json({ error: 'project_id must be a positive integer' });
    return undefined;
  }
  return value;
}

function parseEntityId(req, res) {
  const value = Number(req.params.id);
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2147483647) {
    res.status(404).json({ error: 'Not found' });
    return null;
  }
  return value;
}

// Tenant scope theo từng bảng (xem chú thích trong entity-registry.js):
// không phải bảng nào cũng có tenant_id nên không ép một mẫu duy nhất.
function tenantClause(entity, params, tenantId) {
  params.push(tenantId);
  switch (entity.tenantScope) {
    case 'direct':
      return 'e.tenant_id = ?';
    case 'project':
      return 'EXISTS (SELECT 1 FROM projects _p WHERE _p.id = e.project_id AND _p.tenant_id = ?)';
    case 'contract':
      return 'EXISTS (SELECT 1 FROM contracts _c'
        + ' JOIN projects _p ON _p.id = _c.project_id'
        + ' WHERE _c.id = e.contract_id AND _p.tenant_id = ?)';
    case 'payment':
      return 'EXISTS (SELECT 1 FROM invoices _i'
        + ' JOIN contracts _c ON _c.id = _i.contract_id'
        + ' JOIN projects _p ON _p.id = _c.project_id'
        + ' WHERE _i.id = e.invoice_id AND _p.tenant_id = ?)';
    default:
      throw new Error(`Unknown tenantScope: ${entity.tenantScope}`);
  }
}

function projectClause(entity, projectId, params) {
  if (projectId == null) return null;
  params.push(projectId);
  switch (entity.projectFilter) {
    case 'self':
      return 'e.id = ?';
    case 'viaContract':
      return 'EXISTS (SELECT 1 FROM contracts _c WHERE _c.id = e.contract_id AND _c.project_id = ?)';
    case 'viaInvoice':
      return 'EXISTS (SELECT 1 FROM invoices _i'
        + ' JOIN contracts _c ON _c.id = _i.contract_id'
        + ' WHERE _i.id = e.invoice_id AND _c.project_id = ?)';
    default:
      return 'e.project_id = ?';
  }
}

function baseWhere(entity, tenantId, projectId, accessIds = null) {
  const params = [];
  const where = [tenantClause(entity, params, tenantId)];
  const project = projectClause(entity, projectId, params);
  if (project) where.push(project);
  else if (accessIds !== null) {
    params.push(accessIds);
    if (entity.projectFilter === 'self') where.push('e.id = ANY(?)');
    else if (entity.projectFilter === 'viaContract') {
      where.push('EXISTS (SELECT 1 FROM contracts _c WHERE _c.id = e.contract_id AND _c.project_id = ANY(?))');
    } else if (entity.projectFilter === 'viaInvoice') {
      where.push('EXISTS (SELECT 1 FROM invoices _i JOIN contracts _c ON _c.id = _i.contract_id WHERE _i.id = e.invoice_id AND _c.project_id = ANY(?))');
    } else where.push('e.project_id = ANY(?)');
  }
  return { where, params };
}

function fromClause(entity) {
  return `FROM ${ident(entity.table)} e`;
}

async function fetchRow(db, entity, id, tenantId) {
  const { where, params } = baseWhere(entity, tenantId, null);
  return db.prepare(`SELECT e.* ${fromClause(entity)} WHERE ${where.join(' AND ')} AND e.id = ?`)
    .getAsync(...params, id);
}

// Trả chuỗi lỗi (để route trả 400) hoặc null khi hợp lệ.
function applyFacetFilters(entity, query, where, params) {
  for (const column of entity.facets) {
    if (!(column in query)) continue;
    const raw = String(query[column] ?? '').trim();
    if (raw === '') continue;
    const col = ident(column);
    if (raw === NULL_BUCKET) {
      where.push(`e.${col} IS NULL`);
      continue;
    }
    const numeric = column === 'project_id' || column.endsWith('_id');
    if (numeric && !/^\d+$/.test(raw)) {
      return `${column} must be a positive integer`;
    }
    where.push(`e.${col} = ?`);
    params.push(numeric ? Number(raw) : raw);
  }
  return null;
}

function applySearch(entity, query, where, params) {
  const search = String(query.q || '').trim().slice(0, 200);
  if (!search || !entity.searchable.length) return;
  const pattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
  where.push(`(${entity.searchable.map((column) => `CAST(e.${ident(column)} AS text) ILIKE ?`).join(' OR ')})`);
  for (const _column of entity.searchable) params.push(pattern);
}

function titleString(entity, row) {
  const raw = row?.[entity.titleColumn] ?? (entity.subtitleColumn ? row?.[entity.subtitleColumn] : null);
  if (raw == null || raw === '') return `#${row?.id}`;
  if (raw instanceof Date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${raw.getFullYear()}-${pad(raw.getMonth() + 1)}-${pad(raw.getDate())}`;
  }
  return String(raw);
}

function sampleOf(entity, row) {
  return { id: row.id, title: titleString(entity, row) };
}

router.get('/', async (req, res) => {
  try {
    res.json({
      entities: ENTITIES.map((entity) => ({
        code: entity.code,
        titleColumn: entity.titleColumn,
        subtitleColumn: entity.subtitleColumn || null,
        labelEn: entity.labelEn,
        labelVi: entity.labelVi,
        group: entity.group,
        groupVi: entity.groupVi,
        facets: [...entity.facets],
        links: entity.links.map(publicLink),
      })),
    });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Phải đăng ký TRƯỚC /:type/:id — nếu không `facets` bị nuốt thành :id.
router.get('/:type/facets', async (req, res) => {
  try {
    const entity = entityOr404(req, res);
    if (!entity) return;
    const projectId = parseProjectId(req, res);
    if (projectId === undefined) return;
    if (!(await assertProjectGate(req, res, projectId))) return;
    const db = getDb();
    const accessIds = projectId == null ? await accessibleProjectIds(db, req.user) : null;
    const { where, params } = baseWhere(entity, req.user.tenant_id, projectId, accessIds);
    const clause = where.join(' AND ');
    const facets = [];
    for (const column of entity.facets) {
      const col = ident(column);
      const rows = await db.prepare(
        `SELECT e.${col} AS value, count(*)::int AS count ${fromClause(entity)}`
        + ` WHERE ${clause} GROUP BY e.${col}`
        + ` ORDER BY count(*) DESC, e.${col}::text ASC NULLS LAST LIMIT ${FACET_BUCKET_LIMIT}`,
      ).allAsync(...params);
      facets.push({
        column,
        buckets: rows.map((row) => ({
          value: row.value === null ? NULL_BUCKET : row.value,
          count: Number(row.count) || 0,
        })),
      });
    }
    res.json(facets);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/:type', async (req, res) => {
  try {
    const entity = entityOr404(req, res);
    if (!entity) return;
    const projectId = parseProjectId(req, res);
    if (projectId === undefined) return;
    if (!(await assertProjectGate(req, res, projectId))) return;
    const accessIds = projectId == null ? await accessibleProjectIds(getDb(), req.user) : null;
    const { where, params } = baseWhere(entity, req.user.tenant_id, projectId, accessIds);
    const facetError = applyFacetFilters(entity, req.query, where, params);
    if (facetError) return res.status(400).json({ error: facetError });
    applySearch(entity, req.query, where, params);
    const clause = where.join(' AND ');
    const db = getDb();
    const { limit, offset } = readPage(req.query, { defaultLimit: 25, maxLimit: 100 });
    const total = Number((await db.prepare(
      `SELECT count(*)::int AS total ${fromClause(entity)} WHERE ${clause}`,
    ).getAsync(...params)).total);
    const rows = await db.prepare(
      `SELECT e.* ${fromClause(entity)} WHERE ${clause} ORDER BY e.id DESC LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total);
    res.json(rows);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/:type/:id/history', async (req, res) => {
  try {
    const entity = entityOr404(req, res);
    if (!entity) return;
    const id = parseEntityId(req, res);
    if (id == null) return;
    const db = getDb();
    const existing = await fetchRow(db, entity, id, req.user.tenant_id);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    if (!(await assertProjectGate(req, res, await rowProjectId(db, entity, existing)))) return;
    if (!entity.auditResourceTypes.length) return res.json([]);
    const placeholders = entity.auditResourceTypes.map(() => '?').join(', ');
    const rows = await db.prepare(
      'SELECT id, tenant_id, user_id, user_name, action, resource_type, resource_id,'
      + ' actor_role, note, context, before, after, field_changes, created_at,'
      + ' created_at AS recorded_at'
      + ` FROM audit_log WHERE tenant_id = ? AND resource_id = ? AND resource_type IN (${placeholders})`
      + ' ORDER BY created_at DESC, id DESC LIMIT 50',
    ).allAsync(req.user.tenant_id, id, ...entity.auditResourceTypes);
    res.json(rows);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/:type/:id', async (req, res) => {
  try {
    const entity = entityOr404(req, res);
    if (!entity) return;
    const id = parseEntityId(req, res);
    if (id == null) return;
    const db = getDb();
    const tenantId = req.user.tenant_id;
    const row = await fetchRow(db, entity, id, tenantId);
    if (!row) return res.status(404).json({ error: 'Not found' });
    if (!(await assertProjectGate(req, res, await rowProjectId(db, entity, row)))) return;
    const accessIds = await accessibleProjectIds(db, req.user);

    const links = [];

    // Chiều đi: FK trên chính entity này trỏ tới entity đích.
    for (const link of entity.links) {
      const target = ENTITY_BY_CODE[link.toEntity];
      const fkValue = row[link.fk];
      let total = 0;
      let sample = [];
      if (target && fkValue != null && Number(fkValue) > 0) {
        const targetRow = await fetchRow(db, target, Number(fkValue), tenantId);
        if (targetRow) {
          total = 1;
          sample = [sampleOf(target, targetRow)];
        }
      }
      links.push({
        ...publicLink(link),
        toEntity: link.toEntity,
        direction: 'outgoing',
        total,
        sample,
      });
    }

    // Chiều ngược: entity khác có FK trỏ về entity này (quét registry).
    for (const other of ENTITIES) {
      if (other.code === entity.code) continue;
      for (const link of other.links) {
        if (link.toEntity !== entity.code) continue;
        const { where, params } = baseWhere(other, tenantId, null, accessIds);
        where.push(`e.${ident(link.fk)} = ?`);
        params.push(id);
        const clause = where.join(' AND ');
        const total = Number((await db.prepare(
          `SELECT count(*)::int AS total ${fromClause(other)} WHERE ${clause}`,
        ).getAsync(...params)).total);
        const sampleRows = total > 0
          ? await db.prepare(
            `SELECT e.* ${fromClause(other)} WHERE ${clause} ORDER BY e.id DESC LIMIT ${SAMPLE_LIMIT}`,
          ).allAsync(...params)
          : [];
        links.push({
          ...publicLink(link),
          toEntity: other.code,
          label: other.labelEn,
          labelEn: other.labelEn,
          labelVi: other.labelVi,
          labelKey: null,
          direction: 'incoming',
          total,
          sample: sampleRows.map((sampleRow) => sampleOf(other, sampleRow)),
        });
      }
    }

    res.json({ entity: row, links });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
