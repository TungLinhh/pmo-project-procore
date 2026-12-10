import { classifyShopDrawing } from '../shop-presentation.js';
import { businessToday } from '../dates.js';
import {pillarReadiness} from './pillar-readiness.js';
import { scheduleCompletion, normalizeProgress, toProgressPct } from '../progress-presentation.js';
import { computeCpm } from '../cpm.js';
import { reconciliationReport } from '../manpower-units.js';

/** @typedef {'RECORDED'|'DERIVED'|'USER_ENTERED'|'ASSUMED'} Provenance */
/** @typedef {{type:'project'|'department'|'activity',project_id:number,department_id?:number,activity_id?:number}} MetricScope */
/** @typedef {{resource_type:string,resource_id:number,project_id:number}} SourceRecord */
/** @typedef {{level:'High'|'Medium'|'Low',reasons:string[]}} Confidence */
/** @typedef {{id:string,key:string,pillar:string,unit:string,scope:MetricScope,as_of:string,formula_version:string,source_records:SourceRecord[],provenance:Provenance,confidence:Confidence}} MetricEvidence */
/** @typedef {MetricEvidence & ({status:'available',value:number|number[]}|{status:'unavailable',value:null,unavailable_reason:string})} Metric */
export const FORMULA_VERSION = 'pmo.metrics.v1';
export const PILLARS = ['construction','shop_drawings','materials','payments'];
export const businessDate = (value=new Date()) => businessToday(new Date(value));
export const dateText = value => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}` : value == null ? null : String(value).slice(0,10);
const sum = (rows,fn) => rows.reduce((n,r)=>n+fn(r),0);
const finite = v => v != null && v!=='' && Number.isFinite(Number(v));
const daysBetween = (a,b) => Math.round((Date.parse(b)-Date.parse(a))/86400000);
const ref = (type,id,projectId) => ({resource_type:type,resource_id:Number(id),project_id:projectId});
const unique = rows => [...new Map(rows.map(r=>[`${r.resource_type}:${r.resource_id}`,r])).values()];
export function workingDays(from,to,weekdays,holidays=[]) {
  if(!from || !to || !Array.isArray(weekdays) || !weekdays.length || to<from) return null;
  const distance=daysBetween(from,to);
  if(!Number.isFinite(distance)||distance>36600) return null;
  const allowed=new Set(weekdays), first=new Date(from+'T00:00:00Z').getUTCDay() || 7;
  const total=distance+1;
  let count=Math.floor(total/7)*allowed.size;
  for(let offset=0;offset<total%7;offset++)if(allowed.has((first-1+offset)%7+1))count++;
  for(const text of new Set(holidays.map(r=>dateText(r.holiday_date))))if(text>=from && text<=to && allowed.has(new Date(text+'T00:00:00Z').getUTCDay() || 7))count--;

  return count;
}

/** Pure formulas over a tenant-scoped, repeatable-read snapshot. @returns {{project:{scope:MetricScope,metrics:Metric[]},departments:object[],activities:object[]}} */
export function calculateMetrics(data,{projectId,asOf,since,visibleModules,detailScope='full'}) {
  const asDate=businessDate(asOf), sinceDate=dateText(since);
  // metrics/service.js quyết định nguồn cho từng miền bằng source-of-truth.js và
  // không trộn hai nguồn. Nhánh v2 chiếu cột có tên (không có `project_id`);
  // nhánh legacy trả nguyên dòng `SELECT *` (luôn có `project_id`). Dùng đúng
  // khác biệt đó để citation mang resource_type của bảng v2, nhờ vậy revision
  // tra đúng bảng (project-events.sourceTables) thay vì bảng legacy trùng id.
  const v2Row = (row) => !Object.hasOwn(row, 'project_id');
  const rowSourceType = {
    schedule: (row) => v2Row(row) ? 'activity' : 'schedule_item',
    shop: (row) => v2Row(row) ? 'submittal' : 'shop_drawing',
    material: (row) => v2Row(row) ? 'purchase_order_line' : 'material',
  };
  const policy=data.policy || {};
  const knownCalendar=Array.isArray(policy.working_weekdays) && policy.working_weekdays.length && policy.calendar_source && policy.owner_id;
  const weekdays=knownCalendar?policy.working_weekdays:null;
  const activityInputs=new Map(data.inputs.map(r=>[r.schedule_item_id,r]));
  const workItems=new Map(data.workItems.map(r=>[r.id,r]));
  const currentDay=businessDate();
  const leaves=data.schedule.filter(r=>activityInputs.get(r.id)?.is_leaf!==false && workItems.get(r.work_item_id)?.item_type!=='GROUP');
  const baseline=new Map(data.baselineItems.map(r=>[r.schedule_item_id,r]));
  const observationsByWork=new Map();
  for(const observation of data.observations){const rows=observationsByWork.get(observation.work_item_id)||[];rows.push(observation);observationsByWork.set(observation.work_item_id,rows);}
  const departmentByWork=new Map(data.schedule.map(r=>[r.work_item_id,activityInputs.get(r.id)?.department_id]));
  const progressAt=(row,date,current=false)=>{
    if(current && date===currentDay)return normalizeProgress(row.progress_pct);
    const obs=(observationsByWork.get(row.work_item_id)||[]).filter(o=> dateText(o.report_date)<=date && normalizeProgress(o.progress_pct)!=null);
    const last=obs.at(-1);
    if(!last || dateText(last.report_date)!==date)return null;
    const sameDate=obs.filter(o=>dateText(o.report_date)===dateText(last.report_date));
    const values=sameDate.map(o=>normalizeProgress(o.progress_pct));
    return new Set(values).size===1?values[0]:null;
  };
  const deptForWork=wi=>departmentByWork.get(wi);
  let cpm=null,cpmReason='Missing activity durations';
  if(leaves.length && leaves.every(r=>finite(r.plan_duration_days) && Number(r.plan_duration_days)>=0)){
    try{const ids=new Set(leaves.map(r=>r.id));cpm=computeCpm(leaves.map(r=>({id:r.id,duration_days:Number(r.plan_duration_days)})),data.links.filter(l=>ids.has(l.predecessor_id)&&ids.has(l.successor_id)));}
    catch(e){cpmReason=e.message;}
  }
  const reconcile=reconciliationReport(data.plans,data.actuals);
  const normalRef=`/hq/manpower?project=${projectId}&tab=norms`;
  function scopeMetrics(scope,rows){
    const rowIds=new Set(rows.map(r=>r.id)),workIds=new Set(rows.map(r=>r.work_item_id));
    /** @type {Metric[]} */ const metrics=[];
    const prefix=`${scope.type}:${scope.activity_id || scope.department_id || projectId}`;
    const anchor=ref('project',projectId,projectId);
    const sourceRows=rows.map(r=>ref(rowSourceType.schedule(r),r.id,projectId));
    const evidence=unique([anchor,...sourceRows,...rows.filter(r=>activityInputs.has(r.id)).map(r=>ref('activity_metric_input',activityInputs.get(r.id).id,projectId))]);
    /** @param {string} key @param {number|number[]|null} value @param {{pillar?:string,unit?:string,sources?:SourceRecord[],reason?:string,provenance?:Provenance,confidence?:'High'|'Medium'|'Low'}} [opts] */
    const add=(key,value,opts={})=>{
      const reason=opts.reason || (value==null?'Required source data unavailable':'Recorded scope; source completeness is not certified');
      metrics.push({id:`${prefix}:${key}`,key,pillar:opts.pillar || 'construction',unit:opts.unit || 'count',scope,as_of:asOf,formula_version:FORMULA_VERSION,
        source_records:unique(opts.sources?.length?opts.sources:[anchor]),provenance:opts.provenance || 'DERIVED',confidence:{level:value==null?'Low':opts.confidence || 'Medium',reasons:[reason]},
        ...(value==null?{status:'unavailable',value:null,unavailable_reason:reason}:{status:'available',value})});
    };
    const allowed=module=>visibleModules.includes(module);
    const weightsKnown=rows.length>0 && rows.every(r=>finite(activityInputs.get(r.id)?.weight) && Number(activityInputs.get(r.id).weight)>0);
    const signed=weightsKnown && rows.every(r=>activityInputs.get(r.id).weight_status==='APPROVED' && activityInputs.get(r.id).weight_signed_by);
    const totalWeight=weightsKnown?sum(rows,r=>Number(activityInputs.get(r.id).weight)):null;
    const averageAt=(date,current)=>weightsKnown && rows.every(r=>progressAt(r,date,current)!=null)
      ? sum(rows,r=>Number(activityInputs.get(r.id).weight)*toProgressPct(progressAt(r,date,current)))/totalWeight : null;
    const earned=allowed('schedule')?averageAt(asDate,true):null;
    const weightOpts={unit:'%',sources:evidence,provenance:signed?'DERIVED':'ASSUMED',reason:signed?'Explicit signed leaf weights':'Unsigned explicit leaf weights; no equal-weight fallback',confidence:signed?'High':'Low'};
    add('earned_progress_pct',earned,{...weightOpts,reason:earned==null?'Missing leaf weights/progress or schedule permission':weightOpts.reason});
    let planned=null;
    const baselineReady=policy.planned_curve_approved && policy.baseline_id && data.baseline?.is_current && data.baseline?.applied_at && knownCalendar;
    if(allowed('schedule') && baselineReady && weightsKnown && rows.every(r=>baseline.get(r.id)?.plan_start_date && baseline.get(r.id)?.plan_end_date)){
      const fractions=rows.map(r=>{
        const b=baseline.get(r.id), start=dateText(b.plan_start_date), end=dateText(b.plan_end_date);
        const denominator=workingDays(start,end,weekdays,data.holidays);
        const elapsed=asDate<start?0:workingDays(start,asDate<end?asDate:end,weekdays,data.holidays);
        return denominator>0 && elapsed!=null?Math.min(1,elapsed/denominator):null;
      });
      if(fractions.every(v=>v!=null))planned=sum(rows,(r)=>Number(activityInputs.get(r.id).weight)*fractions[rows.indexOf(r)])/totalWeight*100;
    }
    const planSources=unique([...evidence,...(policy.project_id?[ref('metric_policy',projectId,projectId)]:[]),...data.baselineItems.filter(b=>rowIds.has(b.schedule_item_id)).map(()=>ref('schedule_baseline',policy.baseline_id,projectId)),...data.holidays.map(h=>ref('site_holiday',h.id,projectId))]);
    add('planned_progress_pct',planned,{...weightOpts,sources:planSources,reason:planned==null?'No explicit calendar, approved planned curve or complete official baseline':'Owner-approved linear interpolation over declared working days'});
    add('spi',signed && earned!=null && planned>0?earned/planned:null,{unit:'ratio',sources:planSources,reason:signed && planned>0?'Earned weighted progress / planned weighted progress':'SPI requires signed weights, approved baseline/curve, calendar and nonzero planned progress'});
    add('cpi',null,{unit:'ratio',reason:'Actual-cost ledger unavailable; payment amounts are not actual cost'});
    const prior=allowed('schedule')?averageAt(sinceDate,false):null;
    const denominator=knownCalendar?workingDays(sinceDate,asDate,weekdays,data.holidays):null;
    // Progress observations at period endpoints: count working days strictly AFTER the first endpoint.
    const firstWorking=knownCalendar?workingDays(sinceDate,sinceDate,weekdays,data.holidays):null;
    const elapsed=denominator!=null?denominator-firstWorking:null;
    const rate=earned!=null && prior!=null && elapsed>0?(earned-prior)/elapsed:null;
    const rateSources=unique([...evidence,...data.observations.filter(o=>workIds.has(o.work_item_id)).map(o=>ref('daily_work_item',o.id,projectId)),...data.holidays.map(h=>ref('site_holiday',h.id,projectId)),...(policy.project_id?[ref('metric_policy',projectId,projectId)]:[])]);
    add('progress_rate_per_working_day',rate,{...weightOpts,unit:'pp/working-day',sources:rateSources,reason:rate==null?'Missing calendar, weights or complete endpoint observations':'Weighted progress change / declared working days after the first endpoint'});
    add('progress_rate_per_week',rate==null?null:rate*new Set(weekdays).size,{...weightOpts,unit:'pp/week',sources:rateSources,reason:rate==null?'Daily rate or working calendar unavailable':'Daily rate × declared working weekdays; holiday coverage remains in the observed window'});
    const unfinished=rows.filter(r=>progressAt(r,asDate,true)==null || progressAt(r,asDate,true)<1);
    // T12: đếm hoàn thành (recorded, chuẩn hoá chung) TÁCH KHỎI % gia quyền
    // (earned, observation-based bên trên). Null không đoán; scale-100 chuẩn hoá.
    const completion=scheduleCompletion(rows.map(r=>({progress_pct:r.progress_pct,plan_end_date:r.plan_end_date,status:r.status})),asDate);
    add('schedule_completed_count',allowed('schedule')?completion.completed:null,{sources:evidence,reason:`Completed ${completion.completed} of ${completion.total} recorded items (denominator ${completion.total}); ${completion.missing.length} unknown-progress row(s), never imputed`});
    add('schedule_total_count',allowed('schedule')?completion.total:null,{sources:evidence,reason:`Denominator for completion counts: ${completion.total} recorded scope items`});
    const delay=allowed('schedule') && rows.length && unfinished.every(r=>r.plan_end_date && progressAt(r,asDate,true)!=null)
      ? Math.max(0,...unfinished.map(r=>daysBetween(dateText(r.plan_end_date),asDate))) : null;
    add('delay_days',delay,{unit:'calendar-days',sources:evidence,reason:delay==null?'Missing dates/progress or schedule permission':'Maximum elapsed calendar days after an incomplete leaf activity deadline'});
    add('critical_path_items',allowed('schedule') && cpm && rows.length?cpm.critical.filter(id=>rowIds.has(id)):null,{unit:'activity-ids',sources:unique([...sourceRows,...data.links.map(l=>ref('schedule_link',l.id,projectId))]),provenance:'ASSUMED',reason:cpm?'CPM over recorded durations and dependencies; graph completeness unsigned':cpmReason});
    if(scope.type==='activity')add('float_days',cpm?cpm.float[scope.activity_id]??null:null,{unit:'schedule-days',sources:evidence,provenance:'ASSUMED',reason:cpm?'CPM late start minus early start; graph completeness unsigned':cpmReason});
    const inScope=record=>scope.type==='project' || rows.some(r=>r.work_item_id && r.work_item_id===record.work_item_id);
    const issues=data.issues.filter(r=>scope.type==='project' || (r.source_resource==='schedule_item' && rows.some(a=>a.id===Number(r.source_id))));
    const open=issues.filter(r=>!['CLOSED','RESOLVED'].includes(r.status) && dateText(r.created_at)<=asDate);
    const issueSources=[anchor,...open.map(r=>ref('issue',r.id,projectId))];
    add('issues_open',allowed('issue')?open.length:null,{sources:issueSources,reason:allowed('issue')?'Open issue count in the queried scope':'Issue permission unavailable'});
    for(const sev of ['HIGH','MEDIUM','LOW','CRITICAL'])add(`issues_${sev.toLowerCase()}`,allowed('issue')?open.filter(r=>r.severity.toUpperCase()===sev).length:null,{sources:issueSources});
    add('issue_age_max_days',allowed('issue') && open.length?Math.max(...open.map(r=>daysBetween(dateText(r.created_at),asDate))):null,{unit:'calendar-days',sources:issueSources,reason:open.length?'Oldest open issue since created date':'No open issue age denominator'});
    for(const [name,min,max] of [['0_7',0,7],['8_30',8,30],['over_30',31,Infinity]])add(`issues_age_${name}`,allowed('issue')?open.filter(r=>{const age=daysBetween(dateText(r.created_at),asDate);return age>=min&&age<=max;}).length:null,{sources:issueSources});
    const shops=data.shops.filter(inScope);
    // T11/Q1: backlog = official SUBMITTED/REVIEW (derived, conflict ghi reason).
    // approval_date legacy không backfill APPROVED; REJECTED không pending.
    const shopClasses=new Map(shops.map(r=>[r.id,classifyShopDrawing(r,asDate)]));
    const shopBacklog=shops.filter(r=>shopClasses.get(r.id).derived.reviewPending);
    const shopConflicts=shops.filter(r=>shopClasses.get(r.id).conflict);
    add('shop_approval_backlog',allowed('shop')?shopBacklog.length:null,{pillar:'shop_drawings',provenance:'DERIVED',reason:`Official SUBMITTED/REVIEW without decision; legacy approval_date never backfills APPROVED${shopConflicts.length?`; ${shopConflicts.length} legacy conflict(s) shown separately`:''}`,sources:[anchor,...shopBacklog.map(r=>ref(rowSourceType.shop(r),r.id,projectId))]});
    const materials=data.materials.filter(inScope), materialSources=[anchor,...materials.map(r=>ref(rowSourceType.material(r),r.id,projectId))];
    const readiness=pillarReadiness({shops,materials,asDate});
    add('shop_backlog_max_age_days',allowed('shop')?readiness.shop_max_age_days:null,{pillar:'shop_drawings',unit:'days',sources:[anchor,...shopBacklog.map(r=>ref(rowSourceType.shop(r),r.id,projectId))],reason:readiness.shop_reason});
    add('material_delivery_vs_need_days',null,{pillar:'materials',unit:'days',sources:materialSources,reason:readiness.material_reason});
    const arrived=materials.filter(r=>r.delivered_at && dateText(r.delivered_at)<=asDate);
    const overdue=materials.filter(r=>(!r.delivered_at || dateText(r.delivered_at)>asDate) && r.expected_delivery_at && dateText(r.expected_delivery_at)<asDate);
    add('materials_arrived',allowed('material')?arrived.length:null,{pillar:'materials',sources:materialSources});
    add('materials_overdue',allowed('material')?overdue.length:null,{pillar:'materials',sources:materialSources});
    add('materials_arrival_unknown',allowed('material')?materials.filter(r=>!r.delivered_at && !r.expected_delivery_at).length:null,{pillar:'materials',sources:materialSources});
    // Cash and contracts lack department/activity allocation: never spread money by guessed weights.
    const moneyScope=scope.type==='project' && allowed('payment');
    const paymentSources=moneyScope?[anchor,...data.payments.map(r=>ref('payment',r.id,projectId)),...data.requests.map(r=>ref('payment_request',r.id,projectId)),...data.contracts.map(r=>ref('contract',r.id,projectId))]:[anchor];
    const paid=moneyScope && data.payments.length && data.payments.every(r=>finite(r.paid_amount))?sum(data.payments,r=>Number(r.paid_amount)):null;
    const contract=moneyScope && data.contracts.length && data.contracts.every(r=>finite(r.total_value))?sum(data.contracts,r=>Number(r.total_value)):null;
    add('payment_paid_amount',paid,{pillar:'payments',unit:'VND',sources:paymentSources,provenance:'RECORDED',reason:paid==null?'Cash records unavailable, unallocated scope or payment permission absent':'Recorded paid_amount; not an actual-cost ledger'});
    add('payment_contract_value',contract,{pillar:'payments',unit:'VND',sources:paymentSources,provenance:'RECORDED'});
    const cashPct=paid!=null && contract>0?paid/contract*100:null;
    add('payment_cash_pct',cashPct,{pillar:'payments',unit:'%',sources:paymentSources});
    add('payment_cash_vs_progress_pp',cashPct!=null && earned!=null?cashPct-earned:null,{pillar:'payments',unit:'pp',sources:unique([...paymentSources,...evidence]),provenance:signed?'DERIVED':'ASSUMED',reason:'Disbursed cash / contract value minus earned progress; descriptive comparison, not CPI'});
    add('payment_overdue_count',moneyScope?data.requests.filter(r=>['PENDING','SUBMITTED','APPROVED'].includes(r.status) && r.due_date && dateText(r.due_date)<asDate).length:null,{pillar:'payments',sources:paymentSources});
    add('derived_productivity',null,{unit:'output/worker-day',sources:[anchor,...data.actuals.map(r=>ref('daily_manpower',r.id,projectId))],reason:`${reconcile.counts.unconvertible || reconcile.counts.ambiguous?'Unusable attendance exists; no imputation. ':'No verified item output / worker-day pairing. '}Use manual norm table ${normalRef}`});
    add('headcount_recommendation',null,{unit:'workers',sources:[anchor],reason:`Headcount planning is outside Phase 1; verified quantity, norm and calendar required. Use manual norm table ${normalRef}`});
    const scopedChanges=data.changes.filter(r=>scope.type==='project' || rows.some(a=>r.resource_type==='schedule_item' && a.id===r.resource_id));
    add('changes_since_count',allowed('audit')?scopedChanges.length:null,{sources:[anchor,...scopedChanges.map(r=>ref(r.history_event?'project_event':'audit_event',r.id,projectId))],reason:`Recorded source events since ${sinceDate}; history coverage is limited to captured events`});
    return {scope,metrics};
  }
  const project=scopeMetrics({type:'project',project_id:projectId},leaves);
  const selectedScope=(scope,rows)=>detailScope==='full'||detailScope===`${scope.type}:${scope.activity_id||scope.department_id}`?scopeMetrics(scope,rows):{scope,metrics:[]};
  const departments=[...new Set(leaves.map(r=>activityInputs.get(r.id)?.department_id).filter(Boolean))].map(id=>({...selectedScope({type:'department',project_id:projectId,department_id:id},leaves.filter(r=>activityInputs.get(r.id)?.department_id===id)),name:data.departments.find(d=>d.id===id)?.name_vi || ''}));
  const activities=leaves.map(r=>({...selectedScope({type:'activity',project_id:projectId,activity_id:r.id,department_id:activityInputs.get(r.id)?.department_id || undefined},[r]),name:r.name_vi || r.name_en || ''}));
  const quality=leaves.map(r=>{
    const input=activityInputs.get(r.id), wi=workItems.get(r.work_item_id), missing=[];
    if(!input?.weight)missing.push('weight');
    if(!wi)missing.push('work_item_mapping');
    if(!finite(wi?.planned_qty))missing.push('quantity');
    if(!wi?.unit)missing.push('unit');
    if(!input?.department_id)missing.push('department');
    return {schedule_item_id:r.id,work_item_id:r.work_item_id || null,name:r.name_vi,missing};
  }).filter(r=>r.missing.length);
  const countBy = (rows, key) => Object.entries(rows.reduce((counts,row) => {
    const status=String(row[key] || 'UNKNOWN').toUpperCase();
    counts[status]=(counts[status] || 0)+1;
    return counts;
  },{})).map(([status,count])=>({status,count})).sort((a,b)=>a.status.localeCompare(b.status));
  const projectMetric = key => project.metrics.find(metric=>metric.key===key)?.value ?? null;
  const materialTotal=data.materials.length;
  const arrived=projectMetric('materials_arrived'), overdue=projectMetric('materials_overdue'), unknown=projectMetric('materials_arrival_unknown');
  const waiting=arrived!=null&&overdue!=null&&unknown!=null&&arrived+overdue+unknown<=materialTotal
    ? materialTotal-arrived-overdue-unknown : null;
  return {pillars:PILLARS,formula_version:FORMULA_VERSION,as_of:asOf,since:sinceDate,project,departments,activities,manual_norm_url:normalRef,
    dashboard:{
      shop:{available:visibleModules.includes('shop'),total:data.shops.length,statuses:countBy(data.shops,'status')},
      materials:{available:visibleModules.includes('material'),total:materialTotal,arrived,overdue,unknown,waiting},
    },
    data_quality:{dataset_scope:policy.dataset_scope || 'UNKNOWN',dataset_note:policy.dataset_note || 'Coverage has not been certified as full client data',activities:quality,
      manpower_reconciliation:{...reconcile,dataset_scope:policy.dataset_scope || 'UNKNOWN'},calendar_available:!!knownCalendar,unallocated_financial_records:data.payments.length,
      missing_department_records:{shop_drawings:data.shops.filter(r=>!deptForWork(r.work_item_id)).length,materials:data.materials.filter(r=>!deptForWork(r.work_item_id)).length}}};
}

/** Runtime enforcement of the JSDoc result union at the service boundary. */
export function assertMetricContract(metric){
 const validValue=typeof metric.value==='number'?Number.isFinite(metric.value):Array.isArray(metric.value)&&metric.value.every(v=>Number.isSafeInteger(v));
 if(!metric.id||!metric.key||!PILLARS.includes(metric.pillar)||!['project','department','activity'].includes(metric.scope?.type)||!Number.isSafeInteger(metric.scope.project_id)||!metric.as_of||metric.formula_version!==FORMULA_VERSION||!Array.isArray(metric.source_records)||!metric.source_records.length||metric.source_records.some(r=>!r.resource_type||!Number.isSafeInteger(r.resource_id))||!['RECORDED','DERIVED','USER_ENTERED','ASSUMED'].includes(metric.provenance)||!['High','Medium','Low'].includes(metric.confidence?.level)||!metric.confidence.reasons?.length)throw Error('Invalid metric evidence contract');
 if(metric.status==='available' && !validValue)throw Error('Available metric needs a finite value');
 if(metric.status==='unavailable' && (metric.value!==null || !metric.unavailable_reason))throw Error('Unavailable metric needs a null value and reason');
 if(!['available','unavailable'].includes(metric.status))throw Error('Unknown metric availability');
 return metric;
}
