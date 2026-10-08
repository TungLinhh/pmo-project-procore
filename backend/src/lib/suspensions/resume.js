import{planScheduleChange}from'../schedule-planner/calculate.js';
export function planResume({projectId,resumeDate,availableDays,calendar,items,links,reference}){
 const unavailable=reason=>({status:'UNAVAILABLE',reason,plan:null,resources:[],rates:null,provenance:'DERIVED',manual_norm_url:`/hq/manpower?project=${projectId}&tab=norms`});
 if(calendar?.status!=='APPROVED'||!Number.isInteger(availableDays)||availableDays<=0)return unavailable('signed calendar and positive available working days required');
 if(items.some(i=>i.department_id==null))return unavailable('no activity-to-department mapping');
 if(reference?.project?.status!=='AVAILABLE'||!items.length)return unavailable('approved reference rate history required');
 if(items.some(i=>!(i.norm>0)||i.resource?.status!=='APPROVED'||!i.resource.approved_by||i.resource.current_daily_workers==null||!Number.isFinite(i.remaining_quantity)||i.remaining_quantity<0||!Number.isFinite(i.remaining_pct)||i.remaining_pct<0||!(i.weight>0)||i.weight_status!=='APPROVED'||!i.weight_signed_by))return unavailable('approved norm, quantities, workforce, weights and resource certification required');
 const resources=[],durations=[];let infeasible=null;
 for(const i of items){
  const r=i.resource,ref=reference.activities.find(a=>a.scope.id===i.id);if(ref?.status!=='AVAILABLE')return unavailable(`activity ${i.id} reference unavailable`);
  if(!Number.isInteger(r.remobilization_days)||!Number.isInteger(r.ramp_up_days)||!(r.ramp_up_factor>0&&r.ramp_up_factor<=1))return unavailable('approved remobilization and ramp-up required');
  const rateDeadline=ref.per_working_day>0?Math.floor(i.remaining_pct/ref.per_working_day):availableDays;
  const days=Math.min(availableDays,rateDeadline),effective=days-r.remobilization_days-r.ramp_up_days*(1-r.ramp_up_factor);
  if(effective<=0){infeasible='No productive days after remobilization and ramp-up';continue;}
  const workers=i.remaining_quantity===0?0:Math.ceil(i.remaining_quantity/(i.norm*effective));
  if(workers>r.max_daily_workers)infeasible='Required crew exceeds certified capacity';
  const regular=workers?Math.ceil(Math.max(0,i.remaining_quantity/(i.norm*workers)-r.ramp_up_days*r.ramp_up_factor)):0;
  const duration=workers?r.remobilization_days+r.ramp_up_days+regular:0;
  resources.push({activity_id:i.id,remaining_quantity:i.remaining_quantity,required_daily_workers:workers,extra_workers:Math.max(0,workers-r.current_daily_workers),worker_days:workers*(r.ramp_up_days+regular),remobilization_days:r.remobilization_days,ramp_up_days:r.ramp_up_days,ramp_up_factor:r.ramp_up_factor,effective_available_days:effective,equipment:r.equipment||{status:'UNAVAILABLE',reason:'certified equipment inputs missing'},norm_source_id:i.norm_id??null,resource_source_id:r.id??null,provenance:'DERIVED'});
  durations.push({id:i.id,duration_days:duration,department_id:i.department_id,not_before_date:i.not_before_date});
 }
 if(infeasible)return{...unavailable(infeasible),status:'INFEASIBLE',resources};
 const plan=planScheduleChange({project_id:projectId,anchor_date:resumeDate,calendar,items:durations,links},{target_end_date:calendarEnd(resumeDate,availableDays,calendar)});
 if(!plan.after)return unavailable(plan.reason);
 const scopeRate=(rows,ref,type,id)=>{const max=Math.max(...rows.map(i=>plan.activities.find(a=>a.activity_id===i.id).after.end_index));const weight=rows.reduce((n,i)=>n+i.weight,0),remaining=rows.reduce((n,i)=>n+i.weight*i.remaining_pct,0)/weight;const required=max>0?remaining/max:null;return{scope:{type,id},status:ref?.status==='AVAILABLE'&&required!=null?'AVAILABLE':'UNAVAILABLE',reference_per_working_day:ref?.per_working_day??null,required_per_working_day:required,compliant:ref?.status==='AVAILABLE'&&required!=null&&required+1e-9>=ref.per_working_day};};
 const rates={project:scopeRate(items,reference.project,'project',projectId),departments:[...new Set(items.map(i=>i.department_id).filter(Boolean))].map(id=>scopeRate(items.filter(i=>i.department_id===id),reference.departments.find(d=>d.scope.id===id),'department',id)),activities:items.map(i=>scopeRate([i],reference.activities.find(a=>a.scope.id===i.id),'activity',i.id))};
 const checks=[rates.project,...rates.departments,...rates.activities];const status=checks.some(c=>c.status==='UNAVAILABLE')?'UNAVAILABLE':plan.status==='INFEASIBLE'||checks.some(c=>!c.compliant)?'INFEASIBLE':'FEASIBLE';
 return{schema_version:1,status,reason:status==='FEASIBLE'?null:'Deadline or pre-suspension rate constraint not met',plan:{...plan,status},resources,rates,provenance:'DERIVED',formula_version:'resume-plan-1'};
}
import{plannerCalendar}from'../schedule-planner/calendar.js';
const calendarEnd=(start,days,calendar)=>plannerCalendar(calendar,start).dateAt(days);
