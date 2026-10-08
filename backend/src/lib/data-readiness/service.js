import {createBaselineVersion} from '../baseline.js';
import {createHash} from 'node:crypto';
import {validateMappingCsv} from './csv.js';
import {lockPlannerSources,plannerFingerprint} from '../schedule-planner/drafts.js';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure=(status,message)=>Object.assign(new Error(message),{status});
async function readinessFingerprint(client,projectId,tenantId){return hash([await plannerFingerprint(client,projectId,tenantId),(await client.query('SELECT to_jsonb(w) data FROM work_items w JOIN projects p ON p.id=w.project_id WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY w.id',[projectId,tenantId])).rows]);}
export async function mappingSources(client,projectId,tenantId){
 const activities=(await client.query(`SELECT s.id,w.code activity_code,w.item_type FROM construction_schedule_items s LEFT JOIN work_items w ON w.id=s.work_item_id AND w.project_id=s.project_id WHERE s.project_id=$1 ORDER BY s.id`,[projectId])).rows;
 const departments=(await client.query('SELECT id,code FROM departments WHERE tenant_id=$1 ORDER BY id',[tenantId])).rows;
 return {activities,departments};
}
export async function createMappingDraft(client,{projectId,tenantId,userId,key,csv}){
 if(typeof key!=='string'||!key.trim()||key.length>200)throw failure(422,'Idempotency-Key required');
 await lockPlannerSources(client,projectId);await client.query('LOCK TABLE work_items IN SHARE ROW EXCLUSIVE MODE');
 const requestHash=hash(csv),old=(await client.query('SELECT * FROM data_readiness_drafts WHERE tenant_id=$1 AND project_id=$2 AND idempotency_key=$3',[tenantId,projectId,key])).rows[0];
 if(old){if(old.request_hash!==requestHash)throw failure(409,'Idempotency key reused');return old;}
 const rows=validateMappingCsv(csv,await mappingSources(client,projectId,tenantId));if(!rows.length)throw failure(422,'No mapping rows');
 return(await client.query(`INSERT INTO data_readiness_drafts(tenant_id,project_id,created_by,kind,fingerprint,idempotency_key,request_hash,rows) VALUES($1,$2,$3,'DEPARTMENT_MAPPING',$4,$5,$6,$7) RETURNING *`,[tenantId,projectId,userId,await readinessFingerprint(client,projectId,tenantId),key,requestHash,JSON.stringify(rows)])).rows[0];
}
export async function decideMapping(client,{id,projectId,tenantId,userId,approve,reason}){
 await lockPlannerSources(client,projectId);await client.query('LOCK TABLE work_items IN SHARE ROW EXCLUSIVE MODE');
 const draft=(await client.query('SELECT * FROM data_readiness_drafts WHERE id=$1 AND project_id=$2 AND tenant_id=$3 FOR UPDATE',[id,projectId,tenantId])).rows[0];if(!draft)throw failure(404,'Not found');
 const status=approve?'APPROVED':'REJECTED';if(draft.status===status)return draft;if(draft.status!=='DRAFT')throw failure(409,'Already decided');
 if(approve){if(draft.fingerprint!==await readinessFingerprint(client,projectId,tenantId))throw failure(409,'Sources changed; preview again');if(draft.rows.some(row=>row.errors.length))throw failure(422,'Resolve validation errors');
 if(draft.kind==='DEPARTMENT_MAPPING'){
 for(const row of draft.rows)await client.query(`INSERT INTO activity_metric_inputs(tenant_id,project_id,schedule_item_id,department_id,is_leaf) VALUES($1,$2,$3,$4,$5) ON CONFLICT(schedule_item_id) DO UPDATE SET department_id=EXCLUDED.department_id,updated_at=now()`,[tenantId,projectId,row.activity_id,row.department_id,row.is_leaf]);
 }else{
 for(const row of draft.rows){
 await client.query(`INSERT INTO activity_metric_inputs(tenant_id,project_id,schedule_item_id,is_leaf) VALUES($1,$2,$3,$4) ON CONFLICT(schedule_item_id) DO NOTHING`,[tenantId,projectId,row.record_id,row.is_leaf]);
 for(const field of ['weight','quantity','unit','trade','department_id'])if(row[field]!=null){await client.query(`UPDATE activity_metric_inputs SET ${field}=$1,updated_at=now() WHERE schedule_item_id=$2 AND project_id=$3 AND tenant_id=$4`,[row[field],row.record_id,projectId,tenantId]);}
 if(row.weight!=null)await client.query("UPDATE activity_metric_inputs SET weight_status='APPROVED',weight_signed_by=$1 WHERE schedule_item_id=$2 AND tenant_id=$3",[userId,row.record_id,tenantId]);
 for(const [input,column] of [['quantity','planned_qty'],['unit','unit']])if(row[input]!=null)await client.query(`UPDATE work_items SET ${column}=$1 WHERE id=(SELECT work_item_id FROM construction_schedule_items WHERE id=$2 AND project_id=$3) AND project_id=$3`,[row[input],row.record_id,projectId]);
 if(row.duration!=null)await client.query('UPDATE construction_schedule_items SET plan_duration_days=$1 WHERE id=$2 AND project_id=$3',[row.duration,row.record_id,projectId]);
 }
 if(draft.rows.some(row=>row.duration!=null))await createBaselineVersion(client,{projectId,userId,notes:`Approved data readiness draft ${id}; duration evidence only, dates unchanged`});
 }
 }
 return(await client.query('UPDATE data_readiness_drafts SET status=$1,approved_by=$2,decision_reason=$3,decided_at=now() WHERE id=$4 RETURNING *',[status,userId,reason||null,id])).rows[0];
}
export function readinessSummary(row){const {rows,...rest}=row;return {...rest,row_count:rows.length,error_count:rows.filter(row=>row.errors.length).length};}

export async function createQualityDraft(client,{projectId,tenantId,userId,key,rows}){
 await lockPlannerSources(client,projectId);await client.query('LOCK TABLE work_items IN SHARE ROW EXCLUSIVE MODE');const requestHash=hash(rows);const old=(await client.query('SELECT * FROM data_readiness_drafts WHERE tenant_id=$1 AND project_id=$2 AND idempotency_key=$3',[tenantId,projectId,key])).rows[0];if(old){if(old.request_hash!==requestHash)throw failure(409,'Upload changed');return old;}
 const sources=await mappingSources(client,projectId,tenantId);
 for(const row of rows){const activity=sources.activities.find(a=>a.id===row.record_id);if(!activity)throw failure(422,'Unknown activity id');const existing=(await client.query('SELECT id FROM activity_metric_inputs WHERE schedule_item_id=$1 AND tenant_id=$2 AND project_id=$3',[row.record_id,tenantId,projectId])).rows[0];if(!existing&&!['TASK','GROUP'].includes(activity.item_type))throw failure(422,'Unknown leaf classification');row.is_leaf=activity.item_type==='TASK';if(row.department){const dept=sources.departments.find(d=>d.code===row.department);if(!dept)throw failure(422,'Unknown department');row.department_id=dept.id;}}
 return(await client.query(`INSERT INTO data_readiness_drafts(tenant_id,project_id,created_by,kind,fingerprint,idempotency_key,request_hash,rows) VALUES($1,$2,$3,'DATA_QUALITY',$4,$5,$6,$7) RETURNING *`,[tenantId,projectId,userId,await readinessFingerprint(client,projectId,tenantId),key,requestHash,JSON.stringify(rows)])).rows[0];
}
