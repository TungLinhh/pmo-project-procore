// Entirely synthetic scratch data: never invoke against the local client DB.
// `suffix` lets several suites seed side by side on one scratch database:
// projects.code / departments.code are unique per tenant, so a fixed code
// collided when two suites ran back to back on the same harness.
export async function seedResumeProject(db, suffix=''){
 const code=`SYNTHETIC-RESUME${suffix}`;
 const user=(await db.query("SELECT id FROM users WHERE tenant_id=1 AND email='admin@hbg.com'")).rows[0].id;
 const project=(await db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,$1,'Synthetic resume') RETURNING id",[code])).rows[0].id;
 const zone=(await db.query("INSERT INTO zones(project_id,code) VALUES($1,$2) RETURNING id",[project,code])).rows[0].id;
 const activity=(await db.query("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_start_date,plan_end_date,plan_duration_days,progress_pct) VALUES($1,$2,'Synthetic','2020-01-05','2020-02-10',30,.4) RETURNING id",[project,zone])).rows[0].id;
 const work=(await db.query("INSERT INTO work_items(project_id,code,name_vi,planned_qty,unit,source_schedule_item_id) VALUES($1,'SYNTHETIC-A','Synthetic',100,'m3',$2) RETURNING id",[project,activity])).rows[0].id;await db.query('UPDATE construction_schedule_items SET work_item_id=$1 WHERE id=$2',[work,activity]);
 await db.query("INSERT INTO project_metric_policies(project_id,tenant_id,working_weekdays,calendar_source,owner_id) VALUES($1,1,ARRAY[1,2,3,4,5],'SYNTHETIC',$2)",[project,user]);
 const department=(await db.query("INSERT INTO departments(tenant_id,code,name_vi) VALUES(1,$1,'Synthetic resume department') RETURNING id",[code])).rows[0].id;
 await db.query("INSERT INTO activity_metric_inputs(tenant_id,project_id,schedule_item_id,department_id,is_leaf,weight,weight_status,weight_signed_by,quantity,unit,trade) VALUES(1,$1,$2,$3,true,1,'APPROVED',$4,100,'m3','SYNTHETIC')",[project,activity,department,user]);
 for(const [date,progress]of[['2020-01-05',.2],['2020-02-02',.4]]){const report=(await db.query("INSERT INTO daily_reports(project_id,report_date,status) VALUES($1,$2,'APPROVED') RETURNING id",[project,date])).rows[0].id;await db.query('INSERT INTO daily_work_items(daily_report_id,work_item_id,name_vi,progress_pct) VALUES($1,$2,$3,$4)',[report,work,'Synthetic',progress]);}
 const norm=(await db.query("INSERT INTO manual_productivity_norms(tenant_id,project_id,trade,unit,output_per_worker_day,source_tag,confidence,owner_id,version,created_by) VALUES(1,$1,'SYNTHETIC','m3',2,'USER_ENTERED','High',$2,1,$2) RETURNING id",[project,user])).rows[0].id;
 await db.query("INSERT INTO planner_resource_inputs(tenant_id,project_id,activity_id,norm_id,current_daily_workers,max_daily_workers,remobilization_days,ramp_up_days,ramp_up_factor,source_tag,source_note,status,created_by,approved_by,approved_at) VALUES(1,$1,$2,$3,1,4,0,0,1,'USER_ENTERED','SYNTHETIC approved capacity','APPROVED',$4,$4,now())",[project,activity,norm,user]);
 return{project,activity,user};
}
