import { reconcilePlan, reconcileActuals, reconciliationReport } from './manpower-units.js';
// Manpower plan helpers — SRS FR-1.3 (kế hoạch vs. thực tế theo tuần).
// week_start luôn chuẩn hóa về thứ Hai (giống date_trunc('week')) để plan
// khớp đúng bucket actual từ daily_manpower.
import { getDb } from '../db/index.js';
import { addDaysStr } from './dates.js';
export function toMonday(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const d = new Date(String(dateStr) + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0..Sun=6
  return addDaysStr(String(dateStr), -dow);
}

export function validatePlanRow(r) {
  if (!r || typeof r.role_name_vi !== 'string' || !r.role_name_vi.trim()) {
    return 'role_name_vi required';
  }
  const kind = r.kind == null || r.kind === '' ? 'labor' : String(r.kind);
  if (kind !== 'labor' && kind !== 'equipment') return "kind must be 'labor'|'equipment'";
  if (!toMonday(r.week_start)) return 'week_start must be YYYY-MM-DD';
  const h = Number(r.planned_headcount);
  if (!Number.isInteger(h) || h < 0 || h > 100000) return 'planned_headcount must be integer 0..100000';
  if (r.unit !== undefined) {
    const units = kind === 'labor' ? ['average_daily_workforce','worker_days'] : ['average_daily_equipment','equipment_days'];
    if (!units.includes(r.unit)) return 'unit does not match kind';
    if (!(Number(r.working_days)>0 && Number(r.working_days)<=7)) return 'working_days must be supplied (0..7)';
  }
  return null;
}

export function loadingPct(planned, actual) {
  return planned == null || actual == null || planned <= 0 ? null : Math.round(actual/planned*1000)/10;
}

export async function getManpowerLoading(projectId, weeks=8) {
  const db=getDb();
  const plans=await db.prepare('SELECT * FROM manpower_plans WHERE project_id=? ORDER BY week_start,id').allAsync(projectId);
  const actuals=await db.prepare(`SELECT dm.*,dr.project_id,dr.report_date::text AS report_date,
    date_trunc('week',dr.report_date)::date::text AS week_start
    FROM daily_manpower dm JOIN daily_reports dr ON dr.id=dm.daily_report_id WHERE dr.project_id=? AND dr.status IS DISTINCT FROM 'CLOSED' ORDER BY dr.report_date,dm.id`).allAsync(projectId);
  const normalized = reconcileActuals(actuals);
  const norm = v=>v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,'0')}-${String(v.getDate()).padStart(2,'0')}` : String(v).slice(0,10);
  const report = reconciliationReport(plans,actuals);
  const build=kind=>{
    const keys=[...new Set([...plans.filter(r=>r.kind===kind).map(r=>norm(r.week_start)),...normalized.filter(r=>r.kind===kind).map(r=>r.week_start)])].sort().slice(-Math.min(Math.max(parseInt(weeks)||8,1),26));
    const rows=keys.map(week=>{
      const pp=plans.filter(r=>r.kind===kind && norm(r.week_start)===week).map(r=>({...r,conversion:reconcilePlan(r)}));
      const aa=normalized.filter(r=>r.kind===kind && r.week_start===week);
      const allPlansKnown=pp.length>0 && pp.every(r=>r.conversion.status==='unambiguous');
      const allActualsKnown=aa.length>0 && aa.every(r=>r.reconciliation.status==='unambiguous');
      const observedDays=new Set(aa.map(r=>r.report_date)).size;
      const planDays=allPlansKnown?pp.reduce((n,r)=>n+r.conversion.days,0):null;
      const actualDays=allActualsKnown?aa.reduce((n,r)=>n+r.reconciliation.days,0):null;
      const calendars=[...new Set(pp.map(r=>r.conversion.working_days).filter(Boolean))];
      const workingDays=calendars.length===1?calendars[0]:null;
      const plannedAverage=allPlansKnown && workingDays?planDays/workingDays:null;
      const average=actualDays!=null && observedDays?actualDays/observedDays:null;
      const roles = Object.fromEntries([...new Set([...pp.map(r=>r.role_name_vi),...aa.map(r=>r.role_name_vi || r.role_code)])].map(role=>{
        const plan=pp.find(r=>r.role_name_vi===role)?.conversion;
        const entries=aa.filter(r=>(r.role_name_vi || r.role_code)===role);
        const roleDays=entries.length && entries.every(r=>r.reconciliation.status==='unambiguous') ? entries.reduce((n,r)=>n+r.reconciliation.days,0) : null;
        const daysObserved=new Set(entries.map(r=>r.report_date)).size;
        return [role,{planned:plan?.status==='unambiguous'?plan.average:null,
          actual:roleDays!=null && daysObserved?roleDays/daysObserved:null,
          worker_days:kind==='labor'?roleDays:undefined,equipment_days:kind==='equipment'?roleDays:undefined,observed_days:daysObserved}];
      }));
      return {week_start:week,planned:plannedAverage,actual:average,pct:loadingPct(plannedAverage,average),
        planned_worker_days:kind==='labor'?planDays:undefined,worker_days:kind==='labor'?actualDays:undefined,
        planned_equipment_days:kind==='equipment'?planDays:undefined,equipment_days:kind==='equipment'?actualDays:undefined,
        planned_average_daily_workforce:kind==='labor'?plannedAverage:undefined,average_daily_workforce:kind==='labor'?average:undefined,
        planned_average_daily_equipment:kind==='equipment'?plannedAverage:undefined,average_daily_equipment:kind==='equipment'?average:undefined,
        observed_days:observedDays,planned_working_days:workingDays,coverage:'observed_report_days_only',roles};
    });
    const sum=field=>rows.length && rows.every(r=>r[field]!=null)?rows.reduce((n,r)=>n+r[field],0):null;
    const actualDays=sum(kind==='labor'?'worker_days':'equipment_days');
    const planDays=sum(kind==='labor'?'planned_worker_days':'planned_equipment_days');
    const observedDays=rows.reduce((n,r)=>n+r.observed_days,0);
    const workingDays=sum('planned_working_days');
    const average=actualDays!=null && observedDays?actualDays/observedDays:null;
    const plannedAverage=planDays!=null && workingDays?planDays/workingDays:null;
    return {weeks:rows,total:{planned:plannedAverage,actual:average,pct:loadingPct(plannedAverage,average),
      ...(kind==='labor'?{worker_days:actualDays,average_daily_workforce:average,planned_worker_days:planDays,planned_average_daily_workforce:plannedAverage}:
      {equipment_days:actualDays,average_daily_equipment:average,planned_equipment_days:planDays,planned_average_daily_equipment:plannedAverage}),
      observed_days:observedDays,planned_working_days:workingDays,coverage:'observed_report_days_only'}};
  };
  const labor=build('labor'),equipment=build('equipment');
  return {project_id:Number(projectId),weeks:labor.weeks,total:labor.total,equipment_weeks:equipment.weeks,equipment_total:equipment.total,reconciliation:report.counts};
}
