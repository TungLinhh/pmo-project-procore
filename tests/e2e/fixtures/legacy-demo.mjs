// Synthetic prerequisites for legacy suites. Never use against an operational database.
import pg from 'pg';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import bcrypt from 'bcryptjs';
export async function seedLegacyDemo(s) {
 if(!/^pmo_guided_/.test(s.name))throw Error('Legacy fixtures require a guided scratch database');
 await s.db.query("INSERT INTO tenants(id,code,name,plan) VALUES(2,'PILOT','SYNTHETIC legacy isolation tenant','small')");
 await s.db.query("SELECT setval(pg_get_serial_sequence('tenants','id'),(SELECT max(id) FROM tenants))");
 await s.db.query("INSERT INTO users(tenant_id,email,name,role,password_hash,must_change_password) VALUES(2,'admin@pilot.test','SYNTHETIC pilot admin','admin',$1,false)",[await bcrypt.hash('admin123',10)]);
 const projects=await s.db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(2,'PILOT-001','SYNTHETIC tenant isolation project'),(1,'TST-EMPTY-HBG','SYNTHETIC empty authorized project') RETURNING id,code");
 const pilotProject=projects.rows.find(row=>row.code==='PILOT-001');
 if(!pilotProject||!projects.rows.some(row=>row.code==='TST-EMPTY-HBG'))throw Error('Synthetic PILOT and empty-project fixtures were not created');
 await s.db.query("INSERT INTO ar_lines(project_id,source_sheet,kind,ordinal,label,amount) VALUES(1,'SYNTHETIC numeric driver fixture','invoice',1,'SYNTHETIC numeric amount',123.45)");
 await s.db.query("INSERT INTO material_submittals(project_id,submittal_code,status,sla_days,supervisor_approval_days,supervisor_deadline) VALUES(1,'SYNTHETIC-MSB-CORPUS','DRAFT',7,3,CURRENT_DATE+7)");
 await s.db.query("INSERT INTO departments(tenant_id,code,name_vi) VALUES(2,'KT','SYNTHETIC isolation department')");
 const z=(await s.db.query("INSERT INTO zones(project_id,code,name_vi) VALUES($1,'SYNTHETIC-PILOT','SYNTHETIC pilot zone') RETURNING id",[pilotProject.id])).rows[0].id;
 await s.db.query("INSERT INTO construction_schedule_items(project_id,zone_id,source_sheet,ordinal,level_arabic,name_vi,progress_pct,status,plan_start_date,plan_end_date,plan_duration_days) SELECT $1,$2,'SYNTHETIC',g,g,'SYNTHETIC pilot activity '||g,0,'PENDING',CURRENT_DATE+g*7,CURRENT_DATE+g*7+5,5 FROM generate_series(1,3) g",[pilotProject.id,z]);
 await s.db.query("INSERT INTO project_members(project_id,user_id) SELECT $1,id FROM users WHERE tenant_id=2 AND email='admin@pilot.test'",[pilotProject.id]);
 // Exercise the actual rebase operation on deliberately old synthetic activity data.
 const p=(await s.db.query("INSERT INTO projects(tenant_id,code,name_vi,start_date,end_date) VALUES(1,'TST-REBASE','SYNTHETIC stale date fixture','2020-01-01','2020-01-10') RETURNING id")).rows[0].id;
 await s.db.query("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_start_date,plan_end_date) VALUES($1,(SELECT min(id) FROM zones),'SYNTHETIC stale activity','2020-01-01','2020-01-10')",[p]);
 s.run(['scripts/rebase-demo-dates.mjs']);
 await s.db.query('DELETE FROM construction_schedule_items WHERE project_id=$1',[p]);await s.db.query('DELETE FROM projects WHERE id=$1',[p]);
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const url=process.env.DATABASE_URL;
 if(process.env.PMO_SYNTHETIC_FIXTURES!=='1'||!url)throw Error('Set PMO_SYNTHETIC_FIXTURES=1 and DATABASE_URL for a disposable guided database');
 const parsed=new URL(url),name=decodeURIComponent(parsed.pathname.slice(1));
 if(!/^pmo_guided_[a-z0-9_]+$/.test(name)||!['localhost','127.0.0.1'].includes(parsed.hostname))throw Error('Legacy fixtures require a loopback pmo_guided_* database');
 const db=new pg.Pool({connectionString:url});
 try{
  if((await db.query("SELECT 1 FROM tenants WHERE code='PILOT'")).rowCount)throw Error('PILOT fixture already exists; use a fresh guided scratch database');
  const s={name,db,run(args){const r=spawnSync(process.execPath,args,{cwd:resolve('.'),env:process.env,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr||r.stdout);return r.stdout;}};
  await seedLegacyDemo(s);
  console.log(`Synthetic legacy suite fixtures created in ${name}`);
 }finally{await db.end();}
}
