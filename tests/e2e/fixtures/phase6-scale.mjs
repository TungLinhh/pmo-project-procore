// SYNTHETIC scratch-only facts. Never use this fixture on the local client DB.
export async function seedScale(db,{projects=3,activities=5001}={}){
 const user=(await db.query("SELECT id FROM users WHERE email='admin@hbg.com' AND tenant_id=1")).rows[0].id;
 const department=(await db.query("INSERT INTO departments(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-SCALE','Synthetic scale department') RETURNING id")).rows[0].id;const result=[];
 for(let i=0;i<projects;i++){
 const project=(await db.query("INSERT INTO projects(tenant_id,code,name_vi,start_date,end_date) VALUES(1,$1,$2,'2026-01-01','2046-01-01') RETURNING id",[`SYNTHETIC-SCALE-${i}`,`Synthetic scale ${i}`])).rows[0].id;
 const zone=(await db.query("INSERT INTO zones(project_id,code) VALUES($1,'SYNTHETIC-SCALE') RETURNING id",[project])).rows[0].id;
 await db.query("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_start_date,plan_end_date,plan_duration_days,progress_pct) SELECT $1,$2,'Synthetic activity '||g,'2026-01-01','2026-01-02',1,.5 FROM generate_series(1,$3) g",[project,zone,activities]);
 await db.query("INSERT INTO work_items(project_id,code,name_vi,planned_qty,unit,item_type,source_schedule_item_id) SELECT $1,'SYNTHETIC-'||id,name_vi,100,'m3','TASK',id FROM construction_schedule_items WHERE project_id=$1",[project]);await db.query('UPDATE construction_schedule_items s SET work_item_id=w.id FROM work_items w WHERE w.source_schedule_item_id=s.id AND s.project_id=$1 AND w.project_id=$1',[project]);
 await db.query("INSERT INTO activity_metric_inputs(tenant_id,project_id,schedule_item_id,department_id,is_leaf,weight,weight_status,weight_signed_by,quantity,unit,trade) SELECT 1,$1,id,$2,true,1,'APPROVED',$3,100,'m3','SYNTHETIC' FROM construction_schedule_items WHERE project_id=$1",[project,department,user]);
 await db.query("INSERT INTO project_metric_policies(project_id,tenant_id,working_weekdays,calendar_source,owner_id) VALUES($1,1,ARRAY[1,2,3,4,5],'SYNTHETIC signed calendar',$2)",[project,user]);
 await db.query("INSERT INTO schedule_links(project_id,predecessor_id,successor_id,link_type,lag_days) SELECT $1,id,next_id,'FS',0 FROM (SELECT id,lead(id) OVER(ORDER BY id) next_id FROM construction_schedule_items WHERE project_id=$1) s WHERE next_id IS NOT NULL",[project]);
 for(const days of[7,0]){const report=(await db.query("INSERT INTO daily_reports(project_id,report_date,status,notes) VALUES($1,CURRENT_DATE-$2::integer,'APPROVED','SYNTHETIC scale report') RETURNING id",[project,days])).rows[0].id;await db.query('INSERT INTO daily_work_items(daily_report_id,work_item_id,name_vi,progress_pct) SELECT $1,id,name_vi,$2 FROM work_items WHERE project_id=$3',[report,days?.25:.5,project]);}
 result.push({project,activities,first:(await db.query('SELECT min(id) id FROM construction_schedule_items WHERE project_id=$1',[project])).rows[0].id});
 }return result;
}
