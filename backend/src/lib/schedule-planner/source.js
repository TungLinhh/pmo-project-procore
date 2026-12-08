// Operator/read adapter only; no owner pool and no transaction ownership here.
import {createHash} from 'node:crypto';
import {normalizeProgress} from '../progress-presentation.js';
export async function readPlannerSnapshot(client,{projectId,tenantId}){
 const mode=(await client.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode;
 if(mode!=='on')throw new Error('Planner source reads require a read-only transaction');
 const project=(await client.query('SELECT * FROM projects WHERE id=$1 AND tenant_id=$2',[projectId,tenantId])).rows[0];if(!project)throw new Error('Project not found in tenant');
 const items=(await client.query('SELECT s.*,s.plan_start_date::text AS plan_start_date,s.plan_end_date::text AS plan_end_date,s.actual_start_date::text AS actual_start_date,s.actual_end_date::text AS actual_end_date FROM construction_schedule_items s JOIN projects p ON p.id=s.project_id WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY s.id',[projectId,tenantId])).rows;
 const inputs=(await client.query('SELECT * FROM activity_metric_inputs WHERE project_id=$1 AND tenant_id=$2 ORDER BY id',[projectId,tenantId])).rows;
 const links=(await client.query('SELECT l.* FROM schedule_links l JOIN projects p ON p.id=l.project_id WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY l.id',[projectId,tenantId])).rows;
 const policy=(await client.query('SELECT * FROM project_metric_policies WHERE project_id=$1 AND tenant_id=$2',[projectId,tenantId])).rows[0]??null;
 const holidays=(await client.query('SELECT id,holiday_date::text AS holiday_date FROM site_holidays WHERE tenant_id IS NULL OR tenant_id=$1 ORDER BY id',[tenantId])).rows;
 const norms=(await client.query('SELECT * FROM manual_productivity_norms WHERE project_id=$1 AND tenant_id=$2 ORDER BY id',[projectId,tenantId])).rows;
 const cert=(await client.query('SELECT * FROM planner_recovery_certifications WHERE tenant_id=$1 AND project_id=$2 ORDER BY id DESC LIMIT 1',[tenantId,projectId])).rows[0];
 const evidence=cert?.evidence||{};
 const resources=(await client.query("SELECT r.* FROM planner_resource_inputs r WHERE tenant_id=$1 AND project_id=$2 AND status='APPROVED' ORDER BY id",[tenantId,projectId])).rows;
 for(const l of links){const p=evidence.overlaps?.find(p=>p.link_id===l.id);if(p)l.overlap_permission={...p,status:'APPROVED',source_tag:'USER_ENTERED',source_id:`certification:${cert.id}`,approved_by:cert.approved_by};}
 const raw={project,items,inputs,links,policy,holidays,norms,cert,resources},source_fingerprint=createHash('sha256').update(JSON.stringify(raw)).digest('hex');
 const mappings=new Map(inputs.map(i=>[i.schedule_item_id,i]));
 const anchor=[...items.flatMap(i=>[i.actual_start_date,i.plan_start_date]).filter(Boolean)].sort()[0];
 // Calendar policy writes are CEO/Admin-signed and audited by project-metrics.js.
 // Norm recording also permits PMO, so a norm owner alone is not approval.
 const calendar=policy?.owner_id&&policy.calendar_source&&policy.working_weekdays?.length?{status:'APPROVED',working_weekdays:policy.working_weekdays,holidays:holidays.map(h=>h.holiday_date),source_tag:'USER_ENTERED',source_id:`metric-policy:${projectId}:${policy.updated_at}:${policy.calendar_source}`,signed_by:policy.owner_id}:null;
 return {project_id:projectId,tenant_id:tenantId,project_code:project.code,anchor_date:anchor??null,calendar,source_fingerprint,
  items:items.map(i=>({id:i.id,duration_days:i.plan_duration_days,department_id:mappings.get(i.id)?.department_id??null,not_before_date:i.plan_start_date,actual_start_date:i.actual_start_date,actual_end_date:i.actual_end_date,status:i.status,zone_id:i.zone_id,trade:mappings.get(i.id)?.trade??null,unit:mappings.get(i.id)?.unit??null,quantity:mappings.get(i.id)?.quantity??null})),links,
  norms:norms.map(n=>({...n,status:resources.some(r=>r.norm_id===n.id&&r.approved_by)?'APPROVED':'UNAVAILABLE',source_id:`manual-norm:${n.id}`,approval_reason:resources.some(r=>r.norm_id===n.id&&r.approved_by)?null:'approved norm certification not recorded'})),packages:(evidence.packages||[]).filter(p=>p.activity_ids?.every(id=>items.some(i=>i.id===id))),
  recovery_resources:resources.map(r=>{const i=items.find(i=>i.id===r.activity_id),m=mappings.get(r.activity_id),extra=evidence.resources?.find(x=>x.activity_id===r.activity_id)||{},p=normalizeProgress(i?.progress_pct);return {...r,...extra,trade:m?.trade,unit:m?.unit,remaining_quantity:m?.quantity!=null&&p!=null?m.quantity*(1-p):null,source_id:`resource:${r.id}`,mobilization_working_days:r.remobilization_days,elapsed_working_days:extra.elapsed_working_days??0};}),
  source_quality:{schedule_items:items.length,missing_durations:items.filter(i=>!Number.isInteger(i.plan_duration_days)||i.plan_duration_days<0).length,department_mappings:inputs.filter(i=>i.department_id!=null).length,norm_rows:norms.length,calendar_policy_present:!!policy,calendar_reason:calendar?null:'approved calendar certification not recorded',duration_semantics:'Legacy plan_duration_days interpreted as working-day counts; duration records are not independently certified',package_reason:'No approved scope-phasing package definition loaded'}};
}
