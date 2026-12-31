// AI assistant: deterministic metric Q&A, narrative evidence and approved drafts.
// Numbers come from authorized metric functions; models return validated JSON.
// Mount: /api/ai. Enterprise flag on everything here.
import { Router } from 'express';
import { evaluateProposalAuthority } from '../lib/proposal-approval.js';
import { applyScheduleScenario } from './schedule-compress.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireFeature } from '../lib/entitlements.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { backfillTenant, retrieve } from '../lib/ai/retrieval.js';
import { answerDocuments } from '../lib/ai/doc-qa.js';
import { logAiDecision, isTenantAiEnabled } from '../lib/ai/decisions.js';
import { getProjectMetrics,metricModules } from '../lib/metrics/service.js';
import { retainAnswer } from '../lib/project-events.js';
import { answerMetricQuestion } from '../lib/ai/metric-qa.js';
import { metricDates } from './project-metrics.js';
import {
  PROGRESS_PROPOSAL_KIND, buildProgressProposal, progressFingerprint,
} from '../lib/ai/progress-proposal.js';
import { notify } from '../services/notify.js';
import { deriveStatus } from '../services/ingest/construction_schedule.js';
import { normalizeProgress } from '../lib/progress-presentation.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { intQuery } from '../lib/params.js';
import {composeMetricAnswer,routeMetricIntent} from '../lib/ai/metric-qa.js';
import {enqueueAnswer,isRateLimited} from '../lib/ai/answer-jobs.js';
import { aiLimiter,qaLimiter } from '../lib/rate-limit.js';
import { errorBody } from '../lib/error-body.js';
import { resolveRecordProvenance, summarizeSourceFiles } from '../lib/provenance.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);
router.use(requireFeature('ai-assistant'));

const isPrivileged = (u) => u.role === 'admin' || !!u.is_ceo;

async function canAccessDraft(user, draft) {
  if (draft.project_id == null) return isPrivileged(user);
  return checkProjectAccess(user, Number(draft.project_id));
}

function safeOutboundDraft(value) {
  return String(value || '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*(system|assistant|user|instruction|chỉ dẫn|system:)/i.test(line))
    .join('\n')
    .slice(0, 2000);
}

// Project-scoped metric Q&A. Narrative retrieval never supplies numeric answers.
router.post('/ask', qaLimiter, async (req,res)=>{
 const {question,project_id,locale}=req.body || {};
 if(typeof question!=='string'||!question.trim()||question.length>2000)return res.status(400).json({error:'question (1..2000 chars) required'});
 const projectId=Number(project_id);
 if(!Number.isSafeInteger(projectId)||projectId<=0)return res.status(400).json({error:'Select a project for verifiable metric answers'});
 if(!await checkProjectAccess(req.user,projectId))return res.status(404).json({error:'Not found'});
 // P0-8: công tắc tắt AI theo tenant (9999ci). Documents mode cần embed/model
 // nên chặn hẳn; metric mode suy giảm xuống deterministic (không gọi model)
 // thay vì chặn cả câu trả lời không cần AI.
 const aiEnabled = await isTenantAiEnabled(req.user.tenant_id);
 if(!aiEnabled && req.body.mode==='documents'){
  await logAiDecision({tenantId:req.user.tenant_id,projectId,userId:req.user.id,question:question.trim(),intent:'documents',outcome:'BLOCKED'});
  return res.status(403).json({error:'AI_DISABLED',message:'AI đã bị tắt cho đơn vị này bởi quản trị viên'});
 }
 const forcedModelOff = !aiEnabled;
 const controller=new AbortController();
 const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
 res.on('close',()=>{if(!res.writableEnded)controller.abort();});
 try{
  const fromQuestion=question.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const visibleModules=await metricModules(req.user,projectId);
  const bundle=await getProjectMetrics({tenantId:req.user.tenant_id,projectId,detailScope:req.body.activity_id!=null?`activity:${Number(req.body.activity_id)}`:req.body.department_id!=null?`department:${Number(req.body.department_id)}`:'project',...metricDates({since:req.body.since || fromQuestion}),visibleModules});
  if(req.body.department_id!=null || req.body.activity_id!=null){
   const departmentId=Number(req.body.department_id),activityId=Number(req.body.activity_id);
   const selected=req.body.activity_id!=null?bundle.activities.find(s=>s.scope.activity_id===activityId):bundle.departments.find(s=>s.scope.department_id===departmentId);
   if(!selected)return res.status(404).json({error:'Metric scope not found'});
   bundle.project=selected;
   const activityIds=new Set(req.body.activity_id!=null?[activityId]:bundle.activities.filter(a=>a.scope.department_id===departmentId).map(a=>a.scope.activity_id));
   bundle.narrative_records=bundle.narrative_records.filter(n=>activityIds.has(n.activity_id));
   bundle.workflow_records=bundle.workflow_records.filter(n=>activityIds.has(n.activity_id));
  }
  // P0-8 U1: mode documents — trả lời từ chunk retrieval (trích nguyên văn,
  // citation server dựng), không gọi model sinh văn tự do.
  let answer;
  if(req.body.mode==='documents'){
   const rows=await retrieve(req.user.tenant_id,{userId:req.user.id,role:req.user.role,bypass:isPrivileged(req.user),projectId,query:question.trim(),k:8,signal,requestId:req.requestId});
   answer=answerDocuments({rows,locale:locale==='en'?'en':'vi',asOf:bundle.as_of,formulaVersion:bundle.formula_version});
  } else {
   answer=!forcedModelOff&&req.aiRateLimited&&req.body.model_off!==true?await composeMetricAnswer({bundle,intent:routeMetricIntent(question),question:question.trim(),locale:locale==='en'?'en':'vi',narratives:bundle.narrative_records,generate:async()=>{throw Object.assign(Error('AI request rate limited'),{status:429,code:'AI_REQUEST_RATE_LIMITED'});}}):await answerMetricQuestion({bundle,user:req.user,question:question.trim(),locale:locale==='en'?'en':'vi',signal,requestId:req.requestId,modelOff:forcedModelOff===true||req.body.model_off===true});
  }
  if(isRateLimited(answer.fallback_reason)&&!signal.aborted)Object.assign(answer,await enqueueAnswer({user:req.user,projectId,modules:visibleModules,bundle,request:{question:question.trim(),locale:locale==='en'?'en':'vi',since:bundle.since,...(req.body.activity_id!=null?{activity_id:Number(req.body.activity_id)}:{}),...(req.body.department_id!=null?{department_id:Number(req.body.department_id)}:{})}}));
  const evidenceId=await retainAnswer({user:req.user,requestId:req.requestId,answer,bundle});
  await logAiDecision({tenantId:req.user.tenant_id,projectId,userId:req.user.id,question:question.trim(),intent:answer.intent||null,outcome:(answer.citations?.length?'ANSWERED':'REFUSED'),citationsCount:answer.citations?.length||0,evidenceId,provider:answer.provider||null,model:answer.model||null});
  const db = getDb();
  const enrichedCitations = await resolveRecordProvenance(db, req.user.tenant_id, answer.citations || []);
  let enrichedMetrics = answer.metrics;
  if (Array.isArray(answer.metrics) && answer.metrics.length > 0) {
    const allSrc = [];
    const seen = new Set();
    for (const m of answer.metrics) {
      for (const r of (m?.source_records || [])) {
        const k = `${r.resource_type}:${r.resource_id}`;
        if (!seen.has(k)) { seen.add(k); allSrc.push(r); }
      }
    }
    const resolvedAll = await resolveRecordProvenance(db, req.user.tenant_id, allSrc);
    const byKey = new Map(resolvedAll.map((r) => [`${r.resource_type}:${r.resource_id}`, r]));
    enrichedMetrics = answer.metrics.map((m) => ({
      ...m,
      source_records: (m?.source_records || []).map((r) => byKey.get(`${r.resource_type}:${r.resource_id}`) || r),
    }));
  }
  const sourceFiles = summarizeSourceFiles([
    ...enrichedCitations,
    ...(Array.isArray(enrichedMetrics) ? enrichedMetrics.flatMap((m) => m?.source_records || []) : []),
  ]);
  res.json({...answer,metrics:enrichedMetrics,citations:enrichedCitations,source_files:sourceFiles,evidence_id:evidenceId,request_id:req.requestId});
 }catch(e){if(!res.destroyed)res.status(e.status||500).json(errorBody(e));}
});

// POST /api/ai/tenant-setting — công tắc tắt AI theo tenant (admin/CEO).
router.post('/tenant-setting', aiLimiter, requireRole('admin', 'ceo'), async (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled (boolean) required' });
  const beforeEnabled = await isTenantAiEnabled(req.user.tenant_id);
  await withAudit(req, {
    action: 'AI_TENANT_SETTING', resourceType: 'tenant_ai_setting', resourceId: req.user.tenant_id,
    context: { tenant_id: req.user.tenant_id },
    before: { ai_enabled: beforeEnabled }, after: { ai_enabled: enabled },
    note: `${enabled ? 'Bật' : 'Tắt'} AI cho tenant ${req.user.tenant_id}`,
  }, async (client) => {
    await client.query('UPDATE tenants SET ai_enabled = $1 WHERE id = $2', [enabled, req.user.tenant_id]);
  });
  await logAiDecision({ tenantId: req.user.tenant_id, userId: req.user.id, question: `tenant-setting enabled=${enabled}`, intent: 'tenant_setting', outcome: 'ANSWERED' });
  res.json({ tenant_id: req.user.tenant_id, ai_enabled: enabled });
});

// POST /api/ai/progress-proposals — natural-language progress intake.
// This route creates a reviewable draft only. It never changes schedule rows.
router.post('/progress-proposals', aiLimiter, async (req, res) => {
  const projectId = Number(req.body?.project_id);
  if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'project_id required' });
  if (!(await checkProjectAccess(req.user, projectId))) return res.status(404).json({ error: 'Project not found' });
  if (!(await isTenantAiEnabled(req.user.tenant_id))) {
    await logAiDecision({ tenantId: req.user.tenant_id, projectId, userId: req.user.id, question: 'progress-proposals', intent: 'progress_proposals', outcome: 'BLOCKED' });
    return res.status(403).json({ error: 'AI_DISABLED', message: 'AI đã bị tắt cho đơn vị này bởi quản trị viên' });
  }
  try {
    const proposal = await buildProgressProposal({
      tenantId: req.user.tenant_id,
      projectId,
      user: req.user,
      body: req.body || {},
      idempotencyKey: req.get('Idempotency-Key') || null,
    });
    const explicitTarget = req.body?.work_item_id != null || req.body?.schedule_item_id != null;
    if (explicitTarget && !proposal.payload.target) {
      return res.status(404).json({ error: 'Work item not found' });
    }
    const result = await withAudit(req, {
      action: 'AI_PROPOSAL_CREATE', resourceType: 'ai_progress_proposal',
      context: { project_id: projectId, lifecycle: proposal.lifecycle },
      before: null, after: { kind: proposal.kind, lifecycle: proposal.lifecycle, title: proposal.title },
      note: `AI tạo progress proposal: ${proposal.title}`, defer: true,
    }, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [proposal.idempotencyKey]);
      const existing = (await client.query(
        `SELECT * FROM ai_drafts
         WHERE tenant_id = $1 AND kind = $2 AND payload->>'idempotency_key' = $3
         ORDER BY id LIMIT 1`,
        [req.user.tenant_id, PROGRESS_PROPOSAL_KIND, proposal.idempotencyKey],
      )).rows[0];
      if (existing) return { value: { ...existing, replayed: true }, resource_id: existing.id };
      const inserted = (await client.query(
        `INSERT INTO ai_drafts (tenant_id, project_id, kind, title, body, payload)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.user.tenant_id, projectId, PROGRESS_PROPOSAL_KIND, proposal.title, proposal.body, JSON.stringify(proposal.payload)],
      )).rows[0];
      return { value: inserted, resource_id: inserted.id };
    });
    const row = result;
    res.status(row.replayed ? 200 : 201).json({ proposal: row, replayed: !!row.replayed });
  } catch (error) {
    res.status(error.status || 500).json(errorBody(error));
  }
});

// GET /api/ai/progress-proposals?project_id=&status= — scoped proposal inbox.
router.get('/progress-proposals', async (req, res) => {
  const db = getDb();
  const projectId = intQuery(req.query.project_id, { name: 'project_id' }) ?? null;
  if (projectId && !(await checkProjectAccess(req.user, projectId))) return res.status(404).json({ error: 'Project not found' });
  const status = req.query.status || 'pending';
  if (!['pending', 'approved', 'dismissed'].includes(status)) return res.status(400).json({ error: 'bad status' });
  const params = [req.user.tenant_id, PROGRESS_PROPOSAL_KIND, status];
  let projectClause = '';
  if (projectId) { params.push(projectId); projectClause = ' AND d.project_id = $4'; }
  const rows = await db.prepare(
    `SELECT d.*, p.code AS project_code FROM ai_drafts d
     LEFT JOIN projects p ON p.id = d.project_id
     WHERE d.tenant_id = $1 AND d.kind = $2 AND d.status = $3${projectClause}
     ORDER BY d.created_at DESC LIMIT 200`
  ).allAsync(...params);
  const visible = [];
  for (const row of rows) if (await canAccessDraft(req.user, row)) visible.push(row);
  res.json(visible.slice(0, 100));
});

router.get('/progress-proposals/:id', async (req, res) => {
  const db = getDb();
  const row = await db.prepare(
    `SELECT d.*, p.code AS project_code FROM ai_drafts d
     LEFT JOIN projects p ON p.id = d.project_id
     WHERE d.id = ? AND d.tenant_id = ? AND d.kind = ?`,
  ).getAsync(req.params.id, req.user.tenant_id, PROGRESS_PROPOSAL_KIND);
  if (!row || !(await canAccessDraft(req.user, row))) return res.status(404).json({ error: 'Not found' });
  res.json(row);
});

// POST /api/ai/progress-proposals/:id/apply — CEO/Admin only, optimistic lock.
export async function applyProgressProposal(req, res) {
  if (!evaluateProposalAuthority(req.user).allowed) return res.status(403).json({ error: 'CEO/Admin approval required' });
  const db = getDb();
  const row = await db.prepare(
    `SELECT * FROM ai_drafts WHERE id = ? AND tenant_id = ? AND kind = ?`,
  ).getAsync(req.params.id, req.user.tenant_id, PROGRESS_PROPOSAL_KIND);
  if (!row || !(await canAccessDraft(req.user, row))) return res.status(404).json({ error: 'Not found' });
  let payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : (row.payload || {});
  if (row.status !== 'pending' || payload.lifecycle !== 'proposed') {
    if (row.status === 'approved' && payload.lifecycle === 'applied') {
      return res.json({ proposal: row, replayed: true });
    }
    return res.status(409).json({ error: `proposal is ${payload.lifecycle || row.status}` });
  }
  const targetId = Number(payload.target?.id);
  if (!Number.isInteger(targetId)) return res.status(422).json({ error: 'proposal has no valid target' });
  const result = await withAudit(req, {
    action: 'AI_PROPOSAL_APPLY', resourceType: 'ai_progress_proposal', resourceId: Number(row.id),
    context: { project_id: row.project_id, target_id: targetId },
    before: payload.before || null, after: payload.after || null,
    note: `Apply progress proposal #${row.id}`, defer: true,
  }, async (client) => {
    const locked = (await client.query(
      `SELECT * FROM ai_drafts WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [row.id, req.user.tenant_id],
    )).rows[0];
    if (!locked) throw Object.assign(new Error('Proposal not found'), { status: 404 });
    const lockedPayload = typeof locked.payload === 'string' ? JSON.parse(locked.payload) : (locked.payload || {});
    payload = lockedPayload;
    if (locked.status === 'approved' && lockedPayload.lifecycle === 'applied') {
      return { value: { proposal: locked, replayed: true }, resource_id: locked.id };
    }
    if (locked.status !== 'pending' || lockedPayload.lifecycle !== 'proposed') {
      throw Object.assign(new Error('Proposal changed; reload and retry'), { status: 409 });
    }
    const current = (await client.query(
      `SELECT id, project_id, code, name_vi, progress_pct, NULL::text AS status,
              planned_start_date, planned_end_date, updated_at
       FROM work_items WHERE id = $1 AND project_id = $2 FOR UPDATE`, [targetId, row.project_id],
    )).rows[0];
    if (!current) throw Object.assign(new Error('Work item not found'), { status: 404 });
    const schedules = (await client.query(
      `SELECT id, project_id, work_item_id, name_vi, progress_pct, status,
              plan_start_date, plan_end_date, created_at AS updated_at
       FROM construction_schedule_items WHERE project_id = $1 AND work_item_id = $2 ORDER BY id`,
      [row.project_id, targetId],
    )).rows;
    const currentFingerprint = progressFingerprint(current, schedules);
    if (!payload.fingerprint || currentFingerprint !== payload.fingerprint) {
      const stalePayload = { ...payload, lifecycle: 'stale', stale_at: new Date().toISOString(), current_fingerprint: currentFingerprint };
      await client.query('UPDATE ai_drafts SET payload = $1 WHERE id = $2', [JSON.stringify(stalePayload), row.id]);
      return { value: { stale: true, proposal_id: row.id, current_fingerprint: currentFingerprint }, resource_id: row.id, before: payload.before, after: payload.after };
    }
    const proposed = Number(payload.after?.progress_pct);
    if (!Number.isFinite(proposed) || proposed < 0 || proposed > 1) {
      throw Object.assign(new Error('proposal progress_pct is invalid'), { status: 422 });
    }
    await client.query('UPDATE work_items SET progress_pct = $1, updated_at = now() WHERE id = $2 AND project_id = $3', [proposed, targetId, row.project_id]);
    for (const schedule of schedules) {
      // `status` phải đi theo `progress_pct`. Đường ghi tay ở
      // `routes/projects.js:366` gọi `deriveStatus(progress_pct, …)`; đường này thì
      // không, nên hạng mục AI apply lên 100% vẫn mang `status='IN_PROGRESS'` — mọi
      // nơi lọc/hiển thị theo cột `status` (UI, `pillar-sim`, `schedule-compress`)
      // đọc sai. `rollback` bên dưới cũng phải khôi phục cả hai, không chỉ tiến độ.
      await client.query(
        'UPDATE construction_schedule_items SET progress_pct = $1, status = $2 WHERE id = $3 AND project_id = $4',
        [proposed, deriveStatus(proposed, schedule.actual_end_date), schedule.id, row.project_id],
      );
    }
    const appliedPayload = { ...payload, lifecycle: 'applied', applied_at: new Date().toISOString(), applied_by: req.user.id };
    const updated = (await client.query(
      `UPDATE ai_drafts SET status = 'approved', decided_at = now(), payload = $1 WHERE id = $2 AND status = 'pending' RETURNING *`,
      [JSON.stringify(appliedPayload), row.id],
    )).rows[0];
    return {
      value: { proposal: updated, changed: 1 + schedules.length, replayed: false },
      resource_id: row.id,
      before: payload.before || null,
      after: { ...(payload.after || {}), work_item_id: targetId, schedule_item_ids: schedules.map((s) => s.id) },
    };
  });
  if (result.stale) return res.status(409).json({ error: 'Dữ liệu đã thay đổi sau preview; hãy tạo proposal mới', code: 'STALE_PROPOSAL', proposal_id: result.proposal_id });
  res.json(result);
}
router.post('/progress-proposals/:id/apply', requireRole('admin', 'ceo'), applyProgressProposal);

// POST /api/ai/progress-proposals/:id/rollback — reverse an applied progress proposal.
router.post('/progress-proposals/:id/rollback', requireRole('admin', 'ceo'), async (req, res) => {
  const db = getDb();
  const row = await db.prepare(
    `SELECT * FROM ai_drafts WHERE id = ? AND tenant_id = ? AND kind = ?`,
  ).getAsync(req.params.id, req.user.tenant_id, PROGRESS_PROPOSAL_KIND);
  if (!row || !(await canAccessDraft(req.user, row))) return res.status(404).json({ error: 'Not found' });
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : (row.payload || {});
  if (row.status !== 'approved' || payload.lifecycle !== 'applied') return res.status(409).json({ error: 'only applied progress proposals can be rolled back' });
  const targetId = Number(payload.target?.id);
  if (!Number.isInteger(targetId) || !payload.before) return res.status(422).json({ error: 'proposal has no rollback state' });
  try {
    const result = await withAudit(req, {
      action: 'AI_PROPOSAL_ROLLBACK', resourceType: 'ai_progress_proposal', resourceId: Number(row.id),
      context: { project_id: row.project_id, target_id: targetId },
      before: payload.after || null, after: payload.before || null,
      note: `Rollback progress proposal #${row.id}`, defer: true,
    }, async (client) => {
      const current = (await client.query(
        `SELECT id, project_id, progress_pct FROM work_items WHERE id = $1 AND project_id = $2 FOR UPDATE`,
        [targetId, row.project_id],
      )).rows[0];
      if (!current) throw Object.assign(new Error('Work item not found'), { status: 404 });
      if (Math.abs(Number(current.progress_pct) - Number(payload.after?.progress_pct)) > 0.0001) {
        throw Object.assign(new Error('Dữ liệu đã thay đổi sau apply; không thể rollback tự động'), { status: 409 });
      }
      const beforeFraction = Number(payload.before?.progress_pct);
      // The stored column may still hold a legacy 0..100 value: validate the
      // normalized fraction, then restore the RAW value so rollback gives back
      // exactly what was there (no silent rewrite of stored data).
      if (!Number.isFinite(beforeFraction) || normalizeProgress(beforeFraction) == null) {
        throw Object.assign(new Error('rollback state is invalid'), { status: 422 });
      }
      await client.query('UPDATE work_items SET progress_pct = $1, updated_at = now() WHERE id = $2 AND project_id = $3', [beforeFraction, targetId, row.project_id]);
      const schedules = (await client.query(
        'SELECT id, actual_end_date FROM construction_schedule_items WHERE project_id = $1 AND work_item_id = $2 ORDER BY id',
        [row.project_id, targetId],
      )).rows;
      for (const schedule of schedules) {
        // Cùng lý do với `apply`: khôi phục `status` theo tiến độ trả về, nếu không
        // hạng mục vừa apply lên 100% (thành `DONE`) sẽ quay về tiến độ cũ nhưng vẫn
        // mang `status='DONE'` — hỏng ngược lại.
        await client.query(
          'UPDATE construction_schedule_items SET progress_pct = $1, status = $2 WHERE id = $3 AND project_id = $4',
          [beforeFraction, deriveStatus(beforeFraction, schedule.actual_end_date), schedule.id, row.project_id],
        );
      }
      const rolledPayload = { ...payload, lifecycle: 'rolled_back', rolled_back_at: new Date().toISOString(), rolled_back_by: req.user.id };
      const updated = (await client.query(
        'UPDATE ai_drafts SET payload = $1 WHERE id = $2 RETURNING *', [JSON.stringify(rolledPayload), row.id],
      )).rows[0];
      return { value: { proposal: updated, changed: 1 + schedules.length }, resource_id: row.id };
    });
    res.json(result);
  } catch (error) {
    res.status(error.status || 500).json(errorBody(error));
  }
});

// POST /api/ai/backfill (admin/CEO) — embed missing rows for current model.
router.post('/backfill', aiLimiter, requireRole('admin', 'ceo'), async (req, res) => {
  if (!(await isTenantAiEnabled(req.user.tenant_id))) return res.status(403).json({ error: 'AI_DISABLED', message: 'AI đã bị tắt cho đơn vị này bởi quản trị viên' });
  try {
    const out = await backfillTenant(req.user.tenant_id, { batch: 100 });
    await withAudit(req, {
      action: 'AI_BACKFILL', resourceType: 'ai_index', resourceId: req.user.tenant_id,
      after: out, note: `AI backfill: ${out.embedded}/${out.corpus} (${out.model})`,
    }, null);
    res.json(out);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// GET /api/ai/drafts?status=pending — approval inbox for agent drafts.
router.get('/drafts', async (req, res) => {
  const db = getDb();
  const { status = 'pending' } = req.query;
  if (!['pending', 'approved', 'dismissed'].includes(status)) return res.status(400).json({ error: 'bad status' });
  // T50: lọc dự án server-side (?project_id=). Sai định dạng → 400, không im lặng.
  let projectId = null;
  if (req.query.project_id !== undefined && req.query.project_id !== '') {
    projectId = Number(req.query.project_id);
    if (!Number.isSafeInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'project_id must be a positive integer' });
  }
  const rows = await db.prepare(
    `SELECT d.*, p.code AS project_code FROM ai_drafts d LEFT JOIN projects p ON p.id = d.project_id
     WHERE d.tenant_id = ? AND d.status = ?${projectId ? ' AND d.project_id = ?' : ''} ORDER BY d.created_at DESC LIMIT 200`
  ).allAsync(...(projectId ? [req.user.tenant_id, status, projectId] : [req.user.tenant_id, status]));
  const visible = [];
  for (const row of rows) {
    if (await canAccessDraft(req.user, row)) visible.push(row);
  }
  res.json(visible.slice(0, 100));
});

// POST /api/ai/drafts/:id/approve — human clicks: notify owner, mark approved.
// All AI decisions share CEO/Admin authority; schedule/progress approval applies the draft.
router.post('/drafts/:id/approve', async (req, res) => {
  const db = getDb();
  const d = await db.prepare('SELECT * FROM ai_drafts WHERE id = ? AND tenant_id = ?').getAsync(req.params.id, req.user.tenant_id);
  if (!d) return res.status(404).json({ error: 'Not found' });
  if (!(await canAccessDraft(req.user, d))) return res.status(404).json({ error: 'Not found' });
  if (!evaluateProposalAuthority(req.user).allowed) return res.status(403).json({ error: 'CEO/Admin approval required' });
  if (d.kind === PROGRESS_PROPOSAL_KIND) return applyProgressProposal(req,res);
  if (d.kind === 'schedule_replan') {
    const scenarioId = d.payload?.scenario_id;
    if (!Number.isInteger(scenarioId)) return res.status(422).json({ error: 'Draft has no scenario' });
    req.params.id = String(scenarioId);
    return applyScheduleScenario(req,res);
  }
  if (d.status !== 'pending') return res.status(409).json({ error: `already ${d.status}` });
  try {
    await withAudit(req, {
      action: 'AI_DRAFT_APPROVE', resourceType: 'ai_draft', resourceId: Number(d.id),
      context: { kind: d.kind, project_id: d.project_id },
      before: { status: 'pending' }, after: { status: 'approved' },
      note: `Duyệt draft AI: ${d.title}`,
    }, async (client) => {
      // `AND status = 'pending'` + kiểm `rowCount`: trước đây kiểm tra `d.status` chỉ
      // nằm ngoài transaction, còn UPDATE thì ghi không kèm điều kiện. Hai người bấm
      // Duyệt và Bỏ qua cùng lúc (hộp thư có cả hai nút trên **mọi** dòng) thì cả hai
      // cùng qua kiểm tra, cùng commit, và kẻ thua **ghi đè** kẻ thắng — một đề xuất
      // timeline đã được CEO duyệt biến thành `dismissed` mà 409 không bao giờ nổi,
      // nên giao diện báo thành công cho cả hai. Mọi route trạng thái khác trong repo
      // đều viết `AND status = ...` (xem `routes/shop.js:299`, `routes/sync.js:112`).
      const claimed = await client.query(
        `UPDATE ai_drafts SET status = 'approved', decided_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`,
        [d.id],
      );
      if (!claimed.rows[0]) throw Object.assign(new Error('already decided by another request'), { status: 409 });
      return { ok: true };
    });
    const payload = typeof d.payload === 'string' ? JSON.parse(d.payload) : (d.payload || {});
    if (payload.notify_user_id) {
      await notify({
        userId: payload.notify_user_id, tenantId: req.user.tenant_id,
        title: safeOutboundDraft(d.title), body: safeOutboundDraft(d.body), severity: payload.severity || 'warning',
        resourceType: payload.resource_type || null, resourceId: payload.resource_id || null,
        projectId: d.project_id,
      }).catch(() => {});
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// POST /api/ai/drafts/:id/dismiss — audit-logged, no side effects.
// schedule_replan dismiss is ALSO admin/CEO-only: anyone dismissing could
// silently kill a CEO-pending timeline proposal. Other kinds stay open.
router.post('/drafts/:id/dismiss', async (req, res) => {
  const db = getDb();
  const d = await db.prepare('SELECT * FROM ai_drafts WHERE id = ? AND tenant_id = ?').getAsync(req.params.id, req.user.tenant_id);
  if (!d) return res.status(404).json({ error: 'Not found' });
  if (!(await canAccessDraft(req.user, d))) return res.status(404).json({ error: 'Not found' });
  if (d.status !== 'pending') return res.status(409).json({ error: `already ${d.status}` });
  if (d.kind === 'schedule_replan') {
    const held = new Set([req.user.role, ...(req.user.is_ceo ? ['ceo'] : [])]);
    if (!held.has('admin') && !held.has('ceo')) {
      return res.status(403).json({ error: 'Forbidden. Chỉ CEO/Admin bỏ đề xuất timeline.' });
    }
  }
  try {
    await withAudit(req, {
      action: 'AI_DRAFT_DISMISS', resourceType: 'ai_draft', resourceId: Number(d.id),
      before: { status: 'pending' }, after: { status: 'dismissed' },
      note: `Bỏ draft AI: ${d.title}`,
    }, async (client) => {
      // Cùng lý do với `approve` — xem ghi chú ở đó.
      const claimed = await client.query(
        `UPDATE ai_drafts SET status = 'dismissed', decided_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`,
        [d.id],
      );
      if (!claimed.rows[0]) throw Object.assign(new Error('already decided by another request'), { status: 409 });
      return { ok: true };
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
