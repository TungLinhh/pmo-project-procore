// Bộ mẫu biểu pháp lý (P0-1) — mẫu là dữ liệu có version, không phải code.
//
// GET    /api/legal-templates?code=&regime=&status=   danh sách nhìn thấy được
//        (mẫu quốc gia tenant_id NULL + mẫu của đơn vị; RLS lo phần lọc)
// POST   /api/legal-templates                          tạo DRAFT (admin/CEO)
// PATCH  /api/legal-templates/:id                      sửa/chuyển trạng thái
//        (DRAFT -> LAWYER_REVIEWED -> ACTIVE chỉ khi có lawyer_opinion_ref —
//         cổng văn bản luật sư D3=b; mẫu quốc gia chỉ đọc qua API này)
// GET    /api/legal-templates/resolve?code=&regime=&as_of=  mẫu ACTIVE phân giải
// GET    /api/projects/:id/legal-template?code=        mẫu áp dụng cho dự án
//        (regime lấy từ projects.legal_regime mặc định của dự án)
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';
import { parseDateOnly, businessToday } from '../lib/dates.js';
import { LEGAL_REGIMES, LEGAL_TEMPLATE_STATUSES, resolveLegalTemplate } from '../lib/legal-templates.js';

const bad = (res, message, code = 'INVALID_LEGAL_TEMPLATE') => res.status(422).json({ error: message, code });
const CAN_MANAGE = [requireRole('admin', 'ceo')];

function validDay(v) {
  return typeof v === 'string' && parseDateOnly(v) != null;
}

function parseBody(req, res, { partial = false } = {}) {
  const b = req.body || {};
  const out = {};
  if (!partial || 'code' in b) {
    out.code = typeof b.code === 'string' ? b.code.trim() : '';
    if (!out.code || out.code.length > 100) { bad(res, 'code required (max 100 chars)'); return null; }
  }
  if (!partial || 'regime' in b) {
    out.regime = b.regime;
    if (!LEGAL_REGIMES.includes(out.regime)) { bad(res, `regime must be one of ${LEGAL_REGIMES.join(', ')}`); return null; }
  }
  if (!partial || 'title_vi' in b) {
    out.title_vi = typeof b.title_vi === 'string' ? b.title_vi.trim() : '';
    if (!out.title_vi) { bad(res, 'title_vi required'); return null; }
  }
  if (!partial || 'effective_from' in b) {
    if (!validDay(b.effective_from)) { bad(res, 'effective_from must be YYYY-MM-DD'); return null; }
    out.effective_from = b.effective_from;
  }
  if ('effective_to' in b) {
    if (b.effective_to != null && !validDay(b.effective_to)) { bad(res, 'effective_to must be YYYY-MM-DD'); return null; }
    out.effective_to = b.effective_to ?? null;
    if (out.effective_to && out.effective_from && !(out.effective_to > out.effective_from)) {
      bad(res, 'effective_to must be after effective_from'); return null;
    }
  }
  if ('body_template' in b) out.body_template = b.body_template == null ? null : String(b.body_template);
  if ('variables' in b) {
    if (!Array.isArray(b.variables)) { bad(res, 'variables must be an array'); return null; }
    out.variables = b.variables;
  }
  if ('source_ref' in b) out.source_ref = b.source_ref == null ? null : String(b.source_ref);
  if ('lawyer_opinion_ref' in b) out.lawyer_opinion_ref = b.lawyer_opinion_ref == null ? null : String(b.lawyer_opinion_ref).trim() || null;
  if ('status' in b) {
    if (!LEGAL_TEMPLATE_STATUSES.includes(b.status)) { bad(res, `status must be one of ${LEGAL_TEMPLATE_STATUSES.join(', ')}`); return null; }
    out.status = b.status;
  }
  return out;
}

const TRANSITIONS = {
  DRAFT: ['LAWYER_REVIEWED', 'RETIRED'],
  LAWYER_REVIEWED: ['ACTIVE', 'RETIRED'],
  ACTIVE: ['RETIRED'],
  RETIRED: [],
};

export const legalTemplatesRouter = Router({ mergeParams: true });
legalTemplatesRouter.use(requireAuth);
legalTemplatesRouter.use(permissionMiddleware);

legalTemplatesRouter.get('/', async (req, res) => {
  try {
    const db = getDb();
    const { limit, offset } = readPage(req.query);
    const clauses = ['(tenant_id IS NULL OR tenant_id = ?)'];
    const params = [req.user.tenant_id];
    if (req.query.code) { clauses.push('code = ?'); params.push(String(req.query.code)); }
    if (req.query.regime && LEGAL_REGIMES.includes(req.query.regime)) { clauses.push('regime = ?'); params.push(req.query.regime); }
    if (req.query.status && LEGAL_TEMPLATE_STATUSES.includes(req.query.status)) { clauses.push('status = ?'); params.push(req.query.status); }
    const where = clauses.join(' AND ');
    const total = await db.prepare(`SELECT COUNT(*)::int AS n FROM legal_templates WHERE ${where}`).getAsync(...params);
    const rows = await db.prepare(
      `SELECT * FROM legal_templates WHERE ${where} ORDER BY code, regime, version DESC LIMIT ? OFFSET ?`,
    ).allAsync(...params, limit, offset);
    withTotal(res, total?.n ?? 0);
    return res.json(rows);
  } catch (e) { return res.status(e.status || 500).json(errorBody(e)); }
});

legalTemplatesRouter.get('/resolve', async (req, res) => {
  try {
    const db = getDb();
    const regime = req.query.regime || 'post_2026_07';
    const asOf = validDay(req.query.as_of) ? req.query.as_of : businessToday();
    const template = await resolveLegalTemplate(db, { tenantId: req.user.tenant_id, code: req.query.code, regime, asOf });
    return res.json({ code: req.query.code || null, regime, as_of: asOf, template });
  } catch (e) { return res.status(e.status || 500).json(errorBody(e)); }
});

legalTemplatesRouter.post('/', ...CAN_MANAGE, async (req, res) => {
  const parsed = parseBody(req, res);
  if (!parsed) return undefined;
  // Cổng D3=b: tạo mới luôn là DRAFT — không có đường tắt sang ACTIVE.
  try {
    const db = getDb();
    const created = await withAudit(req, {
      action: 'CREATE', resourceType: 'legal_template', resourceId: null,
      context: { code: parsed.code, regime: parsed.regime },
      after: { code: parsed.code, regime: parsed.regime, status: 'DRAFT' },
      note: `Tạo mẫu biểu nháp ${parsed.code} (${parsed.regime})`,
    }, async (client) => {
      // Version kế tiếp theo (tenant, code) — trước đây cứng =1 nên tạo mẫu
      // thứ hai trùng khoá unique trả 500 (vòng 5 N13).
      const nextVersion = (await client.query(
        'SELECT COALESCE(MAX(version), 0) + 1 AS v FROM legal_templates WHERE tenant_id = $1 AND code = $2',
        [req.user.tenant_id, parsed.code],
      )).rows[0].v;
      const r = await client.query(
        `INSERT INTO legal_templates (tenant_id, code, regime, version, effective_from, effective_to, title_vi, body_template, variables, source_ref, status, lawyer_opinion_ref, created_by)
         VALUES ($1,$2,$3,$12,$4,$5,$6,$7,$8,$9,'DRAFT',$10,$11) RETURNING *`,
        [req.user.tenant_id, parsed.code, parsed.regime, parsed.effective_from, parsed.effective_to ?? null,
          parsed.title_vi, parsed.body_template ?? null, JSON.stringify(parsed.variables ?? []),
          parsed.source_ref ?? null, parsed.lawyer_opinion_ref ?? null, req.user.id, nextVersion],
      );
      return r.rows[0];
    });
    return res.status(201).json(created);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'Phiên bản mẫu biểu vừa bị tạo bởi người khác — thử lại', code: 'DUPLICATE_VERSION' });
    return res.status(e.status || 500).json(errorBody(e));
  }
});

legalTemplatesRouter.patch('/:id', ...CAN_MANAGE, async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id || '')) || Number(req.params.id) > 2147483647) {
    return res.status(404).json({ error: 'Legal template not found' });
  }
  const parsed = parseBody(req, res, { partial: true });
  if (!parsed) return undefined;
  try {
    const db = getDb();
    const updated = await withAudit(req, {
      action: 'UPDATE', resourceType: 'legal_template', resourceId: Number(req.params.id),
      context: { template_id: Number(req.params.id) },
      note: `Cập nhật mẫu biểu #${req.params.id}`,
    }, async (client) => {
      const cur = (await client.query(
        'SELECT * FROM legal_templates WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [req.params.id, req.user.tenant_id],
      )).rows[0];
      if (!cur) throw Object.assign(Error('Legal template not found'), { status: 404 });
      // Cổng D3 không cho xoá văn bản luật sư khi mẫu đang duyệt/phát hành,
      // kể cả khi không đổi trạng thái (vòng 5 N12).
      if ('lawyer_opinion_ref' in parsed && !parsed.lawyer_opinion_ref
        && ['LAWYER_REVIEWED', 'ACTIVE'].includes(cur.status)) {
        throw Object.assign(Error('Cổng phát hành D3: không xoá lawyer_opinion_ref khi mẫu đang duyệt/phát hành'), { status: 422, code: 'LAWYER_OPINION_REQUIRED' });
      }
      const next = parsed.status || cur.status;
      if (next !== cur.status) {
        if (!TRANSITIONS[cur.status]?.includes(next)) {
          throw Object.assign(Error(`Cannot move legal template from ${cur.status} to ${next}`), { status: 422, code: 'INVALID_TRANSITION' });
        }
        const opinionRef = parsed.lawyer_opinion_ref ?? cur.lawyer_opinion_ref;
        if ((next === 'LAWYER_REVIEWED' || next === 'ACTIVE') && !opinionRef) {
          throw Object.assign(Error('Cổng phát hành D3: cần lawyer_opinion_ref (văn bản luật sư) trước khi duyệt/phát hành mẫu'), { status: 422, code: 'LAWYER_OPINION_REQUIRED' });
        }
      }
      const merged = { ...cur, ...parsed };
      const fromDay = merged.effective_from instanceof Date
        ? `${merged.effective_from.getFullYear()}-${String(merged.effective_from.getMonth() + 1).padStart(2, '0')}-${String(merged.effective_from.getDate()).padStart(2, '0')}`
        : String(merged.effective_from || '');
      const toDay = merged.effective_to instanceof Date
        ? `${merged.effective_to.getFullYear()}-${String(merged.effective_to.getMonth() + 1).padStart(2, '0')}-${String(merged.effective_to.getDate()).padStart(2, '0')}`
        : String(merged.effective_to || '');
      if (merged.effective_to && !(toDay > fromDay)) {
        throw Object.assign(Error('effective_to must be after effective_from'), { status: 422 });
      }
      const r = await client.query(
        `UPDATE legal_templates
         SET code=$2, regime=$3, title_vi=$4, effective_from=$5, effective_to=$6,
             body_template=$7, variables=$8, source_ref=$9, status=$10, lawyer_opinion_ref=$11,
             updated_at=now()
         WHERE id=$1 AND tenant_id=$12 RETURNING *`,
        [cur.id, merged.code, merged.regime, merged.title_vi, merged.effective_from, merged.effective_to ?? null,
          merged.body_template ?? null, JSON.stringify(merged.variables ?? []), merged.source_ref ?? null,
          merged.status, merged.lawyer_opinion_ref ?? null, req.user.tenant_id],
      );
      return r.rows[0];
    });
    return res.json(updated);
  } catch (e) { return res.status(e.status || 500).json(errorBody(e)); }
});

// Phân giải cho một dự án: regime mặc định của dự án (projects.legal_regime).
export const projectLegalTemplatesRouter = Router({ mergeParams: true });
projectLegalTemplatesRouter.use(requireAuth);
projectLegalTemplatesRouter.use(permissionMiddleware);
projectLegalTemplatesRouter.use(requireProjectAccess());
projectLegalTemplatesRouter.get('/', async (req, res) => {
  try {
    const db = getDb();
    const proj = await db.prepare('SELECT legal_regime FROM projects WHERE id = ?').getAsync(req.params.id);
    const regime = proj?.legal_regime && LEGAL_REGIMES.includes(proj.legal_regime) ? proj.legal_regime : 'post_2026_07';
    const asOf = validDay(req.query.as_of) ? req.query.as_of : businessToday();
    const template = await resolveLegalTemplate(db, { tenantId: req.user.tenant_id, code: req.query.code, regime, asOf });
    return res.json({ project_id: Number(req.params.id), regime, as_of: asOf, template });
  } catch (e) { return res.status(e.status || 500).json(errorBody(e)); }
});
