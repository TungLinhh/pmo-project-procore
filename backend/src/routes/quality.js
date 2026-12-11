// QA/QC & AT/VS — checklist nghiệm thu, NCR và sự cố an toàn.
//
// Nguyên tắc:
//   - Nghiệm thu đã có ở `routes/qa.js` (OPEN → PASSED/FAILED). Ở đây thêm
//     checklist từng yêu cầu và phiếu NCR sinh từ nghiệm thu FAIL.
//   - NCR không nhảy thẳng OPEN → CLOSED: phải có nguyên nhân gốc và ít nhất
//     một hành động khắc phục đã DONE (route kiểm, không tin UI).
//   - Sự cố AT/VS tách khỏi issue chung: có loại, mức độ, người bị ảnh hưởng
//     (lost_days), hành động khắc phục/phòng ngừa.
//   - Người tạo không tự đóng NCR/sự cố (trừ admin/CEO) — cùng quy tắc bốn mắt
//     đã áp cho khối lượng thi công và duyệt MR.
//   - Mọi ghi qua `withAudit`; đổi trạng thái qua `checkTransition`.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { checkProjectAccess, requireResourceProject } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { checkTransition } from '../lib/transitions.js';
import { errorBody } from '../lib/error-body.js';
import { intParam } from '../lib/params.js';
import { parseDateOnly, toDate, BUSINESS_TODAY_SQL } from '../lib/dates.js';
import {
  startApproval, recordDecision, approvalSummary, cancelApproval, openApproval, clientQ, dbQ,
} from '../lib/approvals.js';

const bad = (res, message, code = 'INVALID_QUALITY_DATA') => res.status(422).json({ error: message, code });
const isAdminOrCeo = (user) => user?.role === 'admin' || Number(user?.is_ceo) === 1;
const escapeLike = (term) => `%${String(term).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const isIsoDate = (value) => parseDateOnly(value) != null;
const asTimestamp = (value) => {
  if (value === null || value === undefined || value === '') return null;
  // `new Date('2026-02-31T10:00:00+07:00')` không ném mà cuộn sang 2026-03-03.
  // Kiểm phần ngày bằng helper ngày dùng chung trước khi tin `Date`.
  if (typeof value === 'string' && toDate(value) === null) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const text = (value, max = 4000) => (value == null ? null : String(value).slice(0, max));
// Id trong body: vắng mặt/rỗng = null (tuỳ chọn); có giá trị mà không phải số
// nguyên dương thì 422 ngay ở biên, không để NaN xuống SQL thành 500.
const bodyInt = (value, name) => {
  if (value == null || value === '') return null;
  try {
    return intParam(value, { name });
  } catch {
    throw Object.assign(new Error(`${name} phải là số nguyên dương`), { status: 422, code: 'INVALID_ID' });
  }
};

async function projectOr404(req, res) {
  const projectId = Number(req.params.id);
  if (!(await checkProjectAccess(req.user, projectId))) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  const project = await getDb().prepare('SELECT id, tenant_id FROM projects WHERE id = ?').getAsync(projectId);
  if (!project || project.tenant_id !== req.user.tenant_id) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  return project;
}

// Đọc một dòng theo id + tenant rồi kiểm quyền dự án. Dùng cho mọi resource
// không nằm trong URL dự án (NCR, sự cố, hành động, dòng checklist).
async function scopedRow(req, res, table, label) {
  if (!/^\d+$/.test(String(req.params.id || '')) || Number(req.params.id) > 2147483647) {
    res.status(404).json({ error: `${label} not found` });
    return null;
  }
  const row = await getDb().prepare(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`)
    .getAsync(Number(req.params.id), req.user.tenant_id);
  if (!row) {
    res.status(404).json({ error: `${label} not found` });
    return null;
  }
  if (row.project_id != null && !(await checkProjectAccess(req.user, row.project_id))) {
    res.status(404).json({ error: `${label} not found` });
    return null;
  }
  return row;
}

async function assertZoneInProject(projectId, zoneId) {
  const parsed = bodyInt(zoneId, 'zone_id');
  if (parsed == null) return null;
  const zone = await getDb().prepare('SELECT id FROM zones WHERE id = ? AND project_id = ?')
    .getAsync(parsed, projectId);
  if (!zone) throw Object.assign(new Error('Zone not found in this project'), { status: 404 });
  return parsed;
}

async function lockEditable(client, table, id, tenantId, { locked = ['CLOSED', 'VOID'], code, message }) {
  const row = (await client.query(
    `SELECT * FROM ${table} WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [id, tenantId],
  )).rows[0];
  if (!row) throw Object.assign(new Error('Record not found'), { status: 404 });
  if (locked.includes(row.status)) throw Object.assign(new Error(message), { status: 409, code });
  return row;
}
const ncrLock = { code: 'NCR_LOCKED', message: 'NCR đã đóng/huỷ' };
const incidentLock = { code: 'INCIDENT_LOCKED', message: 'Sự cố đã đóng/huỷ' };
const inspectionLock = { locked: ['PASSED'], code: 'INSPECTION_LOCKED', message: 'Nghiệm thu đã PASSED, không sửa checklist' };

// ── NCR ─────────────────────────────────────────────────────────────────────
async function ncrDetail(id, tenantId) {
  const db = getDb();
  const header = await db.prepare(
    `SELECT n.*, z.code AS zone_code, q.code AS inspection_code
       FROM ncrs n
       LEFT JOIN zones z ON z.id = n.zone_id
       LEFT JOIN qa_inspections q ON q.id = n.inspection_id
      WHERE n.id = ? AND n.tenant_id = ?`,
  ).getAsync(id, tenantId);
  if (!header) return null;
  header.actions = await db.prepare(
    'SELECT * FROM ncr_actions WHERE ncr_id = ? ORDER BY seq, id',
  ).allAsync(id);
  return header;
}

async function completionGate(client, kind, row) {
  // Trả { ok, code, message } — không ném, để route tự quyết status HTTP.
  if (!String(row.root_cause || '').trim()) {
    return { ok: false, code: 'ROOT_CAUSE_REQUIRED', message: 'Phải ghi nguyên nhân gốc trước khi đóng' };
  }
  if (kind === 'ncr') {
    const done = (await client.query(
      "SELECT count(*)::int AS n FROM ncr_actions WHERE ncr_id = $1 AND status = 'DONE'",
      [row.id],
    )).rows[0];
    if (!Number(done.n)) {
      return { ok: false, code: 'ACTION_REQUIRED', message: 'Phải có ít nhất một hành động khắc phục đã xong' };
    }
  } else if (['HIGH', 'CRITICAL'].includes(row.severity)) {
    const done = (await client.query(
      "SELECT count(*)::int AS n FROM hse_actions WHERE incident_id = $1 AND status = 'DONE'",
      [row.id],
    )).rows[0];
    if (!Number(done.n)) {
      return { ok: false, code: 'ACTION_REQUIRED', message: 'Sự cố mức cao phải có hành động đã xong trước khi đóng' };
    }
  }
  return { ok: true };
}

async function transitionRecord(req, res, { table, resource, label, row, to, rootCause, extra = {} }) {
  const check = checkTransition(resource, row.status, to);
  if (!check.ok) { bad(res, check.error, 'INVALID_TRANSITION'); return null; }
  const reason = String(req.body?.reason || '').trim();
  if (to === 'VOID' && !reason) { bad(res, 'Huỷ cần lý do', 'REASON_REQUIRED'); return null; }
  const sets = ['status = $1'];
  const params = [to];
  if (to === 'CLOSED') {
    params.push(req.user.id);
    sets.push(`closed_by = $${params.length}`, 'closed_at = now()');
    if (rootCause != null) {
      params.push(text(rootCause));
      sets.push(`root_cause = $${params.length}`);
    }
  }
  if (to === 'VOID') {
    params.push(reason);
    sets.push(`void_reason = $${params.length}`);
  }
  for (const [column, value] of Object.entries(extra)) {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  }
  params.push(row.id, req.user.tenant_id, row.status);
  const rowId = params.length - 2;
  const closing = to === 'CLOSED';
  const updated = await withAudit(req, {
    action: closing ? 'APPROVE' : to,
    resourceType: resource === 'ncr' ? 'ncr' : 'hse_incident',
    resourceId: row.id,
    context: { project_id: row.project_id },
    before: { status: row.status },
    defer: true,
    // Nhiều cấp duyệt: bản ghi CHƯA đóng sau cấp đầu, nên before/after phải
    // lấy từ kết quả thật sau commit (xem withAudit ở lib/with-audit.js).
    note: closing
      ? `Duyệt đóng ${label} ${row.code} từ ${row.status}`
      : `${label} ${row.code}: ${row.status} → ${to}`,
    ...(closing ? {} : { after: { status: to }, fieldChanges: [{ field: 'status', from: row.status, to }] }),
  }, async (client) => {
    const current = (await client.query(
      `SELECT * FROM ${table} WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [row.id, req.user.tenant_id],
    )).rows[0];
    if (!current || current.status !== row.status) {
      throw Object.assign(new Error('Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp'), { status: 409, code: 'STALE_RECORD' });
    }
    const q = clientQ(client);
    if (to === 'CLOSED') {
      const gate = await completionGate(client, resource === 'ncr' ? 'ncr' : 'hse', {
        ...current, root_cause: rootCause == null ? current.root_cause : text(rootCause),
      });
      if (!gate.ok) throw Object.assign(new Error(gate.message), { status: 422, code: gate.code });
      if (Number(current.created_by) === Number(req.user.id) && !isAdminOrCeo(req.user)) {
        throw Object.assign(new Error('Người tạo không tự đóng. Cần người khác kiểm tra.'), { status: 403, code: 'SELF_APPROVAL_FORBIDDEN' });
      }
      // Đóng NCR là một lần duyệt: chain nhiều cấp thì lần đóng đầu chỉ ghi
      // nhận cấp vừa duyệt, NCR còn nguyên trạng thái cho tới cấp cuối.
      const { instance } = await startApproval(q, {
        tenantId: req.user.tenant_id, projectId: current.project_id,
        resourceType: resource === 'ncr' ? 'ncr' : 'hse_incident', resourceId: current.id,
        createdBy: current.created_by, startedBy: current.raised_by ?? req.user.id,
      });
      const decision = await recordDecision(q, instance, {
        level: instance.current_level, decision: 'APPROVED', userId: req.user.id, user: req.user,
      });
      if (decision.status !== 'APPROVED') {
        // Nhiều cấp: bản ghi CHƯA đóng, nhưng root_cause người duyệt vừa nhập
        // phải được giữ cho cấp sau. Trước đây giá trị này chỉ nằm trong biến
        // của request nên cấp cuối đòi nhập lại (hoặc tệ hơn: dùng giá trị cũ).
        if (rootCause != null || Object.keys(extra).length) {
          const pendingSets = [];
          const pendingParams = [];
          if (rootCause != null) {
            pendingParams.push(text(rootCause));
            pendingSets.push(`root_cause = $${pendingParams.length}`);
          }
          for (const [column, value] of Object.entries(extra)) {
            pendingParams.push(value);
            pendingSets.push(`${column} = $${pendingParams.length}`);
          }
          pendingParams.push(current.id, req.user.tenant_id);
          await client.query(
            `UPDATE ${table} SET ${pendingSets.join(', ')}
              WHERE id = $${pendingParams.length - 1} AND tenant_id = $${pendingParams.length}`,
            pendingParams,
          );
        }
        const approval = await approvalSummary(q, req.user.tenant_id, instance.resource_type, current.id);
        return {
          value: { __approval_pending: true, row: { ...current, root_cause: rootCause == null ? current.root_cause : text(rootCause), ...extra, approval } },
          before: { status: row.status },
          after: {
            status: current.status, approval_status: decision.instance.status,
            approved_level: Number(decision.instance.current_level) - 1,
            ...(rootCause == null ? {} : { root_cause: text(rootCause) }),
            ...extra,
          },
        };
      }
    } else if (to === 'VOID') {
      const open = await openApproval(q, req.user.tenant_id, resource === 'ncr' ? 'ncr' : 'hse_incident', current.id);
      if (open) await cancelApproval(q, open, { userId: req.user.id, reason });
    }
    const r = await client.query(
      `UPDATE ${table} SET ${sets.join(', ')}
        WHERE id = $${rowId} AND tenant_id = $${rowId + 1} AND status = $${rowId + 2}
        RETURNING *`,
      params,
    );
    if (r.rows[0]) {
      r.rows[0].approval = await approvalSummary(q, req.user.tenant_id, resource === 'ncr' ? 'ncr' : 'hse_incident', current.id);
    }
    return {
      value: r.rows[0] || null,
      before: { status: row.status },
      after: { status: r.rows[0]?.status ?? to },
    };
  });
  if (updated?.__approval_pending) return updated.row;
  if (!updated) {
    res.status(409).json({ error: 'Bản ghi đã đổi trạng thái, tải lại rồi thử tiếp', code: 'STALE_RECORD' });
    return null;
  }
  return updated;
}

// ── Project-scoped router ───────────────────────────────────────────────────
export const projectQualityRouter = Router({ mergeParams: true });
projectQualityRouter.use(requireAuth);
projectQualityRouter.use(permissionMiddleware);

projectQualityRouter.get('/summary', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const tenantId = req.user.tenant_id;
    const [inspections, ncrRows, incidentRows, ncrOverdue, ncrNoAction, failedNoNcr, incidentOpen] = await Promise.all([
      db.prepare('SELECT status, count(*)::int AS n FROM qa_inspections WHERE tenant_id = ? AND project_id = ? GROUP BY status')
        .allAsync(tenantId, project.id),
      db.prepare('SELECT status, count(*)::int AS n FROM ncrs WHERE tenant_id = ? AND project_id = ? GROUP BY status')
        .allAsync(tenantId, project.id),
      db.prepare('SELECT status, severity, count(*)::int AS n FROM hse_incidents WHERE tenant_id = ? AND project_id = ? GROUP BY status, severity')
        .allAsync(tenantId, project.id),
      db.prepare(
        `SELECT count(*)::int AS n FROM ncrs
          WHERE tenant_id = ? AND project_id = ? AND due_date < ${BUSINESS_TODAY_SQL}
            AND status NOT IN ('CLOSED','VOID')`,
      ).getAsync(tenantId, project.id),
      db.prepare(
        `SELECT count(*)::int AS n FROM ncrs n
          WHERE n.tenant_id = ? AND n.project_id = ? AND n.status IN ('OPEN','ACTION','VERIFY')
            AND NOT EXISTS (SELECT 1 FROM ncr_actions a WHERE a.ncr_id = n.id)`,
      ).getAsync(tenantId, project.id),
      db.prepare(
        `SELECT count(*)::int AS n FROM qa_inspections q
          WHERE q.tenant_id = ? AND q.project_id = ? AND q.status = 'FAILED'
            AND NOT EXISTS (SELECT 1 FROM ncrs n WHERE n.inspection_id = q.id AND n.status <> 'VOID')`,
      ).getAsync(tenantId, project.id),
      db.prepare(
        `SELECT count(*)::int AS n FROM hse_incidents
          WHERE tenant_id = ? AND project_id = ? AND status NOT IN ('CLOSED','VOID')`,
      ).getAsync(tenantId, project.id),
    ]);
    const group = (rows, key = 'status') => rows.reduce((acc, row) => {
      acc[row[key]] = (acc[row[key]] || 0) + row.n;
      return acc;
    }, {});
    const ncr = group(ncrRows);
    const incident = group(incidentRows);
    const severity = incidentRows.reduce((acc, row) => {
      if (!['CLOSED', 'VOID'].includes(row.status)) acc[row.severity] = (acc[row.severity] || 0) + row.n;
      return acc;
    }, {});
    const dataQuality = [];
    if (ncrOverdue.n > 0) dataQuality.push({ code: 'NCR_OVERDUE', count: ncrOverdue.n });
    if (ncrNoAction.n > 0) dataQuality.push({ code: 'NCR_NO_ACTION', count: ncrNoAction.n });
    if (incidentOpen.n > 0) dataQuality.push({ code: 'INCIDENT_OPEN', count: incidentOpen.n });
    if (failedNoNcr.n > 0) dataQuality.push({ code: 'FAILED_INSPECTION_NO_NCR', count: failedNoNcr.n });
    res.json({
      project_id: project.id,
      inspections: group(inspections),
      ncrs: ncr,
      incidents: incident,
      open_incident_severity: severity,
      ncr_overdue: ncrOverdue.n,
      open_ncr: (ncr.OPEN || 0) + (ncr.ACTION || 0) + (ncr.VERIFY || 0),
      open_incidents: incidentOpen.n,
      data_quality: dataQuality,
    });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// Checklist của một nghiệm thu.
projectQualityRouter.get('/qa-inspections/:inspectionId/items', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const inspection = await getDb().prepare(
      'SELECT id FROM qa_inspections WHERE id = ? AND tenant_id = ? AND project_id = ?',
    ).getAsync(/^\d+$/.test(String(req.params.inspectionId || '')) ? Number(req.params.inspectionId) : -1, req.user.tenant_id, project.id);
    if (!inspection) return res.status(404).json({ error: 'Inspection not found' });
    const rows = await getDb().prepare(
      'SELECT * FROM qa_inspection_items WHERE inspection_id = ? ORDER BY seq, id',
    ).allAsync(inspection.id);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectQualityRouter.post('/qa-inspections/:inspectionId/items', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const inspection = await getDb().prepare(
      'SELECT * FROM qa_inspections WHERE id = ? AND tenant_id = ? AND project_id = ?',
    ).getAsync(/^\d+$/.test(String(req.params.inspectionId || '')) ? Number(req.params.inspectionId) : -1, req.user.tenant_id, project.id);
    if (!inspection) return res.status(404).json({ error: 'Inspection not found' });
    if (inspection.status === 'PASSED') return bad(res, 'Nghiệm thu đã PASSED, không sửa checklist', 'INSPECTION_LOCKED');
    const items = Array.isArray(req.body?.items) ? req.body.items : [req.body];
    if (!items.length) return bad(res, 'Cần ít nhất một dòng checklist', 'ITEMS_REQUIRED');
    const prepared = items.map((item) => {
      const requirement = String(item?.requirement_vi || '').trim();
      const result = String(item?.result || 'PENDING').toUpperCase();
      if (!requirement) return { error: 'requirement_vi required' };
      if (!['PENDING', 'PASS', 'FAIL', 'NA'].includes(result)) return { error: 'result must be PENDING|PASS|FAIL|NA' };
      return { requirement, result, note: text(item?.note) };
    });
    const invalid = prepared.find((item) => item.error);
    if (invalid) return bad(res, invalid.error, 'ITEM_INVALID');
    const rows = await withAudit(req, {
      action: 'CREATE', resourceType: 'qa_inspection_item',
      context: { project_id: project.id, inspection_id: inspection.id },
      after: { count: prepared.length },
      note: `Checklist nghiệm thu ${inspection.code}: ${prepared.length} dòng`,
    }, async (client) => {
      await lockEditable(client, 'qa_inspections', inspection.id, req.user.tenant_id, inspectionLock);
      const seqRow = await client.query(
        'SELECT COALESCE(MAX(seq), 0) AS seq FROM qa_inspection_items WHERE inspection_id = $1',
        [inspection.id],
      );
      let seq = Number(seqRow.rows[0].seq);
      const out = [];
      for (const item of prepared) {
        seq += 1;
        const r = await client.query(
          `INSERT INTO qa_inspection_items (tenant_id, inspection_id, seq, requirement_vi, result, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [req.user.tenant_id, inspection.id, seq, item.requirement, item.result, item.note, req.user.id],
        );
        out.push(r.rows[0]);
      }
      return out;
    });
    res.status(201).json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectQualityRouter.get('/ncrs', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['n.tenant_id = ?', 'n.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.status) { where.push('n.status = ?'); params.push(String(req.query.status).toUpperCase()); }
    if (req.query.severity) { where.push('n.severity = ?'); params.push(String(req.query.severity).toUpperCase()); }
    if (req.query.search) { where.push('(n.code ILIKE ? OR n.title_vi ILIKE ?)'); params.push(escapeLike(req.query.search), escapeLike(req.query.search)); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM ncrs n WHERE ${where.join(' AND ')}`)
      .getAsync(...params);
    const rows = await db.prepare(
      `SELECT n.*, z.code AS zone_code, q.code AS inspection_code,
              (SELECT count(*)::int FROM ncr_actions a WHERE a.ncr_id = n.id) AS action_count,
              (SELECT count(*)::int FROM ncr_actions a WHERE a.ncr_id = n.id AND a.status = 'DONE') AS done_count
         FROM ncrs n
         LEFT JOIN zones z ON z.id = n.zone_id
         LEFT JOIN qa_inspections q ON q.id = n.inspection_id
        WHERE ${where.join(' AND ')}
        ORDER BY n.id DESC LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectQualityRouter.post('/ncrs', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    const code = String(b.code || '').trim();
    const title = String(b.title_vi || '').trim();
    const severity = String(b.severity || 'MINOR').toUpperCase();
    if (!code) return bad(res, 'Cần mã NCR', 'CODE_REQUIRED');
    if (code.length > 100) return bad(res, 'Mã NCR tối đa 100 ký tự', 'CODE_TOO_LONG');
    if (!title) return bad(res, 'Cần tiêu đề NCR', 'TITLE_REQUIRED');
    if (!['MINOR', 'MAJOR', 'CRITICAL'].includes(severity)) return bad(res, 'severity must be MINOR|MAJOR|CRITICAL', 'SEVERITY_INVALID');
    if (b.due_date && !isIsoDate(b.due_date)) return bad(res, 'due_date must be YYYY-MM-DD', 'DATE_INVALID');
    if (b.raised_on && !isIsoDate(b.raised_on)) return bad(res, 'raised_on must be YYYY-MM-DD', 'DATE_INVALID');
    const zoneId = await assertZoneInProject(project.id, b.zone_id);
    const inspectionId = bodyInt(b.inspection_id, 'inspection_id');
    const ownerId = bodyInt(b.owner_id, 'owner_id');
    let inspection = null;
    if (inspectionId != null) {
      inspection = await getDb().prepare(
        'SELECT id FROM qa_inspections WHERE id = ? AND tenant_id = ? AND project_id = ?',
      ).getAsync(inspectionId, req.user.tenant_id, project.id);
      if (!inspection) return res.status(404).json({ error: 'Inspection not found' });
    }
    if (ownerId != null) {
      const owner = await getDb().prepare('SELECT id FROM users WHERE id = ? AND tenant_id = ?')
        .getAsync(ownerId, req.user.tenant_id);
      if (!owner) return bad(res, 'owner_id không thuộc tenant', 'OWNER_INVALID');
    }
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'ncr',
      context: { project_id: project.id },
      after: { code, title_vi: title, severity, status: 'OPEN' },
      note: `NCR ${code}: ${title.slice(0, 80)}`,
    }, async (client) => {
      // Một nghiệm thu chỉ có một NCR còn sống (index một phần 9999bs). Kiểm
      // trước để trả lỗi nói đúng lý do; index vẫn là lưới cuối cho đua.
      if (inspection) {
        const existing = (await client.query(
          `SELECT id, code FROM ncrs
            WHERE inspection_id = $1 AND status <> 'VOID' ORDER BY id LIMIT 1 FOR UPDATE`,
          [inspection.id],
        )).rows[0];
        if (existing) {
          throw Object.assign(
            new Error(`Nghiệm thu đã có NCR còn sống: ${existing.code}`),
            { status: 409, code: 'NCR_EXISTS_FOR_INSPECTION' },
          );
        }
      }
      const r = await client.query(
        `INSERT INTO ncrs (tenant_id, project_id, zone_id, inspection_id, code, title_vi, description,
                           severity, raised_on, due_date, owner_id, raised_by, created_by, root_cause)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9, ${BUSINESS_TODAY_SQL}),$10,$11,$12,$13,$14) RETURNING *`,
        [req.user.tenant_id, project.id, zoneId, inspection?.id || null, code, text(title),
          text(b.description), severity, b.raised_on || null, b.due_date || null,
          ownerId, req.user.id, req.user.id,
          b.root_cause == null ? null : text(b.root_cause)],
      );
      return r.rows[0];
    });
    res.status(201).json(await ncrDetail(row.id, req.user.tenant_id));
  } catch (e) {
    if (String(e.code) === '23505') {
      // Cùng mã 23505 nhưng hai lý do khác nhau: nói sai lý do làm người dùng
      // đi sửa mã NCR trong khi vấn đề là nghiệm thu đã có NCR.
      if (String(e.constraint || '').includes('inspection')) {
        return res.status(409).json({
          error: `Nghiệm thu #${req.body?.inspection_id} đã có NCR còn sống`,
          code: 'NCR_EXISTS_FOR_INSPECTION',
        });
      }
      return res.status(409).json({ error: 'Mã NCR đã tồn tại trong dự án', code: 'DUPLICATE_CODE' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ── Resource-scoped router ──────────────────────────────────────────────────
export const qualityRouter = Router();
qualityRouter.use(requireAuth);
// Resource-scoped paths: resolve the owning project BEFORE the matrix gate, so
// `assigned`/`own` roles are evaluated against the record's project instead of
// being denied for a missing project id.
qualityRouter.use('/ncrs/:id', requireResourceProject({ table: 'ncrs' }));
qualityRouter.use('/ncr-actions/:id', requireResourceProject({ table: 'ncr_actions', via: { table: 'ncrs', from: 'ncr_id' } }));
qualityRouter.use('/hse-incidents/:id', requireResourceProject({ table: 'hse_incidents' }));
qualityRouter.use('/hse-actions/:id', requireResourceProject({ table: 'hse_actions', via: { table: 'hse_incidents', from: 'incident_id' } }));
qualityRouter.use('/qa-inspection-items/:id', requireResourceProject({ table: 'qa_inspection_items', via: { table: 'qa_inspections', from: 'inspection_id' } }));
qualityRouter.use(permissionMiddleware);

qualityRouter.patch('/qa-inspection-items/:id', async (req, res) => {
  try {
    const item = await getDb().prepare(
      'SELECT * FROM qa_inspection_items WHERE id = ? AND tenant_id = ?',
    ).getAsync(Number(req.params.id), req.user.tenant_id);
    if (!item) return res.status(404).json({ error: 'Checklist item not found' });
    const inspection = await getDb().prepare('SELECT * FROM qa_inspections WHERE id = ?')
      .getAsync(item.inspection_id);
    if (!inspection || !(await checkProjectAccess(req.user, inspection.project_id))) {
      return res.status(404).json({ error: 'Checklist item not found' });
    }
    if (inspection.status === 'PASSED') return bad(res, 'Nghiệm thu đã PASSED, không sửa checklist', 'INSPECTION_LOCKED');
    const b = req.body || {};
    const result = b.result == null ? item.result : String(b.result).toUpperCase();
    if (!['PENDING', 'PASS', 'FAIL', 'NA'].includes(result)) return bad(res, 'result must be PENDING|PASS|FAIL|NA', 'RESULT_INVALID');
    const row = await withAudit(req, {
      action: result === 'FAIL' ? 'FAIL' : 'UPDATE', resourceType: 'qa_inspection_item', resourceId: item.id,
      context: { project_id: inspection.project_id },
      before: { result: item.result, note: item.note },
      after: { result, note: b.note === undefined ? item.note : text(b.note) },
      fieldChanges: [{ field: 'result', from: item.result, to: result }],
      note: `Checklist ${inspection.code} dòng ${item.seq}: ${item.result} → ${result}`,
    }, async (client) => {
      await lockEditable(client, 'qa_inspections', inspection.id, req.user.tenant_id, inspectionLock);
      const r = await client.query(
        `UPDATE qa_inspection_items SET result = $1, note = $2, requirement_vi = COALESCE($3, requirement_vi)
          WHERE id = $4 RETURNING *`,
        [result, b.note === undefined ? item.note : text(b.note),
          b.requirement_vi === undefined ? null : text(b.requirement_vi), item.id],
      );
      return r.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.delete('/qa-inspection-items/:id', async (req, res) => {
  try {
    const item = await getDb().prepare(
      'SELECT * FROM qa_inspection_items WHERE id = ? AND tenant_id = ?',
    ).getAsync(Number(req.params.id), req.user.tenant_id);
    if (!item) return res.status(404).json({ error: 'Checklist item not found' });
    const inspection = await getDb().prepare('SELECT * FROM qa_inspections WHERE id = ?')
      .getAsync(item.inspection_id);
    if (!inspection || !(await checkProjectAccess(req.user, inspection.project_id))) {
      return res.status(404).json({ error: 'Checklist item not found' });
    }
    if (inspection.status === 'PASSED') return bad(res, 'Nghiệm thu đã PASSED, không sửa checklist', 'INSPECTION_LOCKED');
    await withAudit(req, {
      action: 'DELETE', resourceType: 'qa_inspection_item', resourceId: item.id,
      context: { project_id: inspection.project_id },
      before: { requirement_vi: item.requirement_vi, result: item.result },
      note: `Xoá dòng checklist ${inspection.code} #${item.seq}`,
    }, async (client) => {
      await lockEditable(client, 'qa_inspections', inspection.id, req.user.tenant_id, inspectionLock);
      return client.query('DELETE FROM qa_inspection_items WHERE id = $1', [item.id]);
    });
    res.status(204).end();
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.get('/ncrs/:id', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'ncrs', 'NCR');
    if (!row) return;
    const detail = await ncrDetail(row.id, req.user.tenant_id);
    res.json({ ...detail, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'ncr', row.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.patch('/ncrs/:id', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'ncrs', 'NCR');
    if (!row) return;
    if (row.status !== 'OPEN') return res.status(409).json({ error: 'Chỉ sửa NCR ở trạng thái OPEN', code: 'NCR_LOCKED' });
    const b = req.body || {};
    if (b.due_date && !isIsoDate(b.due_date)) return bad(res, 'due_date must be YYYY-MM-DD', 'DATE_INVALID');
    const severity = b.severity == null ? row.severity : String(b.severity).toUpperCase();
    if (!['MINOR', 'MAJOR', 'CRITICAL'].includes(severity)) return bad(res, 'severity must be MINOR|MAJOR|CRITICAL', 'SEVERITY_INVALID');
    const zoneId = b.zone_id === undefined ? row.zone_id : await assertZoneInProject(row.project_id, b.zone_id);
    const ownerId = bodyInt(b.owner_id, 'owner_id');
    if (ownerId != null) {
      const owner = await getDb().prepare('SELECT id FROM users WHERE id = ? AND tenant_id = ?')
        .getAsync(ownerId, req.user.tenant_id);
      if (!owner) return bad(res, 'owner_id không thuộc tenant', 'OWNER_INVALID');
    }
    const updated = await withAudit(req, {
      action: 'UPDATE', resourceType: 'ncr', resourceId: row.id,
      context: { project_id: row.project_id },
      before: { title_vi: row.title_vi, severity: row.severity, due_date: row.due_date, root_cause: row.root_cause },
      after: { title_vi: b.title_vi ?? row.title_vi, severity, due_date: b.due_date ?? row.due_date },
      note: `Sửa NCR ${row.code}`,
    }, async (client) => {
      await lockEditable(client, 'ncrs', row.id, req.user.tenant_id, {
        ...ncrLock, locked: ['ACTION', 'VERIFY', 'CLOSED', 'VOID'],
      });
      const r = await client.query(
        `UPDATE ncrs SET title_vi = COALESCE($1, title_vi), description = COALESCE($2, description),
                severity = $3, due_date = COALESCE($4, due_date), owner_id = COALESCE($5, owner_id),
                zone_id = $6, root_cause = COALESCE($7, root_cause)
          WHERE id = $8 RETURNING *`,
        [b.title_vi == null ? null : text(b.title_vi), b.description == null ? null : text(b.description),
          severity, b.due_date || null, ownerId,
          zoneId, b.root_cause == null ? null : text(b.root_cause), row.id],
      );
      return r.rows[0];
    });
    res.json(await ncrDetail(updated.id, req.user.tenant_id));
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.post('/ncrs/:id/transition', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'ncrs', 'NCR');
    if (!row) return;
    const to = String(req.body?.to || '').toUpperCase();
    const out = await transitionRecord(req, res, {
      table: 'ncrs', resource: 'ncr', label: 'NCR', row, to,
      rootCause: req.body?.root_cause,
    });
    if (!out) return;
    const detail = await ncrDetail(out.id, req.user.tenant_id);
    res.json({ ...detail, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'ncr', out.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.post('/ncrs/:id/actions', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'ncrs', 'NCR');
    if (!row) return;
    if (['CLOSED', 'VOID'].includes(row.status)) return res.status(409).json({ error: 'NCR đã đóng/huỷ', code: 'NCR_LOCKED' });
    const actionText = String(req.body?.action_vi || '').trim();
    if (!actionText) return bad(res, 'Cần nội dung hành động', 'ACTION_REQUIRED');
    if (req.body?.due_date && !isIsoDate(req.body.due_date)) return bad(res, 'due_date must be YYYY-MM-DD', 'DATE_INVALID');
    const inserted = await withAudit(req, {
      action: 'CREATE', resourceType: 'ncr_action',
      context: { project_id: row.project_id, ncr_id: row.id },
      after: { action_vi: actionText },
      note: `Thêm hành động cho NCR ${row.code}`,
    }, async (client) => {
      await lockEditable(client, 'ncrs', row.id, req.user.tenant_id, ncrLock);
      const seqRow = await client.query('SELECT COALESCE(MAX(seq), 0) AS seq FROM ncr_actions WHERE ncr_id = $1', [row.id]);
      const r = await client.query(
        `INSERT INTO ncr_actions (tenant_id, ncr_id, seq, action_vi, responsible, due_date, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [req.user.tenant_id, row.id, Number(seqRow.rows[0].seq) + 1, text(actionText),
          text(req.body?.responsible, 200), req.body?.due_date || null, req.user.id],
      );
      return r.rows[0];
    });
    res.status(201).json(inserted);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.patch('/ncr-actions/:id', async (req, res) => {
  try {
    const action = await getDb().prepare(
      'SELECT * FROM ncr_actions WHERE id = ? AND tenant_id = ?',
    ).getAsync(Number(req.params.id), req.user.tenant_id);
    if (!action) return res.status(404).json({ error: 'Action not found' });
    const parent = await getDb().prepare('SELECT * FROM ncrs WHERE id = ?').getAsync(action.ncr_id);
    if (!parent || !(await checkProjectAccess(req.user, parent.project_id))) {
      return res.status(404).json({ error: 'Action not found' });
    }
    if (['CLOSED', 'VOID'].includes(parent.status)) return res.status(409).json({ error: 'NCR đã đóng/huỷ', code: 'NCR_LOCKED' });
    const b = req.body || {};
    const hasStatus = b.status !== undefined && b.status !== null && b.status !== '';
    const status = hasStatus ? String(b.status).toUpperCase() : action.status;
    if (hasStatus && !['OPEN', 'DONE'].includes(status)) return bad(res, 'status must be OPEN|DONE', 'STATUS_INVALID');
    const note = b.note == null ? undefined : text(b.note);
    const statusChanged = hasStatus && status !== action.status;
    // Chỉ đụng status/completed_at khi body CÓ status (không dựa vào trạng thái
    // cũ): PATCH chỉ note trước đây chạy lại `CASE WHEN 'DONE' THEN now()` vì
    // status mặc định là trạng thái cũ, dời mốc hoàn thành và ghi audit COMPLETE.
    const sets = [];
    const params = [];
    if (hasStatus) {
      params.push(status);
      const i = params.length;
      sets.push(`status = $${i}`);
      sets.push(status === 'DONE' ? 'completed_at = COALESCE(completed_at, now())' : 'completed_at = NULL');
    }
    if (note !== undefined) {
      params.push(note);
      sets.push(`note = $${params.length}`);
    }
    if (!sets.length) return res.json(action);
    const updated = await withAudit(req, {
      action: statusChanged ? (status === 'DONE' ? 'COMPLETE' : 'REOPEN') : 'UPDATE',
      resourceType: 'ncr_action', resourceId: action.id,
      context: { project_id: parent.project_id, ncr_id: parent.id },
      before: { status: action.status },
      after: { status, ...(note === undefined ? {} : { note }) },
      ...(statusChanged ? { fieldChanges: [{ field: 'status', from: action.status, to: status }] } : {}),
      note: statusChanged
        ? `NCR ${parent.code} hành động #${action.seq}: ${action.status} → ${status}`
        : `NCR ${parent.code} hành động #${action.seq}: cập nhật ghi chú`,
    }, async (client) => {
      await lockEditable(client, 'ncrs', parent.id, req.user.tenant_id, ncrLock);
      params.push(action.id);
      const r = await client.query(
        `UPDATE ncr_actions SET ${sets.join(', ')}
          WHERE id = $${params.length} RETURNING *`,
        params,
      );
      return r.rows[0];
    });
    res.json(updated);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

// ── AT/VS ───────────────────────────────────────────────────────────────────
async function incidentDetail(id, tenantId) {
  const db = getDb();
  const header = await db.prepare(
    `SELECT h.*, z.code AS zone_code FROM hse_incidents h
       LEFT JOIN zones z ON z.id = h.zone_id
      WHERE h.id = ? AND h.tenant_id = ?`,
  ).getAsync(id, tenantId);
  if (!header) return null;
  header.actions = await db.prepare(
    'SELECT * FROM hse_actions WHERE incident_id = ? ORDER BY seq, id',
  ).allAsync(id);
  return header;
}

projectQualityRouter.get('/hse-incidents', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const where = ['h.tenant_id = ?', 'h.project_id = ?'];
    const params = [req.user.tenant_id, project.id];
    if (req.query.status) { where.push('h.status = ?'); params.push(String(req.query.status).toUpperCase()); }
    if (req.query.severity) { where.push('h.severity = ?'); params.push(String(req.query.severity).toUpperCase()); }
    if (req.query.type) { where.push('h.incident_type = ?'); params.push(String(req.query.type).toUpperCase()); }
    if (req.query.search) { where.push('(h.code ILIKE ? OR h.title_vi ILIKE ?)'); params.push(escapeLike(req.query.search), escapeLike(req.query.search)); }
    const total = await db.prepare(`SELECT count(*)::int AS n FROM hse_incidents h WHERE ${where.join(' AND ')}`)
      .getAsync(...params);
    const rows = await db.prepare(
      `SELECT h.*, z.code AS zone_code,
              (SELECT count(*)::int FROM hse_actions a WHERE a.incident_id = h.id) AS action_count,
              (SELECT count(*)::int FROM hse_actions a WHERE a.incident_id = h.id AND a.status = 'DONE') AS done_count
         FROM hse_incidents h
         LEFT JOIN zones z ON z.id = h.zone_id
        WHERE ${where.join(' AND ')}
        ORDER BY h.occurred_at DESC, h.id DESC LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total.n);
    res.json(rows);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

projectQualityRouter.post('/hse-incidents', async (req, res) => {
  try {
    const project = await projectOr404(req, res);
    if (!project) return;
    const b = req.body || {};
    const code = String(b.code || '').trim();
    const title = String(b.title_vi || '').trim();
    const type = String(b.incident_type || 'NEAR_MISS').toUpperCase();
    const severity = String(b.severity || 'LOW').toUpperCase();
    if (!code) return bad(res, 'Cần mã sự cố', 'CODE_REQUIRED');
    if (code.length > 100) return bad(res, 'Mã sự cố tối đa 100 ký tự', 'CODE_TOO_LONG');
    if (!title) return bad(res, 'Cần tiêu đề sự cố', 'TITLE_REQUIRED');
    if (!['INJURY', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'ENVIRONMENT', 'OTHER'].includes(type)) return bad(res, 'incident_type không hợp lệ', 'TYPE_INVALID');
    if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(severity)) return bad(res, 'severity must be LOW|MEDIUM|HIGH|CRITICAL', 'SEVERITY_INVALID');
    const occurredAt = asTimestamp(b.occurred_at);
    if (b.occurred_at && !occurredAt) return bad(res, 'occurred_at không hợp lệ', 'DATE_INVALID');
    const lostDays = b.lost_days == null || b.lost_days === '' ? 0 : Number(b.lost_days);
    if (!Number.isInteger(lostDays) || lostDays < 0) return bad(res, 'lost_days phải là số nguyên ≥ 0', 'LOST_DAYS_INVALID');
    const zoneId = await assertZoneInProject(project.id, b.zone_id);
    const row = await withAudit(req, {
      action: 'CREATE', resourceType: 'hse_incident',
      context: { project_id: project.id },
      after: { code, title_vi: title, incident_type: type, severity, status: 'REPORTED' },
      note: `Sự cố ${code}: ${title.slice(0, 80)}`,
    }, async (client) => {
      const r = await client.query(
        `INSERT INTO hse_incidents (tenant_id, project_id, zone_id, code, title_vi, incident_type,
                                    severity, occurred_at, location, description, immediate_action,
                                    lost_days, reported_by, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, now()),$9,$10,$11,$12,$13,$14) RETURNING *`,
        [req.user.tenant_id, project.id, zoneId, code, text(title), type, severity,
          occurredAt, text(b.location, 500), text(b.description), text(b.immediate_action), lostDays,
          req.user.id, req.user.id],
      );
      return r.rows[0];
    });
    res.status(201).json(await incidentDetail(row.id, req.user.tenant_id));
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Mã sự cố đã tồn tại trong dự án', code: 'DUPLICATE_CODE' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

qualityRouter.get('/hse-incidents/:id', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'hse_incidents', 'Incident');
    if (!row) return;
    const detail = await incidentDetail(row.id, req.user.tenant_id);
    res.json({ ...detail, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'hse_incident', row.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.patch('/hse-incidents/:id', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'hse_incidents', 'Incident');
    if (!row) return;
    if (['CLOSED', 'VOID'].includes(row.status)) return res.status(409).json({ error: 'Sự cố đã đóng/huỷ', code: 'INCIDENT_LOCKED' });
    const b = req.body || {};
    const severity = b.severity == null ? row.severity : String(b.severity).toUpperCase();
    if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(severity)) return bad(res, 'severity must be LOW|MEDIUM|HIGH|CRITICAL', 'SEVERITY_INVALID');
    const type = b.incident_type == null ? row.incident_type : String(b.incident_type).toUpperCase();
    if (!['INJURY', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'ENVIRONMENT', 'OTHER'].includes(type)) return bad(res, 'incident_type không hợp lệ', 'TYPE_INVALID');
    const occurredAt = b.occurred_at == null ? null : asTimestamp(b.occurred_at);
    if (b.occurred_at && !occurredAt) return bad(res, 'occurred_at không hợp lệ', 'DATE_INVALID');
    const lostDays = b.lost_days == null || b.lost_days === '' ? null : Number(b.lost_days);
    if (lostDays != null && (!Number.isInteger(lostDays) || lostDays < 0)) return bad(res, 'lost_days phải là số nguyên ≥ 0', 'LOST_DAYS_INVALID');
    const zoneId = b.zone_id === undefined ? row.zone_id : await assertZoneInProject(row.project_id, b.zone_id);
    const updated = await withAudit(req, {
      action: 'UPDATE', resourceType: 'hse_incident', resourceId: row.id,
      context: { project_id: row.project_id },
      before: { severity: row.severity, incident_type: row.incident_type, lost_days: row.lost_days },
      after: { severity, incident_type: type, lost_days: lostDays ?? row.lost_days },
      note: `Sửa sự cố ${row.code}`,
    }, async (client) => {
      await lockEditable(client, 'hse_incidents', row.id, req.user.tenant_id, incidentLock);
      const r = await client.query(
        `UPDATE hse_incidents SET title_vi = COALESCE($1, title_vi), incident_type = $2, severity = $3,
                occurred_at = COALESCE($4, occurred_at), location = COALESCE($5, location),
                description = COALESCE($6, description), immediate_action = COALESCE($7, immediate_action),
                lost_days = COALESCE($8, lost_days), investigator = COALESCE($9, investigator),
                root_cause = COALESCE($10, root_cause), zone_id = $11
          WHERE id = $12 RETURNING *`,
        [b.title_vi == null ? null : text(b.title_vi), type, severity, occurredAt,
          b.location == null ? null : text(b.location, 500), b.description == null ? null : text(b.description),
          b.immediate_action == null ? null : text(b.immediate_action), lostDays,
          b.investigator == null ? null : text(b.investigator, 200),
          b.root_cause == null ? null : text(b.root_cause), zoneId, row.id],
      );
      return r.rows[0];
    });
    res.json(await incidentDetail(updated.id, req.user.tenant_id));
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.post('/hse-incidents/:id/transition', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'hse_incidents', 'Incident');
    if (!row) return;
    const to = String(req.body?.to || '').toUpperCase();
    const extra = {};
    if (req.body?.investigator != null) extra.investigator = text(req.body.investigator, 200);
    const out = await transitionRecord(req, res, {
      table: 'hse_incidents', resource: 'hse_incident', label: 'Sự cố', row, to,
      rootCause: req.body?.root_cause, extra,
    });
    if (!out) return;
    const detail = await incidentDetail(out.id, req.user.tenant_id);
    res.json({ ...detail, approval: await approvalSummary(dbQ(), req.user.tenant_id, 'hse_incident', out.id) });
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.post('/hse-incidents/:id/actions', async (req, res) => {
  try {
    const row = await scopedRow(req, res, 'hse_incidents', 'Incident');
    if (!row) return;
    if (['CLOSED', 'VOID'].includes(row.status)) return res.status(409).json({ error: 'Sự cố đã đóng/huỷ', code: 'INCIDENT_LOCKED' });
    const actionText = String(req.body?.action_vi || '').trim();
    if (!actionText) return bad(res, 'Cần nội dung hành động', 'ACTION_REQUIRED');
    if (req.body?.due_date && !isIsoDate(req.body.due_date)) return bad(res, 'due_date must be YYYY-MM-DD', 'DATE_INVALID');
    const inserted = await withAudit(req, {
      action: 'CREATE', resourceType: 'hse_action',
      context: { project_id: row.project_id, incident_id: row.id },
      after: { action_vi: actionText },
      note: `Thêm hành động cho sự cố ${row.code}`,
    }, async (client) => {
      await lockEditable(client, 'hse_incidents', row.id, req.user.tenant_id, incidentLock);
      const seqRow = await client.query('SELECT COALESCE(MAX(seq), 0) AS seq FROM hse_actions WHERE incident_id = $1', [row.id]);
      const r = await client.query(
        `INSERT INTO hse_actions (tenant_id, incident_id, seq, action_vi, responsible, due_date, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [req.user.tenant_id, row.id, Number(seqRow.rows[0].seq) + 1, text(actionText),
          text(req.body?.responsible, 200), req.body?.due_date || null, req.user.id],
      );
      return r.rows[0];
    });
    res.status(201).json(inserted);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

qualityRouter.patch('/hse-actions/:id', async (req, res) => {
  try {
    const action = await getDb().prepare(
      'SELECT * FROM hse_actions WHERE id = ? AND tenant_id = ?',
    ).getAsync(Number(req.params.id), req.user.tenant_id);
    if (!action) return res.status(404).json({ error: 'Action not found' });
    const parent = await getDb().prepare('SELECT * FROM hse_incidents WHERE id = ?').getAsync(action.incident_id);
    if (!parent || !(await checkProjectAccess(req.user, parent.project_id))) {
      return res.status(404).json({ error: 'Action not found' });
    }
    if (['CLOSED', 'VOID'].includes(parent.status)) return res.status(409).json({ error: 'Sự cố đã đóng/huỷ', code: 'INCIDENT_LOCKED' });
    const b = req.body || {};
    const hasStatus = b.status !== undefined && b.status !== null && b.status !== '';
    const status = hasStatus ? String(b.status).toUpperCase() : action.status;
    if (hasStatus && !['OPEN', 'DONE'].includes(status)) return bad(res, 'status must be OPEN|DONE', 'STATUS_INVALID');
    const note = b.note == null ? undefined : text(b.note);
    const statusChanged = hasStatus && status !== action.status;
    // Cùng lý do như PATCH ncr-actions ở trên: note-only không được dời
    // completed_at hay ghi audit COMPLETE.
    const sets = [];
    const params = [];
    if (hasStatus) {
      params.push(status);
      const i = params.length;
      sets.push(`status = $${i}`);
      sets.push(status === 'DONE' ? 'completed_at = COALESCE(completed_at, now())' : 'completed_at = NULL');
    }
    if (note !== undefined) {
      params.push(note);
      sets.push(`note = $${params.length}`);
    }
    if (!sets.length) return res.json(action);
    const updated = await withAudit(req, {
      action: statusChanged ? (status === 'DONE' ? 'COMPLETE' : 'REOPEN') : 'UPDATE',
      resourceType: 'hse_action', resourceId: action.id,
      context: { project_id: parent.project_id, incident_id: parent.id },
      before: { status: action.status },
      after: { status, ...(note === undefined ? {} : { note }) },
      ...(statusChanged ? { fieldChanges: [{ field: 'status', from: action.status, to: status }] } : {}),
      note: statusChanged
        ? `Sự cố ${parent.code} hành động #${action.seq}: ${action.status} → ${status}`
        : `Sự cố ${parent.code} hành động #${action.seq}: cập nhật ghi chú`,
    }, async (client) => {
      await lockEditable(client, 'hse_incidents', parent.id, req.user.tenant_id, incidentLock);
      params.push(action.id);
      const r = await client.query(
        `UPDATE hse_actions SET ${sets.join(', ')}
          WHERE id = $${params.length} RETURNING *`,
        params,
      );
      return r.rows[0];
    });
    res.json(updated);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});
