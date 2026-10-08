import {fixture} from './phase3-schedule.mjs';
// SYNTHETIC evidence and approvals only. No values are copied into tenant data.
export function resourcedFixture(){const f=fixture();
 f.norms=[{id:1,project_id:f.project_id,trade:'SYNTHETIC-CONCRETE',unit:'m3',output_per_worker_day:5,status:'APPROVED',source_id:'SYNTHETIC-NORM-DECISION',source_tag:'USER_ENTERED',confidence:'High',owner_id:1,version:1}];
 f.recovery_resources=[{activity_id:2,status:'APPROVED',source_id:'SYNTHETIC-RESOURCE-DECISION',source_tag:'USER_ENTERED',trade:'SYNTHETIC-CONCRETE',unit:'m3',remaining_quantity:40,current_daily_workers:2,max_daily_workers:4,available_working_days:2,mobilization_working_days:0,
 overtime:{status:'APPROVED',source_id:'SYNTHETIC-OVERTIME-DECISION',source_tag:'USER_ENTERED',productivity_multiplier:2,extra_hours_per_day:4},
 costs:{status:'APPROVED',source_id:'SYNTHETIC-COST-DECISION',source_tag:'USER_ENTERED',currency:'SYNTHETIC-CURRENCY',worker_day_rate:100,mobilization_per_added_worker:50,overtime_premium_per_worker_day:20}}];return f;}
