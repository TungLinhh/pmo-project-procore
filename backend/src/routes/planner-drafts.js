import {explainPlanner} from '../lib/schedule-planner/explain.js';
import {Router} from 'express';
import {requireAuth} from '../lib/auth.js';
import {checkProjectAccess} from '../lib/project-access.js';
import {canAccess} from '../lib/permissions.js';
import {evaluateProposalAuthority} from '../lib/proposal-approval.js';
import {getDb} from '../db/index.js';
import {withAudit} from '../lib/with-audit.js';
import {readPage,withTotal} from '../lib/pagination.js';
import {errorBody} from '../lib/error-body.js';
import {intParam} from '../lib/params.js';
import {isTenantAiEnabled} from '../lib/ai/decisions.js';
import {prepareDraft,insertDraft,decideDraft,draftSummary} from '../lib/schedule-planner/drafts.js';
const router=Router({mergeParams:true});router.use(requireAuth);
router.use(async(req,res,next)=>{try{const pid=Number(req.params.id),role=req.user.is_ceo?'CEO':req.user.role.toUpperCase();if(!Number.isSafeInteger(pid)||!await checkProjectAccess(req.user,pid))return res.status(404).json({error:'Not found'});if(!await canAccess(role,'control',req.method==='GET'?'read':'write',pid,req.user.id))return res.status(403).json({error:'Planner permission required'});next();}catch(e){res.status(e.status||500).json(errorBody(e));}});
const lookup=req=>getDb().prepare('SELECT * FROM planner_drafts WHERE id=? AND project_id=? AND tenant_id=?').getAsync(intParam(req.params.draftId,{name:'draftId'}),Number(req.params.id),req.user.tenant_id);
router.get('/',async(req,res)=>{try{const {limit,offset}=readPage(req.query,{defaultLimit:25,maxLimit:100}),args=[req.user.tenant_id,Number(req.params.id)];const n=await getDb().prepare('SELECT count(*)::int n FROM planner_drafts WHERE tenant_id=? AND project_id=?').getAsync(...args);const rows=await getDb().prepare('SELECT id,status,reason,created_by,created_at,decided_at,baseline_id FROM planner_drafts WHERE tenant_id=? AND project_id=? ORDER BY id DESC LIMIT ? OFFSET ?').allAsync(...args,limit,offset);withTotal(res,n.n).json(rows);}catch(e){res.status(e.status||500).json(errorBody(e));}});
router.get('/:draftId',async(req,res)=>{try{const row=await lookup(req);if(!row)return res.status(404).json({error:'Not found'});res.json(draftSummary(row));}catch(e){res.status(e.status||500).json(errorBody(e));}});
router.get('/:draftId/activities',async(req,res)=>{try{const row=await lookup(req);if(!row)return res.status(404).json({error:'Not found'});const {limit,offset}=readPage(req.query,{defaultLimit:25,maxLimit:100}),activities=row.result.plan?.activities??[];withTotal(res,activities.length).json(activities.slice(offset,offset+limit));}catch(e){res.status(e.status||500).json(errorBody(e));}});
router.get('/:draftId/resources',async(req,res)=>{try{const row=await lookup(req);if(!row)return res.status(404).json({error:'Not found'});const {limit,offset}=readPage(req.query,{defaultLimit:25,maxLimit:100}),rows=row.result.resume?.resources??[];withTotal(res,rows.length).json(rows.slice(offset,offset+limit));}catch(e){res.status(e.status||500).json(errorBody(e));}});
router.post('/',async(req,res)=>{try{
 const key=req.get('Idempotency-Key'),body=req.body;
 if(typeof key!=='string'||!key.trim()||key.length>200||typeof body?.reason!=='string'||!body.reason.trim()||body.reason.length>2000||!body.request)return res.status(400).json({error:'Idempotency key, request and reason required'});
 const projectId=Number(req.params.id),tenantId=req.user.tenant_id,prepared=await prepareDraft({projectId,tenantId,request:body.request,option:body.option});
 const row=await withAudit(req,{action:'CREATE',resourceType:'planner_draft',context:{project_id:projectId}},client=>insertDraft(client,{projectId,tenantId,userId:req.user.id,key,body,prepared}));
 res.status(201).json(draftSummary(row));
}catch(e){res.status(e.status||500).json(errorBody(e));}});
router.patch('/:draftId/notices',async(req,res)=>{try{const row=await lookup(req);if(!row)return res.status(404).json({error:'Not found'});if(row.created_by!==req.user.id&&!evaluateProposalAuthority(req.user).allowed)return res.status(403).json({error:'Draft author or CEO/Admin required'});const {vi,en}=req.body||{};if(typeof vi!=='string'||typeof en!=='string'||vi.length>2000||en.length>2000)return res.status(422).json({error:'VI and EN notice text required'});const updated=await withAudit(req,{action:'DRAFT_NOTICE_EDIT',resourceType:'planner_draft',resourceId:row.id,context:{project_id:row.project_id}},async client=>{const r=await client.query("UPDATE planner_drafts SET result=jsonb_set(result,'{notices}',$1::jsonb) WHERE id=$2 AND status='DRAFT' RETURNING *",[JSON.stringify({vi,en,source:'USER_ENTERED'}),row.id]);if(!r.rows[0])throw Object.assign(Error('Draft already decided'),{status:409});return r.rows[0];});res.json(draftSummary(updated));}catch(e){res.status(e.status||500).json(errorBody(e));}});
router.post('/:draftId/explain',async(req,res)=>{try{if(!(await isTenantAiEnabled(req.user.tenant_id)))return res.status(403).json({error:'AI_DISABLED',message:'AI đã bị tắt cho đơn vị này bởi quản trị viên'});const row=await lookup(req);if(!row)return res.status(404).json({error:'Not found'});const answer=await explainPlanner({result:row.result,tenantId:req.user.tenant_id,modelOff:req.body?.model_off===true,requestId:req.id,locale:req.body?.locale==='vi'?'vi':'en'});res.json(answer);}catch(e){res.status(e.status||500).json(errorBody(e));}});
for(const decision of ['approve','reject'])router.post(`/:draftId/${decision}`,async(req,res)=>{
 if(!evaluateProposalAuthority(req.user).allowed)return res.status(403).json({error:'CEO/Admin approval required'});
 try{const projectId=Number(req.params.id),id=Number(req.params.draftId);if(!await lookup(req))return res.status(404).json({error:'Not found'});
 const row=await withAudit(req,{action:decision==='approve'?'APPLY':'REJECT',resourceType:'planner_draft',resourceId:id,context:{project_id:projectId}},client=>decideDraft(client,{id,projectId,tenantId:req.user.tenant_id,userId:req.user.id,reason:req.body?.reason,approve:decision==='approve'}));res.json(draftSummary(row));
 }catch(e){res.status(e.status||500).json(errorBody(e));}
});
export default router;
