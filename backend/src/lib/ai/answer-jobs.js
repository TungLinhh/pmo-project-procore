import{createHash}from'node:crypto';import{getDb,withClientTx}from'../../db/index.js';import{runWithTenant}from'../tenant.js';import{checkProjectAccess}from'../project-access.js';import{canAccess}from'../permissions.js';import{getEntitlements,hasFeature}from'../entitlements.js';import{metricModules,getProjectMetrics}from'../metrics/service.js';import{answerMetricQuestion}from'./metric-qa.js';import{retainAnswer}from'../project-events.js';import{isTenantAiEnabled}from'./decisions.js';import{isAccountExpired}from'../auth.js';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isRateLimited=reason=>/RATE_LIMIT|TENANT_LIMIT|QUOTA|429/.test(reason||'');
export const permissionKey=(user,modules)=>hash([user.id,user.tenant_id,user.role,!!user.is_ceo,user.token_version||0,[...modules].sort()]);
export async function enqueueAnswer({user,projectId,request,bundle,modules}){
 return withClientTx(async db=>{
 await db.prepare('SELECT pg_advisory_xact_lock(70102,?)').getAsync(user.tenant_id);
 const key=hash([projectId,request,bundle.fingerprint,Math.floor(Date.now()/300000)]),permissions=permissionKey(user,modules);
 const old=await db.prepare('SELECT id,status FROM ai_answer_jobs WHERE tenant_id=? AND user_id=? AND request_key=?').getAsync(user.tenant_id,user.id,key);
 const usage=await db.prepare("SELECT count(*)::int total,count(*) FILTER(WHERE user_id=?)::int own FROM ai_answer_jobs WHERE tenant_id=? AND status IN ('QUEUED','RUNNING') AND expires_at>now()").getAsync(user.id,user.tenant_id);
 const tenantMax=Math.max(1,Number(process.env.AI_QUEUE_MAX_PER_TENANT)||100),userMax=Math.max(1,Number(process.env.AI_QUEUE_MAX_PER_USER)||20);
 if(!old&&(usage.total>=tenantMax||usage.own>=userMax))return{queue_status:'EXHAUSTED',queue_reason:'QUEUE_CAPACITY'};
 const job=old||await db.prepare(`INSERT INTO ai_answer_jobs(tenant_id,project_id,user_id,auth_version,request_key,request,permission_key) VALUES(?,?,?,?,?,?::jsonb,?) RETURNING id,status`).getAsync(user.tenant_id,projectId,user.id,user.token_version||0,key,JSON.stringify(request),permissions);
 return{queue_id:job.id,queue_status:job.status,queue_url:`/projects/${projectId}/ai-answer-jobs/${job.id}`};
 });
}

function selectScope(bundle,request){if(request.activity_id!=null||request.department_id!=null){const scope=request.activity_id!=null?bundle.activities.find(a=>a.scope.activity_id===Number(request.activity_id)):bundle.departments.find(d=>d.scope.department_id===Number(request.department_id));if(!scope)throw Object.assign(Error('Scope unavailable'),{code:'SCOPE_UNAVAILABLE'});bundle.project=scope;const ids=new Set(request.activity_id!=null?[Number(request.activity_id)]:bundle.activities.filter(a=>a.scope.department_id===Number(request.department_id)).map(a=>a.scope.activity_id));bundle.narrative_records=bundle.narrative_records.filter(n=>ids.has(n.activity_id));bundle.workflow_records=bundle.workflow_records.filter(n=>ids.has(n.activity_id));}return bundle;}
export async function processAnswerJobs(){
 // Dispatcher reads tenant ids only; every job/user query runs under that tenant.
 const tenants=await getDb().prepare("SELECT DISTINCT tenant_id FROM ai_answer_jobs WHERE status IN ('QUEUED','RUNNING') OR expires_at<now()-interval '1 day' ORDER BY tenant_id").allAsync();
 for(const {tenant_id:tenantId} of tenants)await runWithTenant(tenantId,async()=>{
 const db=getDb();await db.prepare("DELETE FROM ai_answer_jobs WHERE tenant_id=? AND expires_at<now()-interval '1 day'").runAsync(tenantId);
 await db.prepare("UPDATE ai_answer_jobs SET status='EXPIRED',updated_at=now() WHERE tenant_id=? AND status IN ('QUEUED','RUNNING') AND expires_at<=now()").runAsync(tenantId);
 await db.prepare("UPDATE ai_answer_jobs SET status='EXHAUSTED',last_error='WORKER_LEASE_EXPIRED',updated_at=now() WHERE tenant_id=? AND status='RUNNING' AND attempts>=3 AND lease_expires_at<now()").runAsync(tenantId);
 const job=await withClientTx(tx=>tx.prepare(`WITH candidate AS (SELECT id FROM ai_answer_jobs WHERE tenant_id=? AND expires_at>now() AND attempts<3 AND ((status='QUEUED' AND next_attempt_at<=now()) OR (status='RUNNING' AND lease_expires_at<now())) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE ai_answer_jobs j SET status='RUNNING',attempts=attempts+1,lease_expires_at=now()+interval '60 seconds',updated_at=now() FROM candidate c WHERE j.id=c.id RETURNING j.*`).getAsync(tenantId));if(!job)return;
 try{
 const user=await db.prepare('SELECT * FROM users WHERE id=? AND tenant_id=?').getAsync(job.user_id,tenantId);if(!user||user.must_change_password||isAccountExpired(user)||!(await isTenantAiEnabled(tenantId))||Number(user.token_version||0)!==job.auth_version||!await checkProjectAccess(user,job.project_id)||!await canAccess(user.is_ceo?'CEO':user.role.toUpperCase(),'schedule','read',job.project_id,user.id)||!hasFeature(await getEntitlements(tenantId),'ai-assistant'))throw Object.assign(Error('Authorization changed'),{code:'AUTHORIZATION_CHANGED'});
 const modules=await metricModules(user,job.project_id);if(permissionKey(user,modules)!==job.permission_key)throw Object.assign(Error('Permission changed'),{code:'AUTHORIZATION_CHANGED'});
 const bundle=selectScope(await getProjectMetrics({tenantId,projectId:job.project_id,visibleModules:modules,detailScope:job.request.activity_id!=null?`activity:${Number(job.request.activity_id)}`:job.request.department_id!=null?`department:${Number(job.request.department_id)}`:'project',...(job.request.since?{since:job.request.since}:{})}),job.request);
 const answer=await answerMetricQuestion({bundle,user,question:job.request.question,locale:job.request.locale,requestId:`answer-job:${job.id}:${job.attempts}`});
 if(isRateLimited(answer.fallback_reason)){
 await db.prepare("UPDATE ai_answer_jobs SET status=?,next_attempt_at=now()+interval '65 seconds',lease_expires_at=NULL,last_error=?,updated_at=now() WHERE tenant_id=? AND id=?").runAsync(job.attempts>=3?'EXHAUSTED':'QUEUED',answer.fallback_reason,tenantId,job.id);return;}
 const evidenceId=await retainAnswer({user,requestId:`answer-job:${job.id}:${job.attempts}`,answer,bundle});await db.prepare("UPDATE ai_answer_jobs SET status='DONE',result=?::jsonb,lease_expires_at=NULL,updated_at=now() WHERE tenant_id=? AND id=?").runAsync(JSON.stringify({...answer,evidence_id:evidenceId}),tenantId,job.id);
 }catch(e){await db.prepare("UPDATE ai_answer_jobs SET status='EXHAUSTED',lease_expires_at=NULL,last_error=?,updated_at=now() WHERE tenant_id=? AND id=?").runAsync(e.code||'JOB_FAILED',tenantId,job.id);}
 });
}
let timer,busy=false;export function startAnswerJobWorker(){if(timer||process.env.AI_JOB_WORKER_DISABLED==='1')return;timer=setInterval(async()=>{if(busy)return;busy=true;try{await processAnswerJobs();}catch(e){console.error('[ai-jobs]',e.code||'WORKER_FAILED');}finally{busy=false;}},5000);timer.unref();}
