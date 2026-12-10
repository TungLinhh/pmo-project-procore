import {isoDate} from '../schedule-planner/calendar.js';
import {addDaysStr} from '../dates.js';
import {normalizeProgress} from '../progress-presentation.js';
import {planningScheduleSource} from '../baseline.js';
export const dateShift=(date,days)=>{isoDate(date);return addDaysStr(date,days);};
export function referenceRates({items,inputs,observations,calendar,holidays=[],endDate}){
 const startDate=dateShift(endDate,-28),signed=calendar?.owner_id&&calendar.calendar_source&&calendar.working_weekdays?.length;
 const weekdayCount=signed?new Set(calendar.working_weekdays).size:null;let working=0;
 if(signed)for(let d=dateShift(startDate,1);d<=endDate;d=dateShift(d,1))if(calendar.working_weekdays.includes(new Date(d+'T00:00:00Z').getUTCDay()||7)&&!holidays.includes(d))working++;
 const byInput=new Map(inputs.map(i=>[i.schedule_item_id,i]));
 const leaves=items.filter(i=>byInput.get(i.id)?.is_leaf!==false);
 function scope(rows,type,id){const missing=[];if(!signed||!working)missing.push('signed working calendar');
  if(!rows.length||rows.some(r=>{const i=byInput.get(r.id);return !i||i.weight_status!=='APPROVED'||!i.weight_signed_by||!(i.weight>0);}))missing.push('approved leaf weights');
  const values=rows.map(r=>{const points=[startDate,endDate].map(date=>observations.filter(o=>o.work_item_id===r.work_item_id&&o.report_date===date&&o.status==='APPROVED'));return points.map(p=>{const ns=p.map(o=>normalizeProgress(o.progress_pct));return p.length&&new Set(ns).size===1&&ns[0]!=null?ns[0]:null;});});
  if(values.some(v=>v.some(x=>x==null)))missing.push('approved progress observations at both endpoints');
  const weight=rows.reduce((n,r)=>n+Number(byInput.get(r.id)?.weight||0),0);
  // Delta là hiệu hai phân số (không phải một giá trị progress) nên không đi qua
  // toProgressPct: nó là chênh lệch, và 1.2 phải là 120pp chứ không bị kẹp về 100.
  const delta=missing.length?null:rows.reduce((n,r,i)=>n+byInput.get(r.id).weight*(values[i][1]-values[i][0]),0)/weight*100;
  const daily=delta==null?null:delta/working;
  return {scope:{type,id},status:daily==null?'UNAVAILABLE':'AVAILABLE',per_working_day:daily,per_week:daily==null?null:daily*weekdayCount,unit:'earned-progress pp',start_date:startDate,end_date:endDate,working_days:signed?working:null,provenance:'DERIVED',formula_version:'suspension-reference-1',missing_inputs:missing,source_activity_ids:rows.map(r=>r.id),source_observation_ids:observations.filter(o=>rows.some(r=>r.work_item_id===o.work_item_id)&&[startDate,endDate].includes(o.report_date)).map(o=>o.id)};
 }
 return {schema_version:1,window_calendar_weeks:4,project:scope(leaves,'project',null),departments:[...new Set(leaves.map(i=>byInput.get(i.id)?.department_id).filter(Boolean))].map(id=>scope(leaves.filter(i=>byInput.get(i.id)?.department_id===id),'department',id)),activities:leaves.map(i=>scope([i],'activity',i.id)),department_reason:leaves.some(i=>byInput.get(i.id)?.department_id)?null:'no activity-to-department mapping',exclusions:[]};
}
export async function readReferenceRates(client,projectId,tenantId,endDate){
 // Quan sát tiến độ của rates là daily_work_items theo work_item_id (legacy);
 // activities v2 không có work_item_id nên reference rates khai UNAVAILABLE
 // trung thực thay vì map nhầm boq_item_id sang work_item_id.
 const items=(await planningScheduleSource(client,projectId))==='v2'?[]:(await client.query('SELECT id,work_item_id FROM construction_schedule_items WHERE project_id=$1 ORDER BY id',[projectId])).rows;
 const inputs=(await client.query('SELECT * FROM activity_metric_inputs WHERE project_id=$1 AND tenant_id=$2',[projectId,tenantId])).rows;
 const calendar=(await client.query('SELECT * FROM project_metric_policies WHERE project_id=$1 AND tenant_id=$2',[projectId,tenantId])).rows[0];
 const holidays=(await client.query('SELECT holiday_date::text d FROM site_holidays WHERE tenant_id IS NULL OR tenant_id=$1',[tenantId])).rows.map(h=>h.d);
 const observations=(await client.query(`SELECT d.id,d.work_item_id,d.progress_pct,r.report_date::text report_date,r.status FROM daily_work_items d JOIN daily_reports r ON r.id=d.daily_report_id WHERE r.project_id=$1 AND r.report_date=ANY($2::date[]) AND r.status='APPROVED' ORDER BY r.report_date,d.id`,[projectId,[dateShift(endDate,-28),endDate]])).rows;
 return referenceRates({items,inputs,calendar,holidays,observations,endDate});
}
