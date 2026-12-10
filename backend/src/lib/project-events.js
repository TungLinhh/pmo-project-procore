import {createHash} from 'node:crypto';
import {getDb} from '../db/index.js';
// resource_type của citation → bảng mà `source_revisions` dùng làm khoá.
// Phải có cả nguồn v2: citation v2 mang `submittal`/`activity`/... còn revision
// được ghi theo tên bảng thật (`submittals`, `activities`). Thiếu một ánh xạ thì
// revision trả null, hoặc tệ hơn: tra sang bảng legacy trùng id của dòng khác.
const sourceTables={
  project:'projects',
  schedule_item:'construction_schedule_items',construction_schedule_item:'construction_schedule_items',
  schedule_baseline:'schedule_baselines',schedule_link:'schedule_links',
  activity_metric_input:'activity_metric_inputs',metric_policy:'project_metric_policies',
  daily_work_item:'daily_work_items',daily_manpower:'daily_manpower',daily_note:'daily_reports',
  issue:'issues',site_holiday:'site_holidays',
  shop_drawing:'shop_drawings',material:'materials',
  material_submittal:'material_submittals',
  payment:'payments',payment_request:'payment_requests',contract:'contracts',
  audit_event:'audit_log',project_event:'project_history_events',
  // Nguồn v2 (cùng tên với resource_type mà ai/retrieval + metrics sinh ra).
  submittal:'submittals',material_submittal_v2:'submittals',
  activity:'activities',purchase_order:'purchase_orders',purchase_order_line:'purchase_order_lines',
  // resource_type do project_history_events trả nguyên tên bảng.
  submittals:'submittals',activities:'activities',purchase_orders:'purchase_orders',
  shop_drawings:'shop_drawings',materials:'materials',material_submittals:'material_submittals',
  payment_requests:'payment_requests',payments:'payments',contracts:'contracts',
};
const tableOf=(resourceType)=>sourceTables[resourceType]||String(resourceType||'');
export function answerRevisions(answer,bundle){
 const revisions=new Map((bundle.source_revisions||[]).map(r=>[`${r.source_table}:${r.source_key}`,r]));
 return answer.citations.map(c=>({resource_type:c.resource_type,resource_id:c.resource_id,...(revisions.get(`${tableOf(c.resource_type)}:${c.resource_id}`)||{revision:null,reason:'Source revision unavailable'})}));
}
export async function retainAnswer({user,requestId,answer,bundle}){
 const data={structured_answer:answer.structured_answer,rendered_answer:answer.answer,formula_version:answer.formula_version,as_of:answer.as_of};
 const hash=createHash('sha256').update(JSON.stringify({data,metrics:answer.metrics,citations:answer.citations})).digest('hex');
 const result=await getDb().prepare(`INSERT INTO qa_answer_evidence(tenant_id,project_id,user_id,request_id,evidence_hash,answer,metrics,citations,source_revisions,answer_source,formula_version,as_of)
 VALUES(?,?,?,?,?,?::jsonb,?::jsonb,?::jsonb,?::jsonb,?,?,?::timestamptz) ON CONFLICT(tenant_id,request_id,evidence_hash) DO NOTHING RETURNING id`).getAsync(user.tenant_id,bundle.project.scope.project_id,user.id,requestId,hash,JSON.stringify(data),JSON.stringify(answer.metrics),JSON.stringify(answer.citations),JSON.stringify(answerRevisions(answer,bundle)),answer.answer_source,answer.formula_version,answer.as_of);
 return result?.id || (await getDb().prepare('SELECT id FROM qa_answer_evidence WHERE tenant_id=? AND request_id=? AND evidence_hash=?').getAsync(user.tenant_id,requestId,hash)).id;
}
