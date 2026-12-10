import{createHash}from'node:crypto';
import{getPool}from'../../db/index.js';
import{prepareDraft,insertDraft,plannerFingerprint,lockPlannerSources,draftSummary}from'./drafts.js';
import{explainPlanner}from'./explain.js';
const error=(status,message)=>Object.assign(Error(message),{status});
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const RANKING_RULE='Earliest feasible finish; then least additional daily workforce; then option type alphabetically. Missing cost never treated as zero.';
export async function prepareDecisionSet({projectId,tenantId,body}){
 const first=await prepareDraft({projectId,tenantId,request:body.request});
 const available=first.result.options.filter(o=>o.status==='AVAILABLE');
 const drafts=[],unavailable=first.result.options.filter(o=>o.status==='UNAVAILABLE');
 // ACCEPT_DELAY là ngoại lệ hợp lệ của bộ lọc FEASIBLE: "chấp nhận trễ" chỉ có nghĩa
 // khi kế hoạch không đạt mục tiêu, nên lọc nó theo FEASIBLE thì quyết định không bao
 // giờ tới được người duyệt. UNAVAILABLE (không tính được ngày kết thúc) vẫn bị loại,
 // và mọi option khác giữ nguyên luật FEASIBLE.
 for(const o of available){const prepared=o.type==='ACCEPT_DELAY'?first:await prepareDraft({projectId,tenantId,request:body.request,option:o.type});if(prepared.fingerprint!==first.fingerprint)throw error(409,'Sources changed while preparing alternatives');const acceptsDelay=o.type==='ACCEPT_DELAY'&&prepared.result.plan?.status==='INFEASIBLE';if(prepared.result.plan?.status!=='FEASIBLE'&&!acceptsDelay){unavailable.push({...o,status:'UNAVAILABLE',reason:prepared.result.plan?.target?.reason||'Infeasible deadline',missing_inputs:['feasible deadline within certified constraints']});continue;}drafts.push(prepared);}
 drafts.sort((a,b)=>a.result.plan.after.finish_date.localeCompare(b.result.plan.after.finish_date)||(a.result.options.find(o=>o.type===a.result.option)?.manpower_impact?.additional_average_daily_workforce??Infinity)-(b.result.options.find(o=>o.type===b.result.option)?.manpower_impact?.additional_average_daily_workforce??Infinity)||a.result.option.localeCompare(b.result.option));
 // At most four stored alternatives. Valid but omitted alternatives remain explicit.
 for(const p of drafts.slice(4))unavailable.push({type:p.result.option,status:'UNAVAILABLE',reason:'Four alternative presentation limit',missing_inputs:[]});drafts.splice(4);
 const answer=await explainPlanner({result:{...first.result,options:drafts.map(d=>first.result.options.find(o=>o.type===d.result.option))},tenantId,modelOff:body.model_off===true||process.env.AI_MODEL_OFF==='1',locale:body.locale});
 if(answer.answer_source==='model')drafts.sort((a,b)=>{const order=answer.explanation.option_ranking;const rank=x=>{const n=order.indexOf(x.result.option);return n<0?99:n;};return rank(a)-rank(b);});
 for(const p of drafts)p.result.notices={vi:answer.explanation.notice_vi,en:answer.explanation.notice_en,source:answer.answer_source};
 return{fingerprint:first.fingerprint,drafts,unavailable,answer};
}
export async function insertDecisionSet(client,{projectId,tenantId,userId,key,body,prepared}){
 await lockPlannerSources(client,projectId);
 const old=(await client.query('SELECT * FROM planner_decision_sets WHERE tenant_id=$1 AND project_id=$2 AND idempotency_key=$3',[tenantId,projectId,key])).rows[0];
 if(old){if(old.request_hash!==hash(body))throw error(409,'Idempotency key reused with different request');return old;}
 if(await plannerFingerprint(client,projectId,tenantId)!==prepared.fingerprint)throw error(409,'Decision sources changed; retry');
 const set=(await client.query('INSERT INTO planner_decision_sets(tenant_id,project_id,created_by,idempotency_key,request_hash,fingerprint,request,explanation,unavailable) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',[tenantId,projectId,userId,key,hash(body),prepared.fingerprint,body.request,{...prepared.answer,ranking_rule:RANKING_RULE},JSON.stringify(prepared.unavailable)])).rows[0];
 for(const p of prepared.drafts){const row=await insertDraft(client,{projectId,tenantId,userId,key:`decision-set:${set.id}:${p.result.option}`,body:{request:body.request,reason:body.reason,option:p.result.option},prepared:p});await client.query('UPDATE planner_drafts SET decision_set_id=$1 WHERE id=$2',[set.id,row.id]);}
 return set;
}
export async function readDecisionSet({id,projectId,tenantId}){
 const client=await getPool().connect();try{await client.query('BEGIN READ ONLY');await client.query("SELECT set_config('app.current_tenant',$1,true)",[String(tenantId)]);const set=(await client.query('SELECT * FROM planner_decision_sets WHERE id=$1 AND project_id=$2 AND tenant_id=$3',[id,projectId,tenantId])).rows[0];if(!set)throw error(404,'Decision set not found');const drafts=(await client.query('SELECT * FROM planner_drafts WHERE decision_set_id=$1 AND tenant_id=$2 AND project_id=$3 ORDER BY id',[id,tenantId,projectId])).rows.map(draftSummary);await client.query('COMMIT');return{...set,drafts,
 // T16: recommendation cố định ở backend (id + lý do xếp hạng theo rule đã lưu),
 // không phải vị trí mảng — client xáo thứ tự vẫn giữ nguyên; model off không đổi.
 recommended_id:drafts[0]?.id ?? null,rank_reason:(set.explanation && set.explanation.ranking_rule) || null,
 answer_source:set.explanation.answer_source,ranking_rule:set.explanation.ranking_rule};}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
// Resume alternatives use shorter productive windows within the explicitly entered maximum.
// Each candidate passes the existing reference-rate/capacity/four-pillar checks.
export async function createResumeDecisionSet(client,{projectId,tenantId,userId,key,holdId,body}){
 await lockPlannerSources(client,projectId);const request={resume_suspension_id:holdId,...body};
 const old=(await client.query('SELECT * FROM planner_decision_sets WHERE tenant_id=$1 AND project_id=$2 AND idempotency_key=$3',[tenantId,projectId,key])).rows[0];if(old){if(old.request_hash!==hash(request))throw error(409,'Idempotency key reused with different resume input');return old;}
 const {createResumeDraft}=await import('../suspensions/draft.js');const fingerprint=await plannerFingerprint(client,projectId,tenantId),unavailable=[];
 const answer={answer_source:'deterministic',fallback:true,fallback_reason:'RULE_RANKING',ranking_rule:'Maximum entered productive window first, then one and two fewer working days within certified capacity. No deadline is extended.',explanation:{rationale:'Resume plans computed from frozen reference rates and certified resources.'}};
 const set=(await client.query('INSERT INTO planner_decision_sets(tenant_id,project_id,created_by,idempotency_key,request_hash,fingerprint,request,explanation,unavailable) VALUES($1,$2,$3,$4,$5,$6,$7,$8,\'[]\') RETURNING *',[tenantId,projectId,userId,key,hash(request),fingerprint,request,answer])).rows[0];
 for(const reduction of [0,1,2]){if(!Number.isInteger(body.available_working_days)||body.available_working_days-reduction<=0)continue;await client.query('SAVEPOINT resume_alternative');try{const row=await createResumeDraft(client,{holdId,projectId,tenantId,userId,key:`resume-set:${set.id}:${reduction}`,body:{...body,available_working_days:body.available_working_days-reduction}});if(row.result.resume?.status!=='FEASIBLE'){unavailable.push({type:`RESUME_${reduction}`,status:'UNAVAILABLE',reason:row.result.resume?.reason,missing_inputs:[]});await client.query('ROLLBACK TO SAVEPOINT resume_alternative');}else{await client.query("UPDATE planner_drafts SET decision_set_id=$1,result=result||$2::jsonb WHERE id=$3",[set.id,JSON.stringify({option:`RESUME_${reduction}`,notices:{vi:'Dự thảo nối lại. Cần phê duyệt trước khi áp dụng.',en:'Draft resume plan. Approval required before applying.',source:'deterministic'}}),row.id]);}await client.query('RELEASE SAVEPOINT resume_alternative');}catch(e){await client.query('ROLLBACK TO SAVEPOINT resume_alternative');await client.query('RELEASE SAVEPOINT resume_alternative');throw e;}}
 await client.query('UPDATE planner_decision_sets SET unavailable=$1 WHERE id=$2',[JSON.stringify(unavailable),set.id]);return set;
}
