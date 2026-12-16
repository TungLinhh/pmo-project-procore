import {presentMetrics} from '../lib/metrics/presentation.js';
import {collectDataQuality} from '../lib/data-quality.js';
import { Router } from 'express';
import { dashboardMetrics,invalidateDashboardMetrics } from '../lib/metrics/dashboard-cache.js';
import { businessDate } from '../lib/metrics/calculate.js';
import { addDaysStr, parseDateOnly } from '../lib/dates.js';
import { requireAuth } from '../lib/auth.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { evaluateProposalAuthority } from '../lib/proposal-approval.js';
import { getDb } from '../db/index.js';
import { getProjectMetrics,metricModules,METRIC_SOURCE_TABLES } from '../lib/metrics/service.js';
import {tx} from '../lib/tx.js';
import {lockPlannerSources,plannerFingerprint} from '../lib/schedule-planner/drafts.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';
import { resolveRecordProvenance, summarizeSourceFiles } from '../lib/provenance.js';
const router=Router({mergeParams:true});
router.use(requireAuth);
router.use(async(req,res,next)=>{
 const id=Number(req.params.id);
 if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:'Valid project id required'});
 if(!await checkProjectAccess(req.user,id))return res.status(404).json({error:'Not found'});
 next();
});
export function metricDates(query={}){
 const date=businessDate();
 const since=query.since || addDaysStr(date,-7);
 if(!parseDateOnly(since)||since>date||Date.parse(date)-Date.parse(since)>36600*86400000)throw Object.assign(Error('since must be a valid past date within supported history'),{status:400});
 // A current-state store cannot reconstruct a complete historical status across all four pillars.
 if(query.as_of && String(query.as_of).slice(0,10)!==date)throw Object.assign(Error('Historical all-pillar as_of is unavailable; use since for change history'),{status:422});
 return {asOf:new Date().toISOString(),since};
}
router.get(['/metrics','/data-quality'],async(req,res)=>{
 try{const modules=await metricModules(req.user,Number(req.params.id));const dates=metricDates(req.query);const generation=(await getDb().prepare("SELECT COUNT(*)::text||':'||COALESCE(MAX(id),0)::text AS revision FROM project_history_events WHERE tenant_id=? AND (project_id=? OR project_id IS NULL) AND source_table=ANY(?::text[])").getAsync(req.user.tenant_id,Number(req.params.id),METRIC_SOURCE_TABLES)).revision;const args={tenantId:req.user.tenant_id,projectId:Number(req.params.id),...dates,visibleModules:modules,detailScope:req.query.section==='full'?'full':['activity','department'].includes(req.query.section)?`${req.query.section}:${Number(req.query[`${req.query.section}_id`])}`:req.query.section==='evidence'?String(req.query.metric_id||'').split(':').slice(0,2).join(':'):'project'};const {bundle,hit}=await dashboardMetrics({...args,userId:req.user.id,date:businessDate(dates.asOf),generation},()=>getProjectMetrics(args),{fresh:req.query.fresh==='1',select:b=>req.path==='/data-quality'?{...b.data_quality,as_of:b.as_of,formula_version:b.formula_version}:presentMetrics(b,req.query)});res.set('X-Metrics-Cache',hit?'HIT':'MISS');res.set('Cache-Control','private, no-store');
 // `/metrics` giữ nguyên bundle. `/data-quality` bổ sung khối `actions` gồm
 // dòng cụ thể + deep-link cho màn "Chất lượng dữ liệu"; các trường metrics cũ
 // vẫn còn để không phá consumer hiện có.
 const payload=req.path==='/data-quality'?{...bundle,actions:await collectDataQuality(req.user.tenant_id,Number(req.params.id),{limit:req.query.limit})}:bundle;
 if(req.path==='/metrics' && req.query.section==='evidence' && Array.isArray(payload?.rows)){
  const enrichedRows=await resolveRecordProvenance(getDb(),req.user.tenant_id,payload.rows);
  payload.rows=enrichedRows;
  payload.source_files=summarizeSourceFiles(enrichedRows);
 }
 res.json(payload);
 }catch(e){res.status(e.status||500).json(errorBody(e));}
});
const canNorm=user=>evaluateProposalAuthority(user).allowed || user.role==='pmo';
router.get('/manual-norms',async(req,res)=>{
 try{const rows=await getDb().prepare(`SELECT n.*,u.name AS owner_name FROM manual_productivity_norms n JOIN users u ON u.id=n.owner_id
 WHERE n.project_id=? AND n.tenant_id=? ORDER BY n.trade,n.unit,n.version DESC`).allAsync(req.params.id,req.user.tenant_id);res.json(rows);}catch(e){res.status(e.status||500).json(errorBody(e));}
});
router.post('/manual-norms',async(req,res)=>{
 if(!canNorm(req.user))return res.status(403).json({error:'CEO/Admin or assigned PMO required'});
 const b=req.body || {}, n=Number(b.output_per_worker_day), owner=Number(b.owner_id);
 if(typeof b.trade!=='string'||!b.trade.trim()||b.trade.length>200||typeof b.unit!=='string'||!b.unit.trim()||b.unit.length>40||!Number.isFinite(n)||n<=0||n>1e12||!['RECORDED','USER_ENTERED','ASSUMED'].includes(b.source_tag)||!['High','Medium','Low'].includes(b.confidence)||!Number.isSafeInteger(owner)||owner<=0)return res.status(400).json({error:'Trade, unit, positive output per worker-day, source tag, confidence and owner required'});
 try{const row=await withAudit(req,{defer:true,action:'CREATE',resourceType:'manual_productivity_norm',context:{project_id:Number(req.params.id)},note:'Record a new manual norm version'},async client=>{
  await client.query('SELECT id FROM projects WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[req.params.id,req.user.tenant_id]);
  const valid=(await client.query(`SELECT u.id FROM users u WHERE u.id=$1 AND u.tenant_id=$2 AND (u.role='admin' OR u.is_ceo OR EXISTS(SELECT 1 FROM project_members m WHERE m.project_id=$3 AND m.user_id=u.id))`,[owner,req.user.tenant_id,req.params.id])).rows[0];
  if(!valid)throw Object.assign(Error('Norm owner not in this project/tenant'),{status:404});
  const version=(await client.query('SELECT COALESCE(MAX(version),0)+1 AS version FROM manual_productivity_norms WHERE tenant_id=$1 AND project_id=$2 AND trade=$3 AND unit=$4',[req.user.tenant_id,req.params.id,b.trade.trim(),b.unit.trim()])).rows[0].version;
  const result=(await client.query(`INSERT INTO manual_productivity_norms(tenant_id,project_id,trade,unit,output_per_worker_day,source_tag,confidence,owner_id,source_note,version,created_by)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,[req.user.tenant_id,req.params.id,b.trade.trim(),b.unit.trim(),n,b.source_tag,b.confidence,owner,String(b.source_note || '').slice(0,2000),version,req.user.id])).rows[0];
  return {value:result,resource_id:result.id,before:null,after:result};
 });invalidateDashboardMetrics(req.user.tenant_id,Number(req.params.id));res.status(201).json(row);}catch(e){res.status(e.status||500).json(errorBody(e));}
});
// Preflight for a human policy/weight signature. No business change is made here.
router.get('/metric-policy',async(req,res)=>{
 try{const projectId=Number(req.params.id),tenantId=req.user.tenant_id;const result=await tx(async client=>{await lockPlannerSources(client,projectId);return{policy:(await client.query('SELECT * FROM project_metric_policies WHERE project_id=$1 AND tenant_id=$2',[projectId,tenantId])).rows[0]||null,fingerprint:await plannerFingerprint(client,projectId,tenantId)};});res.set('Cache-Control','private, no-store').json(result);}catch(e){res.status(e.status||500).json(errorBody(e));}
});
function signatureContext(req){
 if(typeof req.body?.fingerprint!=='string'||! /^[a-f0-9]{64}$/.test(req.body.fingerprint))throw Object.assign(Error('Source fingerprint required; refresh metric-policy before signing'),{status:422});
 const reason=typeof req.body.reason==='string'?req.body.reason.trim():'';
 if(!reason||reason.length>2000)throw Object.assign(Error('Self-approval requires a reason of at most 2000 characters'),{status:422});
 return{project_id:Number(req.params.id),author:req.user.id,approver:req.user.id,self_approved:true,reason};
}
async function recheckSignature(client,req){await lockPlannerSources(client,Number(req.params.id));if(req.body.fingerprint!==await plannerFingerprint(client,Number(req.params.id),req.user.tenant_id))throw Object.assign(Error('Sources changed; review policy and weights again'),{status:409});}
router.put('/metric-policy',async(req,res)=>{
 if(!evaluateProposalAuthority(req.user).allowed)return res.status(403).json({error:'CEO/Admin policy signature required'});
 const b=req.body || {}, days=b.working_weekdays;
 if(b.baseline_id!=null && (!Number.isSafeInteger(b.baseline_id)||b.baseline_id<=0))return res.status(400).json({error:'Valid baseline id required'});
 if(b.planned_curve_approved===true && (!b.baseline_id || !days))return res.status(400).json({error:'Signed planned curve requires a baseline and calendar'});
 if(days!=null && (!Array.isArray(days)||!days.length||days.some(d=>!Number.isInteger(d)||d<1||d>7)||new Set(days).size!==days.length||typeof b.calendar_source!=='string'||!b.calendar_source.trim()))return res.status(400).json({error:'Explicit working weekdays and calendar source required'});
 if(b.dataset_scope && !['UNKNOWN','DEMO_SNAPSHOT','PARTIAL_CLIENT','FULL_CLIENT'].includes(b.dataset_scope))return res.status(400).json({error:'Invalid dataset scope'});
 try{const row=await withAudit(req,{action:'UPDATE',resourceType:'metric_policy',resourceId:Number(req.params.id),context:signatureContext(req),after:b,note:'CEO/Admin signs metric policy'},async client=>{
  await recheckSignature(client,req);
  if(b.baseline_id && !(await client.query('SELECT id FROM schedule_baselines WHERE id=$1 AND project_id=$2 AND is_current AND applied_at IS NOT NULL',[b.baseline_id,req.params.id])).rowCount)throw Object.assign(Error('Official baseline not found'),{status:404});
  return (await client.query(`INSERT INTO project_metric_policies(project_id,tenant_id,working_weekdays,calendar_source,owner_id,baseline_id,planned_curve_approved,dataset_scope,dataset_note)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(project_id) DO UPDATE SET working_weekdays=EXCLUDED.working_weekdays,calendar_source=EXCLUDED.calendar_source,owner_id=EXCLUDED.owner_id,baseline_id=EXCLUDED.baseline_id,planned_curve_approved=EXCLUDED.planned_curve_approved,dataset_scope=EXCLUDED.dataset_scope,dataset_note=EXCLUDED.dataset_note,updated_at=now() RETURNING *`,[req.params.id,req.user.tenant_id,days || null,b.calendar_source || null,req.user.id,b.baseline_id || null,b.planned_curve_approved===true,b.dataset_scope || 'UNKNOWN',String(b.dataset_note || '').slice(0,2000)])).rows[0];
 });invalidateDashboardMetrics(req.user.tenant_id,Number(req.params.id));res.json(row);}catch(e){res.status(e.status||500).json(errorBody(e));}
});
router.put('/metric-inputs',async(req,res)=>{
 if(!evaluateProposalAuthority(req.user).allowed)return res.status(403).json({error:'CEO/Admin weight signature required'});
 const rows=req.body?.rows;
 if(!Array.isArray(rows)||!rows.length||rows.length>1000||rows.some(r=>!Number.isSafeInteger(r.schedule_item_id)||typeof r.is_leaf!=='boolean'||(r.department_id!=null&&(!Number.isSafeInteger(r.department_id)||r.department_id<=0))||(r.weight!=null&&(!Number.isFinite(Number(r.weight))||Number(r.weight)<=0))||!['APPROVED','ASSUMED'].includes(r.weight_status)))return res.status(400).json({error:'Rows need activity id, leaf flag, valid weight and explicit weight status'});
 try{const result=await withAudit(req,{action:'UPDATE',resourceType:'activity_metric_input',resourceId:Number(req.params.id),context:signatureContext(req),after:{rows},note:'CEO/Admin records activity metrics inputs'},async client=>{
  await recheckSignature(client,req);
  const out=[];
  for(const r of rows){
   if(!(await client.query('SELECT id FROM construction_schedule_items WHERE id=$1 AND project_id=$2',[r.schedule_item_id,req.params.id])).rowCount)throw Object.assign(Error('Activity not found'),{status:404});
   if(r.department_id && !(await client.query('SELECT id FROM departments WHERE id=$1 AND tenant_id=$2',[r.department_id,req.user.tenant_id])).rowCount)throw Object.assign(Error('Department not found'),{status:404});
   out.push((await client.query(`INSERT INTO activity_metric_inputs(tenant_id,project_id,schedule_item_id,department_id,is_leaf,weight,weight_status,weight_signed_by)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(schedule_item_id) DO UPDATE SET department_id=EXCLUDED.department_id,is_leaf=EXCLUDED.is_leaf,weight=EXCLUDED.weight,weight_status=EXCLUDED.weight_status,weight_signed_by=EXCLUDED.weight_signed_by,updated_at=now() RETURNING *`,[req.user.tenant_id,req.params.id,r.schedule_item_id,r.department_id || null,r.is_leaf,r.weight ?? null,r.weight_status,r.weight_status==='APPROVED'?req.user.id:null])).rows[0]);
  }return out;
 });invalidateDashboardMetrics(req.user.tenant_id,Number(req.params.id));res.json(result);}catch(e){res.status(e.status||500).json(errorBody(e));}
});
export default router;
