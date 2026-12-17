// Lineage graph (file -> ingest rows -> audit) for one upload or one entity.
//
// Parent mounts this router at /api/lineage. Like upload.js it runs behind
// requireAuth + permissionMiddleware; NOTE: /api/lineage/* has no entry in
// lib/permission-middleware.js ROUTE_MODULE_MAP yet, so non-admin/CEO roles
// get 403 fail-closed until the parent adds one (e.g. file_upload or audit
// read). Tenant isolation is explicit on every query (tenant_id, or the
// owning project's tenant for legacy tables without a tenant_id column);
// every SQL identifier comes from the local allowlist maps below.

import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { canAccessUpload } from '../lib/upload-access.js';
import { errorBody } from '../lib/error-body.js';
import { resolveRecordProvenance } from '../lib/provenance.js';

const MAX_NODES = 80;
const SAMPLE_PER_TABLE = 8;
const SIBLING_LIMIT = 8;
const AUDIT_LIMIT = 20;

// Verified ingest targets carrying upload_id (grep upload_id in
// services/ingest/*.js + drizzle): titleSql is an allowlisted constant per
// table, alias `t`; tenant scope is the owning project's tenant.
export const TARGETS = Object.freeze([
  {
    table: 'construction_schedule_items', entityType: 'construction_schedule_item',
    label: 'Construction schedule items',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.name_vi,''), NULLIF(t.name_en,''))",
  },
  {
    table: 'shop_drawings', entityType: 'shop_drawing', label: 'Shop drawings',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.drawing_code,''), NULLIF(t.name_vi,''), NULLIF(t.name_en,''))",
  },
  {
    table: 'materials', entityType: 'material', label: 'Materials',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.material_code,''), NULLIF(t.name_vi,''), NULLIF(t.name_en,''))",
  },
  {
    table: 'generic_sheets', entityType: 'generic_sheet', label: 'Generic sheets',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.source_sheet,''), NULLIF(t.col_1,''), CASE WHEN t.ordinal IS NULL THEN NULL ELSE '#' || t.ordinal::text END)",
  },
  {
    table: 'ar_contracts', entityType: 'ar_contract', label: 'AR contracts',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.project_name,''), NULLIF(t.client_name,''))",
  },
  {
    table: 'submittals', entityType: 'submittal', label: 'Submittals',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.code,''), NULLIF(t.title_vi,''), NULLIF(t.title_en,''))",
  },
  {
    table: 'ar_lines', entityType: 'ar_line', label: 'AR lines',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.label,''), NULLIF(t.ref_no,''), NULLIF(t.kind,''))",
  },
]);
const targetByTable = (table) => TARGETS.find((t) => t.table === table);

// Entity type -> table resolution for /by-entity. tenantMode picks the
// tenant predicate (direct tenant_id, owning project, payment chain, or the
// nullable-project generic_sheets whose upload's tenant also scopes it).
const ingestTitle = (table) => targetByTable(table)?.titleSql;
export const ENTITY_TYPES = Object.freeze({
  submittal: {
    table: 'submittals', entityType: 'submittal', tenantMode: 'direct',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.code,''), NULLIF(t.title_vi,''), NULLIF(t.title_en,''))",
    auditTypes: ['submittal'],
  },
  activity: {
    table: 'activities', entityType: 'activity', tenantMode: 'direct',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.code,''), NULLIF(t.name_vi,''))",
    auditTypes: ['activity'],
  },
  purchase_order: {
    table: 'purchase_orders', entityType: 'purchase_order', tenantMode: 'direct',
    titleSql: "COALESCE(NULLIF(t.code,''), '#' || t.id::text)",
    auditTypes: ['purchase_order'],
  },
  payment_request: {
    table: 'payment_requests', entityType: 'payment_request', tenantMode: 'paymentRequest',
    titleSql: "COALESCE(NULLIF(t.request_no,''), '#' || t.id::text)",
    auditTypes: ['payment_request'],
  },
  issue: {
    table: 'issues', entityType: 'issue', tenantMode: 'direct',
    titleSql: "COALESCE(NULLIF(t.title,''), '#' || t.id::text)",
    auditTypes: ['issue'],
  },
  ncr: {
    table: 'ncrs', entityType: 'ncr', tenantMode: 'direct',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.code,''), NULLIF(t.title_vi,''))",
    auditTypes: ['ncr'],
  },
  daily_report: {
    table: 'daily_reports', entityType: 'daily_report', tenantMode: 'project',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.source_sheet_name,''), t.report_date::text)",
    auditTypes: ['daily_report'],
  },
  boq_item: {
    table: 'boq_items', entityType: 'boq_item', tenantMode: 'direct',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.code,''), NULLIF(t.description_vi,''))",
    auditTypes: ['boq_item'],
  },
  generic_sheet: {
    table: 'generic_sheets', entityType: 'generic_sheet', tenantMode: 'genericSheet',
    titleSql: ingestTitle('generic_sheets'),
    auditTypes: ['generic_sheet'],
  },
  // Aliases for the legacy ingest rows, so a row shown in a by-upload graph
  // resolves back through /by-entity with its file link intact.
  construction_schedule_item: {
    table: 'construction_schedule_items', entityType: 'construction_schedule_item', tenantMode: 'project',
    titleSql: ingestTitle('construction_schedule_items'),
    auditTypes: ['schedule_item', 'construction_schedule_items'],
  },
  shop_drawing: {
    table: 'shop_drawings', entityType: 'shop_drawing', tenantMode: 'project',
    titleSql: ingestTitle('shop_drawings'),
    auditTypes: ['shop_drawing'],
  },
  material: {
    table: 'materials', entityType: 'material', tenantMode: 'project',
    titleSql: ingestTitle('materials'),
    auditTypes: ['material'],
  },
  schedule_item: {
    table: 'construction_schedule_items', entityType: 'construction_schedule_item', tenantMode: 'project',
    titleSql: ingestTitle('construction_schedule_items'),
    auditTypes: ['schedule_item', 'construction_schedule_items'],
  },
  material_submittal_v2: {
    table: 'submittals', entityType: 'submittal', tenantMode: 'direct',
    titleSql: "CONCAT_WS(' · ', NULLIF(t.code,''), NULLIF(t.title_vi,''), NULLIF(t.title_en,''))",
    auditTypes: ['submittal'],
  },
  ar_contract: {
    table: 'ar_contracts', entityType: 'ar_contract', tenantMode: 'project',
    titleSql: ingestTitle('ar_contracts'),
    auditTypes: ['ar_contract'],
  },
  ar_line: {
    table: 'ar_lines', entityType: 'ar_line', tenantMode: 'project',
    titleSql: ingestTitle('ar_lines'),
    auditTypes: ['ar_line'],
  },
});

const posInt = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const cleanTitle = (title, id) => {
  const s = String(title ?? '').replace(/\s+/g, ' ').trim();
  return s || `#${id}`;
};

// Minimal graph accumulator enforcing the node cap and edge integrity
// (an edge is kept only when both endpoints survived truncation).
function makeGraph() {
  const nodes = [];
  const edges = [];
  const seenNode = new Set();
  const seenEdge = new Set();
  let truncated = false;
  return {
    get truncated() { return truncated; },
    addNode(node) {
      if (seenNode.has(node.id)) return true;
      if (nodes.length >= MAX_NODES) { truncated = true; return false; }
      seenNode.add(node.id);
      nodes.push(node);
      return true;
    },
    addEdge(source, target) {
      if (!seenNode.has(source) || !seenNode.has(target)) return;
      const key = `${source}->${target}`;
      if (seenEdge.has(key)) return;
      seenEdge.add(key);
      edges.push({ source, target });
    },
    build(extra = {}) { return { nodes, edges, truncated, ...extra }; },
  };
}

async function tableColumns(db, table) {
  const rows = await db.prepare(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ?",
  ).allAsync(table);
  return new Set(rows.map((r) => r.column_name));
}

// Targets that actually carry upload_id in this DB (probe once per request).
async function presentTargets(db) {
  const rows = await db.prepare(
    "SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'upload_id' AND table_name = ANY(?::text[])",
  ).allAsync(TARGETS.map((t) => t.table));
  const present = new Set(rows.map((r) => r.table_name));
  return TARGETS.filter((t) => present.has(t.table));
}

async function loadUploadFile(db, tenantId, uploadId) {
  return db.prepare(
    'SELECT id, project_id, original_filename, relative_path, file_hash, status, expected_doc_type, created_at FROM file_uploads WHERE id = ? AND tenant_id = ?',
  ).getAsync(uploadId, tenantId);
}
const fileNodeOf = (f) => ({
  id: `file:${f.id}`, kind: 'file', label: f.original_filename,
  status: f.status, doc_type: f.expected_doc_type, project_id: f.project_id ?? null,
  file_hash: f.file_hash ?? null, created_at: f.created_at ?? null,
});
const fileSummaryOf = (f) => (f ? {
  id: f.id, original_filename: f.original_filename, relative_path: f.relative_path ?? null,
  file_hash: f.file_hash ?? null, status: f.status,
  doc_type: f.expected_doc_type, project_id: f.project_id ?? null, created_at: f.created_at ?? null,
} : null);

// Tenant-scoped ingest rows for one upload in one target table: the owning
// project's tenant scopes the row (legacy targets have no tenant_id column);
// a NULL project_id is still scoped by the already tenant-checked upload.
async function targetRows(db, target, tenantId, uploadId, { projectId = null, limit = SAMPLE_PER_TABLE, excludeId = null } = {}) {
  const params = [tenantId, uploadId];
  let sql = `FROM ${target.table} t LEFT JOIN projects p ON p.id = t.project_id
             WHERE (p.tenant_id = ? OR t.project_id IS NULL) AND t.upload_id = ?`;
  if (projectId != null) { sql += ' AND t.project_id = ?'; params.push(projectId); }
  if (excludeId != null) { sql += ' AND t.id <> ?'; params.push(excludeId); }
  const [countRow, rows] = await Promise.all([
    db.prepare(`SELECT COUNT(*)::int AS c ${sql}`).getAsync(...params),
    db.prepare(`SELECT t.id, ${target.titleSql} AS title ${sql} ORDER BY t.id ASC LIMIT ${limit}`).allAsync(...params),
  ]);
  return { count: countRow?.c ?? rows.length, rows };
}

function auditNodeOf(r, graph) {
  const label = [r.action, r.resource_type].filter(Boolean).join(' ') || `audit ${r.id}`;
  return graph.addNode({
    id: `audit:${r.id}`, kind: 'audit', label,
    action: r.action ?? null, resource_type: r.resource_type ?? null,
    resource_id: r.resource_id ?? null, at: r.created_at ?? null,
  }) ? `audit:${r.id}` : null;
}

/**
 * Graph for one upload: file -> table groups -> sampled rows, plus audit
 * nodes linked from the file. Returns null when the upload is not visible
 * to the tenant (or contradicts ?project_id=).
 */
export async function buildUploadGraph(db, tenantId, uploadId, { projectId = null } = {}) {
  const uid = posInt(uploadId);
  const tenant = posInt(tenantId);
  if (uid == null || tenant == null) return null;
  const file = await loadUploadFile(db, tenant, uid);
  if (!file) return null;
  if (projectId != null && file.project_id != null && Number(file.project_id) !== Number(projectId)) return null;

  const graph = makeGraph();
  const fileNode = fileNodeOf(file);
  graph.addNode(fileNode);

  for (const target of await presentTargets(db)) {
    const { count, rows } = await targetRows(db, target, tenant, uid, { projectId });
    if (!count) continue;
    const tableId = `table:${target.table}`;
    if (!graph.addNode({
      id: tableId, kind: 'table', label: target.label, table: target.table,
      entityType: target.entityType, count,
    })) break;
    graph.addEdge(fileNode.id, tableId);
    for (const row of rows) {
      const rowId = `row:${target.table}:${row.id}`;
      const title = cleanTitle(row.title, row.id);
      if (graph.addNode({
        id: rowId, kind: 'row', label: title, title,
        entityType: target.entityType, table: target.table, rowId: row.id,
      })) {
        graph.addEdge(tableId, rowId);
      }
    }
  }

  // AP (`sp_ap.js`) records `upload #<id>` inside `payment_requests.notes` rather
  // than a dedicated `upload_id` column; surface those rows in upload lineage too.
  const prParams = [tenant, `upload #${uid}($|[^0-9])`];
  let prWhere = `FROM payment_requests pr
    JOIN invoices i ON i.id = pr.invoice_id
    JOIN contracts c ON c.id = i.contract_id
    JOIN projects p ON p.id = c.project_id
    WHERE p.tenant_id = ? AND pr.notes ~* ?`;
  if (projectId != null) { prWhere += ' AND c.project_id = ?'; prParams.push(projectId); }
  const [prCountRow, prRows] = await Promise.all([
    db.prepare(`SELECT COUNT(*)::int AS c ${prWhere}`).getAsync(...prParams),
    db.prepare(`SELECT pr.id, COALESCE(NULLIF(pr.request_no,''), '#' || pr.id::text) AS title ${prWhere} ORDER BY pr.id ASC LIMIT ${SAMPLE_PER_TABLE}`).allAsync(...prParams),
  ]);
  const prCount = prCountRow?.c ?? prRows.length;
  if (prCount > 0) {
    const tableId = 'table:payment_requests';
    if (graph.addNode({
      id: tableId, kind: 'table', label: 'Payment requests', table: 'payment_requests',
      entityType: 'payment_request', count: prCount,
    })) {
      graph.addEdge(fileNode.id, tableId);
      for (const row of prRows) {
        const rowId = `row:payment_requests:${row.id}`;
        const title = cleanTitle(row.title, row.id);
        if (graph.addNode({
          id: rowId, kind: 'row', label: title, title,
          entityType: 'payment_request', table: 'payment_requests', rowId: row.id,
        })) {
          graph.addEdge(tableId, rowId);
        }
      }
    }
  }

  const audits = await db.prepare(
    `SELECT id, action, resource_type, resource_id, created_at FROM audit_log
      WHERE tenant_id = ? AND (context->>'upload_id' = ? OR (resource_type = 'file_upload' AND resource_id = ?))
      ORDER BY created_at DESC, id DESC LIMIT ${AUDIT_LIMIT}`,
  ).allAsync(tenant, String(uid), uid);
  for (const r of audits) {
    const auditId = auditNodeOf(r, graph);
    if (auditId) graph.addEdge(fileNode.id, auditId);
  }

  return graph.build({ file: fileSummaryOf(file) });
}

function entityFromWhere(def, tenantId, id) {
  switch (def.tenantMode) {
    case 'direct':
      return { from: `FROM ${def.table} t`, where: 't.tenant_id = ? AND t.id = ?', params: [tenantId, id] };
    case 'project':
      return { from: `FROM ${def.table} t JOIN projects p ON p.id = t.project_id`, where: 'p.tenant_id = ? AND t.id = ?', params: [tenantId, id] };
    case 'genericSheet':
      return {
        from: `FROM ${def.table} t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN file_uploads f ON f.id = t.upload_id`,
        where: '(p.tenant_id = ? OR f.tenant_id = ?) AND t.id = ?',
        params: [tenantId, tenantId, id],
      };
    case 'paymentRequest':
      return {
        from: `FROM ${def.table} t`,
        where: `EXISTS (SELECT 1 FROM invoices i JOIN contracts c ON c.id = i.contract_id JOIN projects p ON p.id = c.project_id WHERE i.id = t.invoice_id AND p.tenant_id = ?) AND t.id = ?`,
        params: [tenantId, id],
      };
    default:
      return null;
  }
}

/**
 * Graph for one entity: the row, its source file (when the row carries
 * upload_id) with sibling rows from the same upload, and audit history.
 * Returns null for an unknown type or a row not visible to the tenant.
 */
export async function buildEntityGraph(db, tenantId, type, id) {
  const def = ENTITY_TYPES[String(type ?? '').trim().toLowerCase()];
  const rid = posInt(id);
  const tenant = posInt(tenantId);
  if (!def || rid == null || tenant == null) return null;

  const cols = await tableColumns(db, def.table);
  const uploadExpr = cols.has('upload_id') ? 't.upload_id' : 'NULL::integer';
  const projectExpr = cols.has('project_id') ? 't.project_id' : 'NULL::integer';
  const loc = entityFromWhere(def, tenant, rid);
  if (!loc) return null;
  const row = await db.prepare(
    `SELECT t.id, ${def.titleSql} AS title, ${uploadExpr} AS upload_id, ${projectExpr} AS project_id ${loc.from} WHERE ${loc.where}`,
  ).getAsync(...loc.params);
  if (!row) return null;

  const graph = makeGraph();
  const title = cleanTitle(row.title, row.id);
  const rowNodeId = `row:${def.table}:${row.id}`;
  graph.addNode({
    id: rowNodeId, kind: 'row', label: title, title,
    entityType: def.entityType, table: def.table, rowId: row.id,
    project_id: row.project_id ?? null,
  });

  let file = null;
  let uploadId = posInt(row.upload_id);
  if (uploadId == null) {
    try {
      const [prov] = await resolveRecordProvenance(db, tenant, [{
        resource_type: def.entityType,
        resource_id: rid,
        project_id: row.project_id ?? null,
      }]);
      uploadId = posInt(prov?.source_file?.upload_id);
    } catch { /* fall back cleanly if indirect lookup fails */ }
  }
  if (uploadId != null) {
    file = await loadUploadFile(db, tenant, uploadId);
    if (file) {
      const fileNode = fileNodeOf(file);
      graph.addNode(fileNode);
      graph.addEdge(fileNode.id, rowNodeId);
      const target = targetByTable(def.table);
      if (target) {
        const { rows } = await targetRows(db, target, tenant, uploadId, {
          limit: SIBLING_LIMIT, excludeId: rid,
        });
        for (const sib of rows) {
          const sibId = `row:${target.table}:${sib.id}`;
          const sibTitle = cleanTitle(sib.title, sib.id);
          if (graph.addNode({
            id: sibId, kind: 'row', label: sibTitle, title: sibTitle,
            entityType: target.entityType, table: target.table, rowId: sib.id,
          })) {
            graph.addEdge(fileNode.id, sibId);
          }
        }
      }
    }
  }

  const audits = await db.prepare(
    `SELECT id, action, resource_type, resource_id, created_at FROM audit_log
      WHERE tenant_id = ? AND resource_id = ? AND resource_type = ANY(?::text[])
      ORDER BY created_at DESC, id DESC LIMIT ${AUDIT_LIMIT}`,
  ).allAsync(tenant, rid, def.auditTypes);
  for (const r of audits) {
    const auditId = auditNodeOf(r, graph);
    if (auditId) graph.addEdge(rowNodeId, auditId);
  }

  return graph.build({
    entity: {
      type: def.entityType, id: row.id, table: def.table, title,
      project_id: row.project_id ?? null, upload_id: uploadId,
    },
    file: fileSummaryOf(file),
  });
}

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

router.get('/by-upload/:uploadId', async (req, res) => {
  try {
    const uploadId = posInt(req.params.uploadId);
    if (uploadId == null) return res.status(400).json({ error: 'uploadId must be a positive integer' });
    let projectId = null;
    if (req.query.project_id != null && req.query.project_id !== '') {
      projectId = posInt(req.query.project_id);
      if (projectId == null) return res.status(400).json({ error: 'project_id must be a positive integer' });
    }
    const upload = await getDb().prepare(
      'SELECT id, tenant_id, project_id, created_by, expected_doc_type FROM file_uploads WHERE id = ? AND tenant_id = ?',
    ).getAsync(uploadId, req.user.tenant_id);
    if (!upload || !(await canAccessUpload(req.user, upload))) {
      return res.status(404).json({ error: 'Upload not found' });
    }
    const result = await buildUploadGraph(getDb(), req.user.tenant_id, uploadId, { projectId });
    if (!result) return res.status(404).json({ error: 'Upload not found' });
    const fileProjectId = result.file?.project_id ?? projectId;
    if (fileProjectId != null && !(await checkProjectAccess(req.user, fileProjectId))) {
      return res.status(404).json({ error: 'Upload not found' });
    }
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/by-entity', async (req, res) => {
  try {
    const type = String(req.query.type ?? '').trim().toLowerCase();
    const id = posInt(req.query.id);
    if (!type) return res.status(400).json({ error: 'type is required' });
    if (id == null) return res.status(400).json({ error: 'id must be a positive integer' });
    if (!ENTITY_TYPES[type]) return res.status(404).json({ error: 'Unknown entity type' });
    const result = await buildEntityGraph(getDb(), req.user.tenant_id, type, id);
    if (!result) return res.status(404).json({ error: 'Entity not found' });
    let entityProjectId = result.entity?.project_id ?? null;
    if (entityProjectId == null && type === 'payment_request') {
      const chain = await getDb().prepare(
        'SELECT _c.project_id AS pid FROM payment_requests _pr JOIN invoices _i ON _i.id = _pr.invoice_id JOIN contracts _c ON _c.id = _i.contract_id WHERE _pr.id = ?',
      ).getAsync(id);
      entityProjectId = chain?.pid != null ? Number(chain.pid) : null;
    }
    if (entityProjectId != null && !(await checkProjectAccess(req.user, entityProjectId))) {
      return res.status(404).json({ error: 'Entity not found' });
    }
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
