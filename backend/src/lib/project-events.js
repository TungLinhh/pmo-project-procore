import {createHash} from 'node:crypto';
import {getDb} from '../db/index.js';
const sourceTables={project:'projects',schedule_item:'construction_schedule_items',construction_schedule_item:'construction_schedule_items',schedule_baseline:'schedule_baselines',schedule_link:'schedule_links',activity_metric_input:'activity_metric_inputs',metric_policy:'project_metric_policies',daily_work_item:'daily_work_items',daily_manpower:'daily_manpower',daily_note:'daily_reports',issue:'issues',shop_drawing:'shop_drawings',material:'materials',payment:'payments',payment_request:'payment_requests',contract:'contracts',audit_event:'audit_log',project_event:'project_history_events'};
export function answerRevisions(answer,bundle){
 const revisions=new Map((bundle.source_revisions||[]).map(r=>[`${r.source_table}:${r.source_key}`,r]));
 return answer.citations.map(c=>({resource_type:c.resource_type,resource_id:c.resource_id,...(revisions.get(`${sourceTables[c.resource_type]}:${c.resource_id}`)||{revision:null,reason:'Source revision unavailable'})}));
}
export async function retainAnswer({user,requestId,answer,bundle}){
 const data={structured_answer:answer.structured_answer,rendered_answer:answer.answer,formula_version:answer.formula_version,as_of:answer.as_of};
 const hash=createHash('sha256').update(JSON.stringify({data,metrics:answer.metrics,citations:answer.citations})).digest('hex');
 const result=await getDb().prepare(`INSERT INTO qa_answer_evidence(tenant_id,project_id,user_id,request_id,evidence_hash,answer,metrics,citations,source_revisions,answer_source,formula_version,as_of)
 VALUES(?,?,?,?,?,?::jsonb,?::jsonb,?::jsonb,?::jsonb,?,?,?::timestamptz) ON CONFLICT(tenant_id,request_id,evidence_hash) DO NOTHING RETURNING id`).getAsync(user.tenant_id,bundle.project.scope.project_id,user.id,requestId,hash,JSON.stringify(data),JSON.stringify(answer.metrics),JSON.stringify(answer.citations),JSON.stringify(answerRevisions(answer,bundle)),answer.answer_source,answer.formula_version,answer.as_of);
 return result?.id || (await getDb().prepare('SELECT id FROM qa_answer_evidence WHERE tenant_id=? AND request_id=? AND evidence_hash=?').getAsync(user.tenant_id,requestId,hash)).id;
}
