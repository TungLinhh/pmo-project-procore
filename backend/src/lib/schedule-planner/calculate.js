import {computeCpm} from '../cpm.js';
import {plannerCalendar,isoDate,calendarDays} from './calendar.js';
/**
 * Pure calculation: source adapter supplies a tenant-authorized immutable snapshot.
 * @param {{project_id:number,anchor_date:string,items:object[],links:object[],calendar?:object}} snapshot
 * @param {{delay_event?:{activity_id:number,duration_working_days:number,reason:string},target_end_date?:string}} request
 * @returns {object} Versioned read-only result; unavailable inputs never receive invented values.
 */
export function planScheduleChange(snapshot,request){
 if(!Number.isSafeInteger(snapshot.project_id)||snapshot.project_id<=0)throw new TypeError('project_id must be a positive integer');
 if(Boolean(request.delay_event)===Boolean(request.target_end_date))throw new TypeError('Provide exactly one delay event or target end date');
 if(request.target_end_date)isoDate(request.target_end_date);
 const event=request.delay_event;
 if(event&&(!Number.isSafeInteger(event.activity_id)||!Number.isInteger(event.duration_working_days)||event.duration_working_days<0||typeof event.reason!=='string'||!event.reason.trim()))throw new TypeError('Delay needs an activity, nonnegative integer working days and reason');
 const calendar=plannerCalendar(snapshot.calendar,snapshot.anchor_date),items=snapshot.items;
 if(!Array.isArray(items)||!Array.isArray(snapshot.links))throw new TypeError('items and links must be arrays');
 const unmapped=items.filter(i=>i.department_id==null).map(i=>i.id);
 const departments={status:unmapped.length===items.length?'UNAVAILABLE':unmapped.length?'PARTIAL':'AVAILABLE',...(unmapped.length===items.length?{reason:'no activity-to-department mapping'}:{}),rows:[],unmapped_activity_ids:unmapped};
 const base={schema_version:1,project_id:snapshot.project_id,request:structuredClone(request),calendar:calendar.metadata,assumptions:calendar.assumptions,department_deadline_shifts:departments,provenance:'DERIVED',formula_version:'schedule-planner-1',missing_inputs:[]};
 const unavailable=(reason,missing=[])=>({...base,status:'UNAVAILABLE',reason,missing_inputs:missing,activities:[],before:null,after:null,finish_shift:null,department_deadline_shifts:{...departments,status:'UNAVAILABLE',reason:departments.reason||reason}});
 if(!items.length)return unavailable('no schedule activities',['schedule activities']);
 if(new Set(items.map(i=>i.id)).size!==items.length||items.some(i=>!Number.isSafeInteger(i.id)||i.id<=0))throw new TypeError('Activity IDs must be unique positive integers');
 if(event&&!items.some(i=>i.id===event.activity_id))throw new TypeError('Delay activity not in project snapshot');
 const missing=items.filter(i=>!Number.isInteger(i.duration_days)||i.duration_days<0).map(i=>`activity ${i.id} duration_working_days`);
 if(missing.length)return unavailable('activity duration unavailable',missing);
 if(snapshot.links.some(l=>!Number.isInteger(l.lag_days??0)||(l.lag_days??0)<0))return unavailable('dependency lag must be a nonnegative integer working-day count',['supported dependency lag']);
 const done=i=>i.status==='DONE'||i.locked===true||i.actual_end_date!=null;
 if(event&&done(items.find(i=>i.id===event.activity_id)))return unavailable('completed activity cannot receive a new delay',['uncompleted delay activity']);
 const anchors=[],anchorLinks=[],fixedStarts=new Map(),durations=new Map();
 for(const i of items){
  let duration=i.duration_days;
  const start=i.actual_start_date||i.not_before_date;
  if(i.actual_end_date){if(!i.actual_start_date)return unavailable('actual end without actual start',[`activity ${i.id} actual_start_date`]);const startIndex=calendar.indexOf(i.actual_start_date),endIndex=calendar.indexOf(i.actual_end_date);if(startIndex==null||endIndex==null||endIndex<startIndex)return unavailable('actual dates outside anchor/calendar',[`activity ${i.id} compatible actual dates`]);duration=endIndex-startIndex;}
  if(done(i)&&(!i.actual_start_date||!i.actual_end_date))return unavailable('completed activity actual dates unavailable',[`activity ${i.id} actual_start_date and actual_end_date`]);
  if(start){const offset=calendar.indexOf(start);if(offset==null&&i.actual_start_date)return unavailable('actual start precedes planning anchor',[`activity ${i.id} compatible actual_start_date`]);if(i.actual_start_date){if(calendar.dateAt(offset)!==start)return unavailable('actual start is outside approved working calendar',[`activity ${i.id} actual start calendar alignment`]);fixedStarts.set(i.id,offset);}
   if(offset>0){const id=`release:${i.id}`;anchors.push({id,duration_days:offset});anchorLinks.push({predecessor_id:id,successor_id:i.id,link_type:'FS',lag_days:0});}}
  durations.set(i.id,duration);
 }
 const graph=changed=>computeCpm([...items.map(i=>({id:i.id,duration_days:durations.get(i.id)+(changed&&event?.activity_id===i.id?event.duration_working_days:0)})),...anchors],[...snapshot.links,...anchorLinks]);
 let before,after;try{before=graph(false);after=graph(true);}catch(error){return unavailable(error.message,['valid acyclic dependency graph']);}
 for(const [id,start] of fixedStarts)if(before.es[id]!==start||after.es[id]!==start)return unavailable('dependency change conflicts with fixed actual start',[`activity ${id} actual-start conflict`]);
 const pack=(cpm,i)=>({start_index:cpm.es[i.id],end_index:cpm.ef[i.id],start_date:i.actual_start_date||calendar.dateAt(cpm.es[i.id]),end_date:i.actual_end_date||calendar.dateAt(cpm.ef[i.id]),duration_working_days:cpm.ef[i.id]-cpm.es[i.id],float_working_days:cpm.float[i.id]});
 const activities=items.map(i=>({activity_id:i.id,department_id:i.department_id??null,before:pack(before,i),after:pack(after,i),float_consumed_working_days:Math.max(0,before.float[i.id]-after.float[i.id]),provenance:'DERIVED'}));
 const summary=cpm=>({duration_working_days:cpm.projectDuration,finish_date:calendar.dateAt(cpm.projectDuration),critical_path:cpm.critical.filter(id=>Number.isSafeInteger(id))});
 for(const id of new Set(items.map(i=>i.department_id).filter(id=>id!=null))){const rows=activities.filter(a=>a.department_id===id),first=Math.max(...rows.map(a=>a.before.end_index)),last=Math.max(...rows.map(a=>a.after.end_index));departments.rows.push({department_id:id,before_deadline:calendar.dateAt(first),after_deadline:calendar.dateAt(last),shift_working_days:last-first,shift_calendar_days:calendarDays(calendar.dateAt(first),calendar.dateAt(last)),source_activity_ids:rows.map(a=>a.activity_id),provenance:'DERIVED'});}
 const beforeSummary=summary(before),afterSummary=summary(after),targetIndex=request.target_end_date?calendar.indexOf(request.target_end_date):null;
 const infeasible=Boolean(request.target_end_date&&afterSummary.finish_date>request.target_end_date);
 return {...base,status:infeasible?'INFEASIBLE':'FEASIBLE',before:beforeSummary,after:afterSummary,activities,finish_shift:{working_days:after.projectDuration-before.projectDuration,calendar_days:calendarDays(beforeSummary.finish_date,afterSummary.finish_date)},target:request.target_end_date?{end_date:request.target_end_date,shortfall_working_days:targetIndex==null?null:Math.max(0,after.projectDuration-targetIndex),reason:infeasible?'Target precedes the dependency-constrained feasible finish':null}:null};
}
