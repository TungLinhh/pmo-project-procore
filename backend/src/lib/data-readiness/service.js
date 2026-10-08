import {createHash} from 'node:crypto';
import {validateMappingCsv} from './csv.js';
import {lockPlannerSources,plannerFingerprint} from '../schedule-planner/drafts.js';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure=(status,message)=>Object.assign(new Error(message),{status});
export async function mappingSources(client,projectId,tenantId){
 const activities=(await client.query(`SELECT s.id,w.code activity_code,w.item_type FROM construction_schedule_items s LEFT JOIN work_items w ON w.id=s.work_item_id AND w.project_id=s.project_id WHERE s.project_id=$1 ORDER BY s.id`,[projectId])).rows;
 const departments=(await client.query('SELECT id,code FROM departments WHERE tenant_id=$1 ORDER BY id',[tenantId])).rows;
 return {activities,departments};
}
export async function createMappingDraft(client,{projectId,tenantId,userId,key,csv}){
 if(typeof key!=='string'||!key.trim()||key.length>200)throw failure(422,'Idempotency-Key required');
 await lockPlannerSources(client,projectId);
 const requestHash=hash(csv),old=(await client.query('SELECT * FROM data_readiness_drafts WHERE tenant_id=$1 AND project_id=$2 AND idempotency_key=$3',[tenantId,projectId,key])).rows[0];
 if(old){if(old.request_hash!==requestHash)throw failure(409,'Idempotency key reused');return old;}
 const rows=validateMappingCsv(csv,await mappingSources(client,projectId,tenantId));if(!rows.length)throw failure(422,'No mapping rows');
 return(await client.query(`INSERT INTO data_readiness_drafts(tenant_id,project_id,created_by,kind,fingerprint,idempotency_key,request_hash,rows) VALUES($1,$2,$3,'DEPARTMENT_MAPPING',$4,$5,$6,$7) RETURNING *`,[tenantId,projectId,userId,await plannerFingerprint(client,projectId,tenantId),key,requestHash,JSON.stringify(rows)])).rows[0];
}
export async function decideMapping(client,{id,projectId,tenantId,userId,approve,reason}){
 await lockPlannerSources(client,projectId);
 const draft=(await client.query('SELECT * FROM data_readiness_drafts WHERE id=$1 AND project_id=$2 AND tenant_id=$3 FOR UPDATE',[id,projectId,tenantId])).rows[0];if(!draft)throw failure(404,'Not found');
 const status=approve?'APPROVED':'REJECTED';if(draft.status===status)return draft;if(draft.status!=='DRAFT')throw failure(409,'Already decided');
 if(approve){if(draft.fingerprint!==await plannerFingerprint(client,projectId,tenantId))throw failure(409,'Sources changed; preview again');if(draft.rows.some(row=>row.errors.length))throw failure(422,'Resolve validation errors');
 for(const row of draft.rows)await client.query(`INSERT INTO activity_metric_inputs(tenant_id,project_id,schedule_item_id,department_id,is_leaf) VALUES($1,$2,$3,$4,$5) ON CONFLICT(schedule_item_id) DO UPDATE SET department_id=EXCLUDED.department_id,updated_at=now()`,[tenantId,projectId,row.activity_id,row.department_id,row.is_leaf]);}
 return(await client.query('UPDATE data_readiness_drafts SET status=$1,approved_by=$2,decision_reason=$3,decided_at=now() WHERE id=$4 RETURNING *',[status,userId,reason||null,id])).rows[0];
}
export function readinessSummary(row){const {rows,...rest}=row;return {...rest,row_count:rows.length,error_count:rows.filter(row=>row.errors.length).length};}
