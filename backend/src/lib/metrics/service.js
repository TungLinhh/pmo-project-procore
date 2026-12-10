import { workflowEvidence } from '../ai/workflow-evidence.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getPool } from '../../db/index.js';
import { canAccess } from '../permissions.js';
import { collectV2Metrics } from '../control-v2.js';
import { BUSINESS_TIMEZONE } from '../dates.js';
import { calculateMetrics,assertMetricContract,businessDate } from './calculate.js';
export const METRIC_SOURCE_TABLES=['projects','construction_schedule_items','work_items','schedule_links','schedule_baselines','schedule_baseline_items','activity_metric_inputs','project_metric_policies','kpi_targets','shop_drawings','materials','material_submittals','payments','payment_requests','payment_request_items','contracts','invoices','daily_reports','daily_work_items','daily_manpower','manpower_plans','manual_productivity_norms','site_holidays','departments','submittals','activities','boq_items','progress_entries','purchase_orders','purchase_order_lines','goods_receipts','goods_receipt_lines'];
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
    // Cùng connection + snapshot với phần còn lại: adapter tí hon đủ cho
    // collectV2Metrics (prepare → getAsync/allAsync, '?' → '$N').
    const txDb={prepare(sql){let n=0;const text=sql.replace(/\?/g,()=>`$${++n}`);return{getAsync:(...args)=>client.query(text,args).then(r=>r.rows[0]),allAsync:(...args)=>client.query(text,args).then(r=>r.rows)};}};
    const v2=await collectV2Metrics(projectId,txDb);
    // Mỗi miền một nguồn (lib/source-of-truth.js). `useShop` chỉ nói về shop
    // submittal; material submittal (MSB) và mua hàng có quyết định riêng.
    const resolved=v2.sources.resolved;
    const useShop=resolved.shop_submittals.source==='v2';
    const useMsb=resolved.material_submittals.source==='v2';
    const useMaterial=resolved.procurement.source==='v2';
    const useSchedule=resolved.progress.source==='v2';
    const policy=(await read('SELECT * FROM project_metric_policies WHERE project_id=$1 AND tenant_id=$2'))[0] || null;
    // Miền shop/material/schedule: dự án đã có dòng v2 thì đọc v2, chưa có mới
    // đọc bảng phẳng legacy. Không cộng gộp hai nguồn (sẽ đếm trùng).
    const schedule=!visibleModules.includes('schedule')?[]:useSchedule
      ?(await read(`SELECT a.id, a.code, a.name_vi, a.zone_id, a.status,
              a.planned_start AS plan_start_date, a.planned_end AS plan_end_date,
              a.duration_days AS plan_duration_days,
              b.contract_qty, b.unit_rate, COALESCE(pe.verified_qty,0) AS verified_qty
         FROM activities a
         LEFT JOIN boq_items b ON b.id=a.boq_item_id
         LEFT JOIN LATERAL (SELECT SUM(p.qty) AS verified_qty FROM progress_entries p
                             WHERE p.activity_id=a.id AND p.status='VERIFIED') pe ON true
        WHERE a.project_id=$1 AND a.tenant_id=$2 ORDER BY a.id`,[projectId,tenantId])).map(r=>{
          const done=String(r.status).toUpperCase()==='DONE',qty=Number(r.contract_qty);
          return{...r,work_item_id:null,progress_pct:done?1:qty>0?Math.max(0,Math.min(1,Number(r.verified_qty)/qty)):null};
        })
      :await scoped('construction_schedule_items');
    const workItems=visibleModules.includes('schedule')&&!useSchedule?await scoped('work_items'):[];
    const inputs=visibleModules.includes('schedule')&&!useSchedule?await read('SELECT * FROM activity_metric_inputs WHERE project_id=$1 AND tenant_id=$2 ORDER BY id'):[];
    const links=visibleModules.includes('schedule')&&!useSchedule?await scoped('schedule_links'):[];
    const baseline=!useSchedule&&policy?.baseline_id?(await read('SELECT b.* FROM schedule_baselines b JOIN projects p ON p.id=b.project_id WHERE b.id=$3 AND p.id=$1 AND p.tenant_id=$2',[projectId,tenantId,policy.baseline_id]))[0]:null;
    const baselineItems=baseline?await read('SELECT bi.* FROM schedule_baseline_items bi JOIN schedule_baselines b ON b.id=bi.baseline_id JOIN projects p ON p.id=b.project_id WHERE p.id=$1 AND p.tenant_id=$2 AND b.id=$3 ORDER BY bi.schedule_item_id',[projectId,tenantId,baseline.id]):[];
    const holidays=await read('SELECT id,holiday_date FROM site_holidays WHERE tenant_id IS NULL OR tenant_id=$1 ORDER BY id',[tenantId]);
    const observations=visibleModules.includes('daily_report')?await read(`SELECT dw.*,dr.report_date::text AS report_date FROM daily_work_items dw JOIN daily_reports dr ON dr.id=dw.daily_report_id JOIN projects p ON p.id=dr.project_id
      WHERE p.id=$1 AND p.tenant_id=$2 AND dr.report_date<=$3 AND dr.status IN ('SUBMITTED','REVIEW','APPROVED') ORDER BY dr.report_date,dw.id`,[projectId,tenantId,date]):[];
    const actuals=visibleModules.includes('daily_report')?await read(`SELECT dm.*,dr.project_id,dr.report_date::text AS report_date FROM daily_manpower dm JOIN daily_reports dr ON dr.id=dm.daily_report_id JOIN projects p ON p.id=dr.project_id
      WHERE p.id=$1 AND p.tenant_id=$2 AND dr.report_date<=$3 AND dr.status IS DISTINCT FROM 'CLOSED' ORDER BY dr.report_date,dm.id`,[projectId,tenantId,date]):[];
    const plans=visibleModules.includes('daily_report')?await read('SELECT * FROM manpower_plans WHERE project_id=$1 AND tenant_id=$2 ORDER BY id'):[];
    const issues=visibleModules.includes('issue')?await read('SELECT * FROM issues WHERE project_id=$1 AND tenant_id=$2 ORDER BY id'):[];
    // Submittal v2 giữ nguyên mã/trạng thái; chỉ đổi nhãn trình bày mà
    // classifyShopDrawing hiểu (REVIEWING là "đang duyệt"), phần còn lại để nguyên.
    const submittalV2=(useShop||useMsb)&&(visibleModules.includes('shop')||visibleModules.includes('material'))
      ?await read(`SELECT s.id, s.code, s.title_vi, s.type, s.status, s.submitted_at, s.approved_at
          FROM submittals s WHERE s.project_id=$1 AND s.tenant_id=$2 AND s.status<>'VOID' ORDER BY s.id`,[projectId,tenantId])
      :[];
    const approvedV2=new Set(['APPROVED','APPROVED_WITH_COMMENTS','IFC','AS_BUILT']);
    const shops=!visibleModules.includes('shop')?[]:useShop
      ?submittalV2.filter(r=>r.type!=='MATERIAL').map(r=>({
          id:r.id,drawing_code:r.code,name_vi:r.title_vi,
          status:r.status==='REVIEWING'?'REVIEW':r.status,
          planned_submit_date:null,actual_submit_date:r.submitted_at,
          approval_date:approvedV2.has(r.status)?r.approved_at:null,rs1_actual_date:null,
        }))
      :await scoped('shop_drawings');
    const poLines=!visibleModules.includes('material')||!useMaterial?null:await read(
      `WITH lines AS (
         SELECT pol.id, pol.material_code, pol.name_vi, pol.qty, po.expected_date,
                COALESCE(SUM(grl.qty_received) FILTER (WHERE gr.status='POSTED'),0) AS received,
                MAX(gr.received_date) FILTER (WHERE gr.status='POSTED') AS last_received
           FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id=pol.purchase_order_id
           LEFT JOIN goods_receipt_lines grl ON grl.purchase_order_line_id=pol.id
           LEFT JOIN goods_receipts gr ON gr.id=grl.goods_receipt_id
          WHERE po.project_id=$1 AND po.tenant_id=$2 AND po.status<>'CANCELLED'
          GROUP BY pol.id, po.expected_date)
       SELECT * FROM lines ORDER BY id`,[projectId,tenantId]);
    const materials=!visibleModules.includes('material')?[]:useMaterial
      ?poLines.map(r=>{
          const qty=Number(r.qty),received=Number(r.received),done=received>=qty;
          return{id:r.id,material_code:r.material_code,name_vi:r.name_vi,zone:null,work_item_id:null,
            progress_pct:qty>0?Math.min(1,received/qty):0,
            delivered_at:done?r.last_received:null,expected_delivery_at:r.expected_date,
            delivery_date_1:r.expected_date,
            procurement_status:done?'DELIVERED':received>0?'PARTIAL':'ORDERED'};
        })
      :await scoped('materials');
    const submittals=!visibleModules.includes('material')?[]:useMsb
      ?submittalV2.filter(r=>r.type==='MATERIAL').map(r=>({id:r.id,submittal_code:r.code,status:r.status,schedule_item_id:null}))
      :await scoped('material_submittals');
    const contracts=visibleModules.includes('payment')?await scoped('contracts'):[];
    const payments=visibleModules.includes('payment')?await read(`SELECT pay.* FROM payments pay JOIN projects p ON p.id=pay.project_id WHERE p.id=$1 AND p.tenant_id=$2 AND pay.status='PAID' AND (pay.paid_at AT TIME ZONE '${BUSINESS_TIMEZONE}')::date<=$3::date ORDER BY pay.id`,[projectId,tenantId,date]):[];
    const requests=visibleModules.includes('payment')?await read('SELECT pr.* FROM payment_requests pr JOIN invoices i ON i.id=pr.invoice_id JOIN contracts c ON c.id=i.contract_id JOIN projects p ON p.id=c.project_id WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY pr.id'):[];
    const departments=await read('SELECT * FROM departments WHERE tenant_id=$1 ORDER BY id',[tenantId]);
    const scheduleTables=!visibleModules.includes('schedule')?[]:useSchedule?['activities','boq_items','progress_entries','project_metric_policies','kpi_targets']:['construction_schedule_items','schedule_links','schedule_baselines','schedule_baseline_items','activity_metric_inputs','project_metric_policies','kpi_targets'];
    const shopTables=!visibleModules.includes('shop')?[]:useShop?['submittals']:['shop_drawings'];
    const materialTables=[...(visibleModules.includes('material')?useMaterial?['purchase_orders','purchase_order_lines','goods_receipts','goods_receipt_lines']:['materials']:[]),...(visibleModules.includes('material')&&!useMsb?['material_submittals']:[])];
    const eventTables=['projects',...scheduleTables,...shopTables,...materialTables,...(visibleModules.includes('payment')?['payments','payment_requests','payment_request_items','contracts','invoices']:[]),...(visibleModules.includes('daily_report')?['daily_reports','daily_work_items','daily_manpower','manpower_plans','manual_productivity_norms']:[]),...(visibleModules.includes('issue')?['issues']:[])];
    const changes=visibleModules.includes('audit')?await read(`SELECT id,operation AS action,source_table,source_key,content_hash,recorded_at AS created_at,
      CASE WHEN source_table='construction_schedule_items' THEN 'schedule_item' ELSE source_table END AS resource_type,
      CASE WHEN source_key ~ '^[0-9]+$' THEN source_key::integer ELSE NULL END AS resource_id,true AS history_event
      FROM project_history_events WHERE project_id=$1 AND tenant_id=$2 AND operation<>'BOOTSTRAP' AND source_table=ANY($3::text[]) AND recorded_at >= $4::date AND recorded_at <= $5::timestamptz ORDER BY recorded_at,id`,[projectId,tenantId,eventTables,from,asOf]):[];
    const notes=visibleModules.includes('daily_report')?await read(`SELECT dr.id,dr.notes,dr.report_date FROM daily_reports dr JOIN projects p ON p.id=dr.project_id WHERE p.id=$1 AND p.tenant_id=$2 AND dr.report_date<=$3 AND dr.notes IS NOT NULL ORDER BY dr.report_date DESC,dr.id DESC LIMIT 12`,[projectId,tenantId,date]):[];
    const revisionTables=['projects','site_holidays','departments',...scheduleTables,...(visibleModules.includes('daily_report')?['daily_reports','daily_work_items','daily_manpower']:[]),...(visibleModules.includes('issue')?['issues']:[]),...shopTables,...materialTables,...(visibleModules.includes('payment')?['payments','payment_requests','contracts']:[]),...(visibleModules.includes('audit')?['audit_log']:[])];
    const sourceRevisions=await read('SELECT DISTINCT ON(source_table,source_key) source_table,source_key,id AS revision,content_hash,schema_version FROM project_history_events WHERE project_id=$1 AND tenant_id=$2 AND source_table=ANY($3::text[]) ORDER BY source_table,source_key,id DESC',[projectId,tenantId,revisionTables]);
    await client.query('COMMIT');
    const bundle=calculateMetrics({policy,schedule,workItems,inputs,links,baseline,baselineItems,holidays,observations,actuals,plans,issues,shops,materials,contracts,payments,requests,departments,changes},{projectId,asOf,since:from,visibleModules,detailScope});
    for(const scope of [bundle.project,...bundle.departments,...bundle.activities])scope.metrics.forEach(assertMetricContract);
    bundle.source_revisions=[...sourceRevisions,...changes.map(r=>({source_table:'project_history_events',source_key:String(r.id),revision:r.id,content_hash:r.content_hash,schema_version:1}))];
    bundle.data_quality.phase0_reference=phase0Reference;
    // Nguồn đã chọn cho từng miền + việc v2 cần xử lý, cùng hợp đồng với
    // health/pillar-gates: công bố nguồn, không cộng gộp hai nguồn.
    bundle.sources=v2.sources;
    // Earned % cho dự án v2: nhánh trọng số ký duyệt trống -> lấy tiến độ v2
    // (source-of-truth) thay vì null, để landing và portfolio/health khớp nhau.
    if (useSchedule && v2.progress?.progress_pct != null) {
      const m = bundle.project.metrics.find((x) => x.key === 'earned_progress_pct');
      if (m && m.value == null) {
        m.value = v2.progress.progress_pct;
        m.status = 'available';
        delete m.unavailable_reason;
        m.confidence = { level: 'Medium', reasons: ['v2 progress (source-of-truth)'] };
      }
    }
    bundle.data_quality.v2_issues=v2.data_quality;
    bundle.workflow_records=workflowEvidence({projectId,schedule,issues,shops,materials,submittals,requests,asOf:date});
    bundle.narrative_records=[...issues.filter(i=>!['RESOLVED','CLOSED'].includes(i.status)).slice().reverse().map(r=>({source_id:`issue:${r.id}`,resource_type:'issue',resource_id:r.id,project_id:projectId,activity_id:r.source_resource==='schedule_item'?Number(r.source_id):null,text:`${r.title}: ${r.body || ''}`})),
      ...notes.map(r=>({source_id:`daily_note:${r.id}`,resource_type:'daily_note',resource_id:r.id,project_id:projectId,text:r.notes})),
      ...changes.slice(-12).map(r=>({source_id:`project_event:${r.id}`,resource_type:'project_event',resource_id:r.id,project_id:projectId,activity_id:['schedule_item','construction_schedule_item'].includes(r.resource_type)?r.resource_id:null,text:`${r.action} ${r.resource_type}`}))];
    // Current row content, permissions and declared policy invalidate cached digests.
    bundle.fingerprint=createHash('sha256').update(JSON.stringify({tenantId,projectId,visibleModules,policy,schedule,workItems,inputs,links,baselineItems,holidays,departments,observations,actuals,plans,issues,shops,materials,submittals,contracts,payments,requests,changes:changes.map(r=>[r.id,r.content_hash]),notes,from,date})).digest('hex');
    return bundle;
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
