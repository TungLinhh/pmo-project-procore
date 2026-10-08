import {planScheduleChange} from './calculate.js';
import {plannerCalendar,calendarDays} from './calendar.js';
const TYPES=['ACCEPT_DELAY','RESEQUENCE','PHASE_SCOPE','ADD_WORKERS','OVERTIME'];
const positive=value=>typeof value==='number'&&Number.isFinite(value)&&value>0;
const nonnegative=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
const approved=value=>value?.status==='APPROVED'&&typeof value.source_id==='string'&&value.source_id.trim()&&['RECORDED','USER_ENTERED'].includes(value.source_tag);
const missingImpact=missing_inputs=>({status:'UNAVAILABLE',missing_inputs});
/** Pure options from the same authorized snapshot; approvals here are evidence inputs, never a write. */
export function recoveryOptions(snapshot,request){
 const base=planScheduleChange(snapshot,request);
 const manual_norm_url=`/hq/manpower?project=${snapshot.project_id}&tab=norms`;
 const unavailable=(type,missing_inputs,reason)=>({type,status:'UNAVAILABLE',reason:reason||missing_inputs.join('; '),missing_inputs:[...new Set(missing_inputs)],new_finish_date:null,days_recovered:null,manpower_impact:missingImpact(['approved labor inputs']),cost_impact:missingImpact(['approved cost rates and scope']),equipment_impact:missingImpact(['approved equipment capacity and rates']),risk_notes:['Missing evidence prevents a verified recovery recommendation'],provenance:'DERIVED',manual_norm_url});
 const compareToOriginal=plan=>{
  if(plan===base)return plan;
  const original=new Map(base.activities.map(a=>[a.activity_id,a]));
  const departments=new Map(base.department_deadline_shifts.rows.map(d=>[d.department_id,d]));
  const calendar=plannerCalendar(snapshot.calendar,snapshot.anchor_date);
  return {...plan,before:base.before,
   activities:plan.activities.map(a=>({...a,before:original.get(a.activity_id).before,float_consumed_working_days:Math.max(0,original.get(a.activity_id).before.float_working_days-a.after.float_working_days)})),
   finish_shift:{working_days:plan.after.duration_working_days-base.before.duration_working_days,calendar_days:calendarDays(base.before.finish_date,plan.after.finish_date)},
   department_deadline_shifts:{...plan.department_deadline_shifts,rows:plan.department_deadline_shifts.rows.map(d=>{const before=departments.get(d.department_id).before_deadline;return {...d,before_deadline:before,shift_working_days:calendar.indexOf(d.after_deadline)-calendar.indexOf(before),shift_calendar_days:calendarDays(before,d.after_deadline)};})}};
 };
 const option=(type,plan=base,extra={})=>({type,status:'AVAILABLE',missing_inputs:[],new_finish_date:plan.after.finish_date,days_recovered:base.after.duration_working_days-plan.after.duration_working_days,target_met:request.target_end_date?plan.after.finish_date<=request.target_end_date:null,manpower_impact:missingImpact(['approved labor inputs']),cost_impact:missingImpact(['approved cost rates and scope']),equipment_impact:missingImpact(['approved equipment capacity and rates']),provenance:'DERIVED',calendar:plan.calendar,assumptions:plan.assumptions,manual_norm_url,plan:compareToOriginal(plan),...extra});
 const options=[];
 if(!base.after){
  for(const type of TYPES)options.push(unavailable(type,[...base.missing_inputs,base.reason,...(['ADD_WORKERS','OVERTIME'].includes(type)?['approved norm row in manual norm table','approved remaining quantity and current average daily workforce']:[])],base.reason));
 }else{
  options.push(option('ACCEPT_DELAY',base,{risk_notes:[`Accepts the computed finish shift of ${base.finish_shift.working_days} working days`,...(base.status==='INFEASIBLE'?['Requested deadline remains unmet; explicit acceptance of delay is required']:[])]}));
  options.push(resequence());options.push(phaseScope());options.push(labor('ADD_WORKERS'));options.push(labor('OVERTIME'));
 }
 return {schema_version:1,project_id:snapshot.project_id,formula_version:'recovery-options-1',source_fingerprint:snapshot.source_fingerprint??null,base,options,available_options:options.filter(o=>o.status==='AVAILABLE'),missing_inputs:[...new Set(options.flatMap(o=>o.missing_inputs))],provenance:'DERIVED'};

 function resequence(){
  const changes=[];
  const links=snapshot.links.map(link=>{
   const permission=link.overlap_permission;if(!approved(permission))return {...link};
   if(!['SS','FF'].includes(permission.link_type)||!Number.isInteger(permission.lag_days)||permission.lag_days<0)return {...link};
   if(permission.link_type===link.link_type&&permission.lag_days===(link.lag_days??0))return {...link};
   changes.push({link_id:link.id??null,predecessor_id:link.predecessor_id,successor_id:link.successor_id,before:{link_type:link.link_type,lag_days:link.lag_days??0},after:{link_type:permission.link_type,lag_days:permission.lag_days},approval_source_id:permission.source_id,provenance:permission.source_tag});
   return {...link,link_type:permission.link_type,lag_days:permission.lag_days};
  });
  if(!changes.length)return unavailable('RESEQUENCE',['approved overlap permission on an existing dependency link']);
  const plan=planScheduleChange({...snapshot,links},request);
  if(!plan.after)return unavailable('RESEQUENCE',plan.missing_inputs,plan.reason);
  if(plan.after.duration_working_days>=base.after.duration_working_days)return unavailable('RESEQUENCE',['recoverable overlap within existing approved dependency permissions']);
  return option('RESEQUENCE',plan,{link_changes:changes,risk_notes:['Overlap requires field coordination and the cited existing-link permission; no dependency is removed']});
 }
 function phaseScope(){
  const calendar=plannerCalendar(snapshot.calendar,snapshot.anchor_date),phases=[];
  for(const definition of snapshot.packages??[]){
   if(!approved(definition)||definition.handover_defined!==true||!Array.isArray(definition.activity_ids)||!definition.activity_ids.length)continue;
   const ids=new Set(definition.activity_ids),rows=base.activities.filter(a=>ids.has(a.activity_id));
   if(rows.length!==ids.size)continue;
   const index=Math.max(...rows.map(a=>a.after.end_index));
   if(index>=base.after.duration_working_days)continue;
   phases.push({package_id:definition.id,activity_ids:[...ids],handover_date:calendar.dateAt(index),earlier_than_project_finish_working_days:base.after.duration_working_days-index,approval_source_id:definition.source_id,provenance:definition.source_tag,external_predecessor_ids:[...new Set(snapshot.links.filter(l=>ids.has(l.successor_id)&&!ids.has(l.predecessor_id)).map(l=>l.predecessor_id))]});
  }
  if(!phases.length)return unavailable('PHASE_SCOPE',['approved package or zone with explicit activity membership and an earlier defined handover milestone']);
  return option('PHASE_SCOPE',base,{phases,risk_notes:['Phased handover requires its explicit acceptance scope and predecessor completion','Overall project finish and complete scope remain unchanged; days_recovered measures project finish only']});
 }
 function labor(type){
  const resources=(snapshot.recovery_resources??[]).filter(r=>!request.delay_event||r.activity_id===request.delay_event.activity_id);
  if(!resources.length){const id=request.delay_event?.activity_id;const item=snapshot.items.find(i=>i.id===id);return unavailable(type,[`approved resource inputs for activity ${id??'scope'}`,`activity ${id??'scope'} remaining quantity`,`activity ${id??'scope'} current average daily workforce`,`approved norm for ${item?.trade??'trade unavailable'} / ${item?.unit??'unit unavailable'} in manual norm table`]);}
  const candidates=[],failures=[];
  for(const resource of resources){
   const id=resource.activity_id,item=snapshot.items.find(i=>i.id===id),missing=[];
   if(!item){failures.push(`resource activity ${id} not in project`);continue;}
   if(!approved(resource))missing.push(`activity ${id} approved resource quantities/capacity/window`);
   if(!positive(resource.remaining_quantity))missing.push(`activity ${id} positive remaining quantity`);
   if(!positive(resource.current_daily_workers))missing.push(`activity ${id} current average daily workforce`);
   if(!Number.isInteger(resource.available_working_days)||resource.available_working_days<=0)missing.push(`activity ${id} available productive working days`);
   const norm=(snapshot.norms??[]).filter(n=>n.project_id===snapshot.project_id&&n.trade===resource.trade&&n.unit===resource.unit&&approved(n)&&positive(n.output_per_worker_day)&&Number.isSafeInteger(n.owner_id)&&n.owner_id>0).sort((a,b)=>b.version-a.version)[0];
   if(!norm)missing.push(`approved norm for ${resource.trade??'trade unavailable'} / ${resource.unit??'unit unavailable'} in manual norm table`);
   if(item.status==='DONE'||item.actual_end_date||item.locked)missing.push(`activity ${id} uncompleted remaining work`);
   const elapsed=item.actual_start_date?resource.elapsed_working_days:0;
   if(!Number.isInteger(elapsed)||elapsed<0)missing.push(`activity ${id} recorded elapsed working days`);
   if(type==='ADD_WORKERS'){
    if(!positive(resource.max_daily_workers))missing.push(`activity ${id} approved crew capacity`);
    if(!Number.isInteger(resource.mobilization_working_days)||resource.mobilization_working_days<0)missing.push(`activity ${id} approved mobilization working days`);
   }else if(!approved(resource.overtime)||!positive(resource.overtime.productivity_multiplier)||resource.overtime.productivity_multiplier<=1||!positive(resource.overtime.extra_hours_per_day))missing.push(`activity ${id} approved overtime productivity multiplier and extra hours`);
   if(missing.length){failures.push(...missing);continue;}
   const currentDays=Math.ceil(resource.remaining_quantity/(norm.output_per_worker_day*resource.current_daily_workers));
   if(currentDays+elapsed!==item.duration_days){failures.push(`activity ${id} duration conflicts with approved remaining quantity, norm and current workforce`);continue;}
   const workers=type==='ADD_WORKERS'?Math.ceil(resource.remaining_quantity/(norm.output_per_worker_day*resource.available_working_days)):resource.current_daily_workers;
   if(type==='ADD_WORKERS'&&(workers>resource.max_daily_workers||workers<=resource.current_daily_workers)){failures.push(`activity ${id} crew capacity sufficient for additional workers and requested window`);continue;}
   const multiplier=type==='OVERTIME'?resource.overtime.productivity_multiplier:1;
   const workDays=Math.ceil(resource.remaining_quantity/(norm.output_per_worker_day*workers*multiplier));
   if(workDays>resource.available_working_days){failures.push(`activity ${id} approved productivity sufficient for available working days`);continue;}
   const mobilization=type==='ADD_WORKERS'?resource.mobilization_working_days:0;
   const duration=elapsed+workDays+mobilization;
   if(duration>=item.duration_days){failures.push(`activity ${id} positive duration recovery after mobilization`);continue;}
   const plan=planScheduleChange({...snapshot,items:snapshot.items.map(i=>i.id===id?{...i,duration_days:duration}:i)},request);
   if(!plan.after){failures.push(...plan.missing_inputs,plan.reason);continue;}
   if(plan.after.duration_working_days>=base.after.duration_working_days){failures.push(`activity ${id} recovery on a finish-driving path`);continue;}
   const beforeWorkerDays=resource.current_daily_workers*currentDays,workerDays=workers*workDays,added=workers-resource.current_daily_workers;
   const manpower={status:'AVAILABLE',average_daily_workforce:workers,additional_average_daily_workforce:added,worker_days:workerDays,worker_days_before:beforeWorkerDays,worker_days_delta:workerDays-beforeWorkerDays,required_productive_worker_days:resource.remaining_quantity/(norm.output_per_worker_day*multiplier),norm_id:norm.id,norm_version:norm.version,norm_source_id:norm.source_id,resource_source_id:resource.source_id,provenance:'DERIVED',formula_version:'labor-recovery-1'};
   let cost=missingImpact(['approved labor and mobilization cost rates/currency']);const rates=resource.costs;
   if(approved(rates)&&typeof rates.currency==='string'&&rates.currency.trim()&&nonnegative(rates.worker_day_rate)&&(type==='ADD_WORKERS'?nonnegative(rates.mobilization_per_added_worker):nonnegative(rates.overtime_premium_per_worker_day))){
    const before=beforeWorkerDays*rates.worker_day_rate,after=workerDays*rates.worker_day_rate+(type==='ADD_WORKERS'?added*rates.mobilization_per_added_worker:workerDays*rates.overtime_premium_per_worker_day);
    cost={status:'AVAILABLE',scope:'selected_activity_labor_and_mobilization_only',currency:rates.currency,before,after,delta:after-before,source_id:rates.source_id,provenance:'DERIVED',project_total:missingImpact(['equipment, standby, downstream and contract cost effects'])};
   }
   candidates.push(option(type,plan,{manpower_impact:manpower,cost_impact:cost,activity_changes:[{activity_id:id,old_work_duration_days:item.duration_days,new_work_duration_days:duration,productive_working_days:workDays,mobilization_working_days:mobilization}],...(type==='OVERTIME'?{overtime:{extra_hours_per_day:resource.overtime.extra_hours_per_day,productivity_multiplier:multiplier,source_id:resource.overtime.source_id}}:{}),risk_notes:type==='ADD_WORKERS'?['Crew capacity and mobilization use the cited approved inputs','Equipment, standby and contract cost effects remain uncomputed']:['Overtime productivity is explicitly approved, not inferred from hours','Fatigue, site rules and equipment availability need review; project-wide costs remain uncomputed']}));
  }
  if(!candidates.length)return unavailable(type,failures.length?failures:['supported recovery inputs']);
  candidates.sort((a,b)=>b.days_recovered-a.days_recovered||a.activity_changes[0].activity_id-b.activity_changes[0].activity_id);
  return {...candidates[0],unsupported_inputs:[...new Set(failures)],alternatives:candidates.slice(1)};
 }
}
