import '../tests/tools/require-test-target.mjs';
import assert from 'node:assert/strict';import pg from 'pg';import dotenv from 'dotenv';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';import {performance} from 'node:perf_hooks';
import {readPlannerSnapshot} from '../backend/src/lib/schedule-planner/source.js';
import {planScheduleChange} from '../backend/src/lib/schedule-planner/calculate.js';
import {recoveryOptions} from '../backend/src/lib/schedule-planner/recovery.js';
const cfg=process.env;
const owner=new URL(cfg.DATABASE_URL||`postgresql://${cfg.DB_USER||'pmo_user'}:${cfg.DB_PASSWORD||'pmo_dev_pwd'}@${cfg.DB_HOST||'127.0.0.1'}:${cfg.DB_PORT||5433}/${cfg.DB_NAME||'pmo'}`);
assert(['localhost','127.0.0.1'].includes(owner.hostname)&&owner.pathname==='/pmo','Only configured local pmo may be read');
const client=new pg.Client({host:owner.hostname,port:Number(owner.port||5433),database:owner.pathname.slice(1),user:cfg.APP_DB_USER||'pmo_app',password:cfg.APP_DB_PASSWORD});await client.connect();let report;
try{
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const actor=(await client.query('SELECT id,tenant_id,role,is_ceo FROM users WHERE email=$1',[process.env.PMO_SMOKE_EMAIL||'admin@hbg.com'])).rows[0];assert(actor&&(actor.role==='admin'||actor.is_ceo),'Existing CEO/Admin read scope required');
 await client.query("SELECT set_config('app.current_tenant',$1,true)",[String(actor.tenant_id)]);
 const projects=(await client.query(`SELECT p.id,p.code,count(s.id)::integer AS items,COALESCE(m.dataset_scope,'UNKNOWN') AS dataset_scope,CASE m.dataset_scope WHEN 'FULL_CLIENT' THEN 'COMPLETE' WHEN 'PARTIAL_CLIENT' THEN 'PARTIAL' WHEN 'DEMO_SNAPSHOT' THEN 'PARTIAL' ELSE 'UNKNOWN' END AS completeness FROM projects p LEFT JOIN construction_schedule_items s ON s.project_id=p.id LEFT JOIN project_metric_policies m ON m.project_id=p.id AND m.tenant_id=p.tenant_id WHERE p.tenant_id=$1 GROUP BY p.id,p.code,m.dataset_scope ORDER BY items DESC,p.id`,[actor.tenant_id])).rows;assert(projects[0]?.items);
 const snapshot=await readPlannerSnapshot(client,{projectId:projects[0].id,tenantId:actor.tenant_id});
 // Synthetic request only, never stored or applied to this real project.
 const activity=snapshot.items.find(i=>i.status!=='DONE'&&Number.isInteger(i.duration_days)&&!i.actual_end_date);assert(activity,'No uncompleted recorded-duration activity available for read-only synthetic delay');
 const request={delay_event:{activity_id:activity.id,duration_working_days:3,reason:'SYNTHETIC READ-ONLY CHECK ONLY; not a client delay event'}};
 const start=performance.now(),result=planScheduleChange(snapshot,request),ms=performance.now()-start;
 assert.equal(result.department_deadline_shifts.status,'UNAVAILABLE');assert.equal(result.department_deadline_shifts.reason,'no activity-to-department mapping');
 const recovery=recoveryOptions(snapshot,request);
 assert.equal(recovery.available_options.length,0);for(const type of ['ADD_WORKERS','OVERTIME']){const option=recovery.options.find(o=>o.type===type);assert.equal(option.status,'UNAVAILABLE');assert(option.manual_norm_url.includes('tab=norms'));}
 const after=await readPlannerSnapshot(client,{projectId:snapshot.project_id,tenantId:actor.tenant_id});assert.equal(after.source_fingerprint,snapshot.source_fingerprint);
 report={captured_at:new Date().toISOString(),status:'PASS',target:'REAL_LOCAL_READ_ONLY',source_unchanged:true,project_id:snapshot.project_id,project_code:snapshot.project_code,project_item_counts:projects,request_kind:'SYNTHETIC_READ_ONLY',source_quality:snapshot.source_quality,planner_ms:ms,planner_status:result.status,reason:result.reason,missing_inputs:result.missing_inputs,department_deadline_shifts:result.department_deadline_shifts,calendar:result.calendar,assumptions:result.assumptions,source_fingerprint:snapshot.source_fingerprint,recovery:{available_options_count:recovery.available_options.length,options:recovery.options.map(o=>({type:o.type,status:o.status,reason:o.reason,manual_norm_url:o.manual_norm_url,missing_inputs:o.missing_inputs}))}};
 await client.query('ROLLBACK');
}finally{await client.end();}
mkdirSync('artifacts/phase3',{recursive:true});writeFileSync('artifacts/phase3/real-readonly.json',JSON.stringify(report,null,2));console.log(JSON.stringify({...report,missing_inputs_count:report.missing_inputs.length,missing_inputs:undefined,recovery:{available_options_count:report.recovery.available_options_count,options:report.recovery.options.map(o=>({type:o.type,status:o.status,manual_norm_url:o.manual_norm_url,missing_inputs_count:o.missing_inputs.length}))},department_deadline_shifts:{status:report.department_deadline_shifts.status,reason:report.department_deadline_shifts.reason}},null,2));
