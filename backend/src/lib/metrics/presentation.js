// HTTP presentation only. Deterministic formulas and AI retain the full service contract.
import {readPage} from '../pagination.js';
const primary=new Set(['earned_progress_pct','planned_progress_pct','spi','cpi','progress_rate_per_working_day','progress_rate_per_week','delay_days','issues_open','shop_approval_backlog','shop_backlog_max_age_days','material_delivery_vs_need_days','materials_overdue','payment_cash_vs_progress_pp','payment_paid_amount','payment_contract_value','payment_cash_pct','payment_overdue_count','schedule_completed_count','schedule_total_count']);
export function presentMetrics(bundle,query={}){
 const section=query.section||'summary';
 if(query.fingerprint&&query.fingerprint!==bundle.fingerprint)throw Object.assign(Error('Metrics changed; refresh the dashboard before opening evidence'),{status:409});
 const meta={as_of:bundle.as_of,since:bundle.since,formula_version:bundle.formula_version,fingerprint:bundle.fingerprint};
 const metric=m=>({...m,source_records:m.source_records.slice(0,1),source_record_count:m.source_records.length,evidence_url:`/projects/${bundle.project.scope.project_id}/metrics?section=evidence&metric_id=${encodeURIComponent(m.id)}&fingerprint=${bundle.fingerprint}&since=${bundle.since}`});
 const scope=s=>({...s,metrics:s.metrics.map(metric)});
 const page=(rows,extra={})=>{const {limit,offset}=readPage(query,{defaultLimit:25,maxLimit:100});return {...meta,...extra,rows:rows.slice(offset,offset+limit),total:rows.length,limit,offset};};
 switch(section){
  case 'summary':return {...meta,pillars:bundle.pillars,manual_norm_url:bundle.manual_norm_url,dashboard:bundle.dashboard,project:{...bundle.project,metrics:bundle.project.metrics.filter(m=>primary.has(m.key)).map(metric)},counts:{activities:bundle.activities.length,departments:bundle.departments.length,quality:bundle.data_quality.activities.length}};
  case 'project':return {...meta,project:scope(bundle.project)};
  case 'activities':return page(bundle.activities.map(({scope,name})=>({scope,name})));
  case 'departments':return page(bundle.departments.map(({scope,name})=>({scope,name})));
  case 'activity':case 'department':{
   const id=Number(query[`${section}_id`]);
   const found=bundle[section==='activity'?'activities':'departments'].find(s=>s.scope[`${section}_id`]===id);
   if(!found)throw Object.assign(Error('Metric scope not found'),{status:404});
   return {...meta,item:scope(found)};
  }
  case 'quality':{const {activities,...quality}=bundle.data_quality;return page(activities,quality);}
  case 'evidence':{
   const found=[bundle.project,...bundle.departments,...bundle.activities].flatMap(s=>s.metrics).find(m=>m.id===query.metric_id);
   if(!found)throw Object.assign(Error('Metric not found'),{status:404});
   return page(found.source_records,{metric_id:found.id});
  }
  case 'full':{const {narrative_records,...full}=bundle;return full;}
  default:throw Object.assign(Error('Unknown metric section'),{status:400});
 }
}
