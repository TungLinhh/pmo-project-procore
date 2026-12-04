import { workflowEvidence } from '../ai/workflow-evidence.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getPool } from '../../db/index.js';
import { canAccess } from '../permissions.js';
import { calculateMetrics,assertMetricContract,businessDate } from './calculate.js';
export const METRIC_SOURCE_TABLES=['projects','construction_schedule_items','work_items','schedule_links','schedule_baselines','schedule_baseline_items','activity_metric_inputs','project_metric_policies','kpi_targets','shop_drawings','materials','material_submittals','payments','payment_requests','payment_request_items','contracts','invoices','daily_reports','daily_work_items','daily_manpower','manpower_plans','manual_productivity_norms','site_holidays','departments'];
const phase0Reference=JSON.parse(readFileSync(new URL('./phase0-manpower-reference.json',import.meta.url),'utf8'));
export async function metricModules(user,projectId){
  const role=user.is_ceo?'CEO':String(user.role).toUpperCase();
  const modules=['schedule','shop','material','payment','issue','daily_report','audit'];
  const result=await Promise.all(modules.map(async module=>await canAccess(role,module,'read',projectId,user.id)?module:null));
  return result.filter(Boolean);
}

/** One read transaction for UI and AI. All tenant and project predicates are explicit. */
export async function getProjectMetrics({tenantId,projectId,asOf=new Date().toISOString(),since,visibleModules,detailScope='full',deadlineAt=Date.now()+10000}){
  const date=businessDate(asOf), from=since || new Date(Date.parse(date)-7*86400000).toISOString().slice(0,10);
  const client=await getPool().connect();
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SELECT set_config('app.current_tenant',$1,true)",[String(tenantId)]);
    await client.query("SET LOCAL statement_timeout='3000ms'");
    const read=async(sql,args=[projectId,tenantId])=>{
      if(Date.now()>=deadlineAt)throw Object.assign(Error('Metric snapshot deadline exceeded'),{status:504,code:'METRICS_TIMEOUT'});
      return (await client.query(sql,args)).rows;
    };
    const project=(await read('SELECT * FROM projects WHERE id=$1 AND tenant_id=$2'))[0];
    if(!project)throw Object.assign(Error('Project not found'),{status:404});
    const scoped=async(table)=>read(`SELECT t.* FROM ${table} t JOIN projects p ON p.id=t.project_id WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY t.id`);
    const policy=(await read('SELECT * FROM project_metric_policies WHERE project_id=$1 AND tenant_id=$2'))[0] || null;
    const schedule=visibleModules.includes('schedule')?await scoped('construction_schedule_items'):[];
    const workItems=visibleModules.includes('schedule')?await scoped('work_items'):[];
    const inputs=visibleModules.includes('schedule')?await read('SELECT * FROM activity_metric_inputs WHERE project_id=$1 AND tenant_id=$2 ORDER BY id'):[];
    const links=visibleModules.includes('schedule')?await scoped('schedule_links'):[];
    const baseline=policy?.baseline_id?(await read('SELECT b.* FROM schedule_baselines b JOIN projects p ON p.id=b.project_id WHERE b.id=$3 AND p.id=$1 AND p.tenant_id=$2',[projectId,tenantId,policy.baseline_id]))[0]:null;
    const baselineItems=baseline?await read('SELECT bi.* FROM schedule_baseline_items bi JOIN schedule_baselines b ON b.id=bi.baseline_id JOIN projects p ON p.id=b.project_id WHERE p.id=$1 AND p.tenant_id=$2 AND b.id=$3 ORDER BY bi.schedule_item_id',[projectId,tenantId,baseline.id]):[];
    const holidays=await read('SELECT id,holiday_date FROM site_holidays WHERE tenant_id IS NULL OR tenant_id=$1 ORDER BY id',[tenantId]);
    const observations=visibleModules.includes('daily_report')?await read(`SELECT dw.*,dr.report_date::text AS report_date FROM daily_work_items dw JOIN daily_reports dr ON dr.id=dw.daily_report_id JOIN projects p ON p.id=dr.project_id
      WHERE p.id=$1 AND p.tenant_id=$2 AND dr.report_date<=$3 AND dr.status IN ('SUBMITTED','REVIEW','APPROVED') ORDER BY dr.report_date,dw.id`,[projectId,tenantId,date]):[];
    const actuals=visibleModules.includes('daily_report')?await read(`SELECT dm.*,dr.project_id,dr.report_date::text AS report_date FROM daily_manpower dm JOIN daily_reports dr ON dr.id=dm.daily_report_id JOIN projects p ON p.id=dr.project_id
      WHERE p.id=$1 AND p.tenant_id=$2 AND dr.report_date<=$3 ORDER BY dr.report_date,dm.id`,[projectId,tenantId,date]):[];
    const plans=visibleModules.includes('daily_report')?await read('SELECT * FROM manpower_plans WHERE project_id=$1 AND tenant_id=$2 ORDER BY id'):[];
    const issues=visibleModules.includes('issue')?await read('SELECT * FROM issues WHERE project_id=$1 AND tenant_id=$2 ORDER BY id'):[];
    const shops=visibleModules.includes('shop')?await scoped('shop_drawings'):[];
    const materials=visibleModules.includes('material')?await scoped('materials'):[];
    const submittals=visibleModules.includes('material')?await scoped('material_submittals'):[];
    const contracts=visibleModules.includes('payment')?await scoped('contracts'):[];
    const payments=visibleModules.includes('payment')?await read("SELECT pay.* FROM payments pay JOIN projects p ON p.id=pay.project_id WHERE p.id=$1 AND p.tenant_id=$2 AND pay.status='PAID' AND pay.paid_at::date<=$3 ORDER BY pay.id",[projectId,tenantId,date]):[];
    const requests=visibleModules.includes('payment')?await read('SELECT pr.* FROM payment_requests pr JOIN invoices i ON i.id=pr.invoice_id JOIN contracts c ON c.id=i.contract_id JOIN projects p ON p.id=c.project_id WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY pr.id'):[];
    const departments=await read('SELECT * FROM departments WHERE tenant_id=$1 ORDER BY id',[tenantId]);
    const eventTables=['projects',...(visibleModules.includes('schedule')?['construction_schedule_items','schedule_links','schedule_baselines','schedule_baseline_items','activity_metric_inputs','project_metric_policies','kpi_targets']:[]),...(visibleModules.includes('shop')?['shop_drawings']:[]),...(visibleModules.includes('material')?['materials','material_submittals']:[]),...(visibleModules.includes('payment')?['payments','payment_requests','payment_request_items','contracts','invoices']:[]),...(visibleModules.includes('daily_report')?['daily_reports','daily_work_items','daily_manpower','manpower_plans','manual_productivity_norms']:[]),...(visibleModules.includes('issue')?['issues']:[])];
    const changes=visibleModules.includes('audit')?await read(`SELECT id,operation AS action,source_table,source_key,content_hash,recorded_at AS created_at,
      CASE WHEN source_table='construction_schedule_items' THEN 'schedule_item' ELSE source_table END AS resource_type,
      CASE WHEN source_key ~ '^[0-9]+$' THEN source_key::integer ELSE NULL END AS resource_id,true AS history_event
      FROM project_history_events WHERE project_id=$1 AND tenant_id=$2 AND operation<>'BOOTSTRAP' AND source_table=ANY($3::text[]) AND recorded_at >= $4::date AND recorded_at <= $5::timestamptz ORDER BY recorded_at,id`,[projectId,tenantId,eventTables,from,asOf]):[];
    const notes=visibleModules.includes('daily_report')?await read(`SELECT dr.id,dr.notes,dr.report_date FROM daily_reports dr JOIN projects p ON p.id=dr.project_id WHERE p.id=$1 AND p.tenant_id=$2 AND dr.report_date<=$3 AND dr.notes IS NOT NULL ORDER BY dr.report_date DESC,dr.id DESC LIMIT 12`,[projectId,tenantId,date]):[];
    const revisionTables=['projects','site_holidays','departments',...(visibleModules.includes('schedule')?['construction_schedule_items','schedule_links','schedule_baselines','project_metric_policies','activity_metric_inputs']:[]),...(visibleModules.includes('daily_report')?['daily_reports','daily_work_items','daily_manpower']:[]),...(visibleModules.includes('issue')?['issues']:[]),...(visibleModules.includes('shop')?['shop_drawings']:[]),...(visibleModules.includes('material')?['materials','material_submittals']:[]),...(visibleModules.includes('payment')?['payments','payment_requests','contracts']:[]),...(visibleModules.includes('audit')?['audit_log']:[])];
    const sourceRevisions=await read('SELECT DISTINCT ON(source_table,source_key) source_table,source_key,id AS revision,content_hash,schema_version FROM project_history_events WHERE project_id=$1 AND tenant_id=$2 AND source_table=ANY($3::text[]) ORDER BY source_table,source_key,id DESC',[projectId,tenantId,revisionTables]);
    await client.query('COMMIT');
    const bundle=calculateMetrics({policy,schedule,workItems,inputs,links,baseline,baselineItems,holidays,observations,actuals,plans,issues,shops,materials,contracts,payments,requests,departments,changes},{projectId,asOf,since:from,visibleModules,detailScope});
    for(const scope of [bundle.project,...bundle.departments,...bundle.activities])scope.metrics.forEach(assertMetricContract);
    bundle.source_revisions=[...sourceRevisions,...changes.map(r=>({source_table:'project_history_events',source_key:String(r.id),revision:r.id,content_hash:r.content_hash,schema_version:1}))];
    bundle.data_quality.phase0_reference=phase0Reference;
    bundle.workflow_records=workflowEvidence({projectId,schedule,issues,shops,materials,submittals,requests,asOf:date});
    bundle.narrative_records=[...issues.filter(i=>!['RESOLVED','CLOSED'].includes(i.status)).slice().reverse().map(r=>({source_id:`issue:${r.id}`,resource_type:'issue',resource_id:r.id,project_id:projectId,activity_id:r.source_resource==='schedule_item'?Number(r.source_id):null,text:`${r.title}: ${r.body || ''}`})),
      ...notes.map(r=>({source_id:`daily_note:${r.id}`,resource_type:'daily_note',resource_id:r.id,project_id:projectId,text:r.notes})),
      ...changes.slice(-12).map(r=>({source_id:`project_event:${r.id}`,resource_type:'project_event',resource_id:r.id,project_id:projectId,activity_id:['schedule_item','construction_schedule_item'].includes(r.resource_type)?r.resource_id:null,text:`${r.action} ${r.resource_type}`}))];
    // Current row content, permissions and declared policy invalidate cached digests.
    bundle.fingerprint=createHash('sha256').update(JSON.stringify({tenantId,projectId,visibleModules,policy,schedule,workItems,inputs,links,baselineItems,holidays,departments,observations,actuals,plans,issues,shops,materials,submittals,contracts,payments,requests,changes:changes.map(r=>[r.id,r.content_hash]),notes,from,date})).digest('hex');
    return bundle;
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
