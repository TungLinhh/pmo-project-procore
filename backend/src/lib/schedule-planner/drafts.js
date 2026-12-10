import {createHash} from 'node:crypto';
import {getPool} from '../../db/index.js';
import {BUSINESS_TODAY_SQL} from '../dates.js';
import {proposalFingerprint} from '../schedule-proposal.js';
import {createBaselineVersion,lockProject,planningScheduleSource,updateScheduleDates} from '../baseline.js';
import {readPlannerSnapshot} from './source.js';
import {recoveryOptions} from './recovery.js';
const error=(status,message)=>Object.assign(Error(message),{status});
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const sources=['project_metric_policies','activity_metric_inputs','manual_productivity_norms','kpi_targets','planner_kpi_bindings','planner_department_deadlines','project_suspensions','suspension_members','planner_resource_inputs','planner_recovery_certifications'];
export async function plannerFingerprint(client,projectId,tenantId){
 const extra=[];for(const table of sources)extra.push((await client.query(`SELECT ${table==='project_suspensions'?"to_jsonb(t)-'resume_draft_id'":'to_jsonb(t)'} AS data FROM ${table} t WHERE project_id=$1 ${table==='project_suspensions'?"AND status<>'DRAFT'":''} ORDER BY to_jsonb(t)::text`,[projectId])).rows);
 extra.push((await client.query('SELECT to_jsonb(d) AS data FROM departments d WHERE tenant_id=$1 ORDER BY id',[tenantId])).rows);
 return hash([await proposalFingerprint(client,projectId,tenantId),extra]);
}
// SHARE locks also cover legacy writers that do not take the project row lock.
export async function lockPlannerSources(client,projectId){
 await client.query(`LOCK TABLE projects,construction_schedule_items,activities,schedule_links,site_holidays,departments,${sources.join(',')} IN SHARE ROW EXCLUSIVE MODE`);
 await lockProject(client,projectId);
}
export async function prepareDraft({projectId,tenantId,request,option='ACCEPT_DELAY'}){
 const client=await getPool().connect();try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SELECT set_config('app.current_tenant',$1,true)",[String(tenantId)]);
  const snapshot=await readPlannerSnapshot(client,{projectId,tenantId});
  // An empty project has no calendar anchor; expose the missing input rather than invent one.
  if(!snapshot.anchor_date)throw error(422,'UNAVAILABLE: no schedule anchor date');
  let recovery;try{recovery=recoveryOptions(snapshot,request);}catch(e){throw error(422,e.message);}
  const selected=recovery.options.find(o=>o.type===option);
  const plan=option==='ACCEPT_DELAY'?recovery.base:selected?.plan;
  if(!selected)throw error(422,'Unknown recovery option');
  if(option!=='ACCEPT_DELAY'&&selected.status==='UNAVAILABLE')throw error(422,'UNAVAILABLE: selected recovery option');
  const kpis=(await client.query('SELECT k.*,b.department_id,b.id AS binding_id FROM kpi_targets k LEFT JOIN planner_kpi_bindings b ON b.project_id=k.project_id AND b.kpi_code=k.kpi_code WHERE k.project_id=$1 AND k.effective_to IS NULL ORDER BY k.id',[projectId])).rows;
  const targets=kpis.map(k=>{const shift=k.binding_id?(k.department_id==null?plan?.finish_shift?.calendar_days:plan?.department_deadline_shifts?.rows.find(d=>d.department_id===k.department_id)?.shift_calendar_days):null;return {id:k.id,kpi_code:k.kpi_code,status:shift==null||k.period_lock||!k.period_start||!k.period_end?'UNAVAILABLE':'AVAILABLE',reason:!k.binding_id?'no approved KPI-to-schedule mapping':k.period_lock?'KPI period locked':shift==null?'schedule unavailable':null,shift_calendar_days:shift??null,target_value:k.target_value};});
  const result={schema_version:1,plan,option,options:recovery.options.map(({plan,...o})=>o),kpi_targets:targets,source_quality:snapshot.source_quality};
  const fingerprint=await plannerFingerprint(client,projectId,tenantId);await client.query('COMMIT');return {result,fingerprint};
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
export async function insertDraft(client,{projectId,tenantId,userId,key,body,prepared}){
 await lockPlannerSources(client,projectId);
 const old=(await client.query('SELECT * FROM planner_drafts WHERE tenant_id=$1 AND project_id=$2 AND idempotency_key=$3',[tenantId,projectId,key])).rows[0];
 const requestHash=hash(body);if(old){if(old.request_hash!==requestHash)throw error(409,'Idempotency key reused with different input');return old;}
 if(prepared.fingerprint!==await plannerFingerprint(client,projectId,tenantId))throw error(409,'Planner source changed; preview again');
 return (await client.query(`INSERT INTO planner_drafts(tenant_id,project_id,created_by,idempotency_key,request_hash,fingerprint,request,result,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[tenantId,projectId,userId,key,requestHash,prepared.fingerprint,body.request,prepared.result,body.reason])).rows[0];
}
export async function decideDraft(client,{id,projectId,tenantId,userId,reason,approve}){
 await lockPlannerSources(client,projectId);
 const draft=(await client.query('SELECT * FROM planner_drafts WHERE id=$1 AND project_id=$2 AND tenant_id=$3 FOR UPDATE',[id,projectId,tenantId])).rows[0];
 if(!draft)throw error(404,'Draft not found');
 let set=null;
 if(approve&&draft.decision_set_id){set=(await client.query('SELECT * FROM planner_decision_sets WHERE id=$1 AND tenant_id=$2 AND project_id=$3 FOR UPDATE',[draft.decision_set_id,tenantId,projectId])).rows[0];if(!set||set.status!=='DRAFT')throw error(409,'Decision set already decided');if(set.fingerprint!==await plannerFingerprint(client,projectId,tenantId))throw error(409,'Decision set is stale; recreate all alternatives');}
 const status=approve?'APPROVED':'REJECTED';if(draft.status===status)return draft;if(draft.status!=='DRAFT')throw error(409,'Draft already decided');
 let baseline=null,acceptance=null;
 if(approve){
  if(draft.fingerprint!==await plannerFingerprint(client,projectId,tenantId))throw error(409,'Proposal is stale; preview again before approval');
  if(draft.request.resume_suspension_id){
   const {suspensionFingerprint}=await import('../suspensions/service.js');
   if(draft.result.resume_evidence_fingerprint!==await suspensionFingerprint(client,projectId,tenantId))throw error(409,'Resume evidence is stale; review again');
   if(draft.result.resume?.status!=='FEASIBLE')throw error(422,'Resume is unavailable or infeasible');
   const hold=(await client.query("SELECT * FROM project_suspensions WHERE id=$1 AND status='ACTIVE' AND project_id=$2 FOR UPDATE",[draft.request.resume_suspension_id,projectId])).rows[0];if(!hold)throw error(409,'Active suspension required');
   await client.query("SELECT set_config('app.resume_suspension',$1,true)",[String(hold.id)]);
  }
  const plan=draft.result.plan;
  // ACCEPT_DELAY cố ý chấp nhận một kế hoạch INFEASIBLE (mục tiêu không đạt được):
  // chặn nó bằng cùng điều kiện với các option khác làm option thành vô dụng.
  // UNAVAILABLE (không có `after`) vẫn bị chặn.
  const acceptingDelay=draft.result.option==='ACCEPT_DELAY'&&plan?.status==='INFEASIBLE';
  if(plan?.status!=='FEASIBLE'&&!acceptingDelay)throw error(422,'UNAVAILABLE or infeasible plan cannot be applied');
  // Áp ACCEPT_DELAY cho kế hoạch INFEASIBLE là hợp lệ, nhưng mục tiêu vẫn chưa đạt:
  // ghi lại trạng thái trung thực thay vì để 200 trông như thành công.
  if(acceptingDelay)acceptance={accepted:true,still_infeasible:true,target_end_date:plan.target?.end_date??null,finish_date:(plan.project_finish_date||plan.after?.finish_date)??null,shortfall_working_days:plan.target?.shortfall_working_days??null};
  if(plan.calendar.provenance==='ASSUMED'||plan.assumptions?.length)throw error(422,'Approved calendar required before applying');
  const itemSource=await planningScheduleSource(client,projectId);
  // v2 không có schedule_links: plan sinh từ activities không có link_changes
  // để ghi (snapshot links=[]), bỏ qua thay vì UPDATE bảng legacy theo id lạ.
  if(itemSource!=='v2')for(const change of draft.result.options?.find(o=>o.type===draft.result.option)?.link_changes||[])await client.query('UPDATE schedule_links SET link_type=$1,lag_days=$2 WHERE id=$3 AND project_id=$4',[change.after.link_type,change.after.lag_days,change.link_id,projectId]);
  for(const a of plan.activities)await updateScheduleDates(client,itemSource,projectId,a.activity_id,{start:a.after.start_date,end:a.after.end_date,duration:a.after.duration_working_days});
  await client.query('UPDATE projects SET end_date=$1 WHERE id=$2 AND tenant_id=$3',[plan.project_finish_date||plan.after.finish_date,projectId,tenantId]);
  for(const d of plan.department_deadline_shifts.rows)await client.query(`INSERT INTO planner_department_deadlines(tenant_id,project_id,department_id,deadline,draft_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(project_id,department_id) DO UPDATE SET deadline=EXCLUDED.deadline,draft_id=EXCLUDED.draft_id`,[tenantId,projectId,d.department_id,d.after_deadline,id]);
  for(const k of draft.result.kpi_targets.filter(k=>k.status==='AVAILABLE')){
   await client.query(`UPDATE kpi_targets SET effective_to=${BUSINESS_TODAY_SQL} WHERE id=$1`,[k.id]);
   await client.query(`INSERT INTO kpi_targets(project_id,kpi_code,name_vi,target_value,actual_value,unit,period_start,period_end,version,effective_from,approved_by,approved_at,period_lock,notes) SELECT project_id,kpi_code,name_vi,target_value,actual_value,unit,period_start+$2::integer,period_end+$2::integer,version+1,${BUSINESS_TODAY_SQL},$3,now(),period_lock,notes FROM kpi_targets WHERE id=$1`,[k.id,k.shift_calendar_days,userId]);
  }
  if(draft.request.resume_suspension_id)await client.query("UPDATE project_suspensions SET status='RELEASED',released_at=now() WHERE id=$1",[draft.request.resume_suspension_id]);
  baseline=(await createBaselineVersion(client,{projectId,userId,notes:`Planner draft ${id}`})).baseline.id;
  await client.query('UPDATE project_metric_policies SET baseline_id=$1 WHERE project_id=$2 AND tenant_id=$3 AND planned_curve_approved=true AND baseline_id IS NOT NULL',[baseline,projectId,tenantId]);
 }
 if(set){
  const skipped=(await client.query("UPDATE planner_drafts SET status='SUPERSEDED',decided_at=now(),approved_by=$1,decision_reason=$2 WHERE decision_set_id=$3 AND id<>$4 AND status='DRAFT' RETURNING id",[userId,reason,set.id,id])).rows.map(r=>r.id);
  await client.query("UPDATE planner_decision_sets SET status='APPROVED',selected_draft_id=$1 WHERE id=$2",[id,set.id]);
  await client.query("INSERT INTO audit_log(tenant_id,user_id,action,resource_type,resource_id,context) VALUES($1,$2,'SUPERSEDE','planner_decision_set',$3,$4)",[tenantId,userId,set.id,{selected_draft_id:id,skipped_draft_ids:skipped,reason}]);
 }
 return (await client.query('UPDATE planner_drafts SET status=$1,approved_by=$2,decided_at=now(),decision_reason=$3,baseline_id=$4,result=result||$6::jsonb WHERE id=$5 RETURNING *',[status,userId,reason||null,baseline,id,JSON.stringify(acceptance?{acceptance}:{})])).rows[0];
}
export function draftSummary(row){const {result,request,...rest}=row;return {...rest,request,result:{...result,plan:result.plan?{...result.plan,activities:undefined}:null,resume:result.resume?{...result.resume,plan:undefined,resources:undefined,rates:result.resume.rates?{...result.resume.rates,activities:undefined,departments:undefined}:null}:undefined}};}
