import '../tests/tools/require-test-target.mjs';
// Explicitly authorized local deployment. No seeds, password resets, or business fixtures.
import assert from 'node:assert/strict';
import pg from 'pg';import dotenv from 'dotenv';
import {readFileSync,writeFileSync,mkdirSync,statSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';import {createHash} from 'node:crypto';import {resolve} from 'node:path';
process.umask(0o077);
const folder='artifacts/phase4';mkdirSync(folder,{recursive:true});mkdirSync('data/backups',{recursive:true});
const cfg=process.env;
const url=new URL(cfg.DATABASE_URL||`postgresql://${cfg.DB_USER||'pmo_user'}:${cfg.DB_PASSWORD||'pmo_dev_pwd'}@${cfg.DB_HOST||'127.0.0.1'}:${cfg.DB_PORT||5433}/${cfg.DB_NAME||'pmo'}`);
assert(['localhost','127.0.0.1'].includes(url.hostname)&&url.pathname==='/pmo','Only configured local pmo is authorized');
const host=process.env.PGHOST_ADMIN||'/tmp',port=String(url.port||5433),user=process.env.PGUSER_ADMIN||process.env.USER;
const stamp=new Date().toISOString().replace(/[^0-9]/g,''),scratch=`pmo_phase4_restore_${stamp}`,dump=resolve(`data/backups/pmo-before-phase4-${stamp}.dump`);
const report={started_at:new Date().toISOString(),code_version:JSON.parse(readFileSync(`${folder}/final-code-version.json`)).source_sha256,status:'IN_PROGRESS',target:'LOCAL_PMO',scratch,backup:{file:dump},business_fixtures:0};
const admin=new pg.Client({host,port:Number(port),user,database:'postgres'});await admin.connect();let local,server,stopped=false,migrated=false;
const connect=async database=>{const c=new pg.Client({host,port:Number(port),user,database});await c.connect();return c;};
const command=(binary,args)=>execFileSync(binary,args,{encoding:'utf8',timeout:120000,stdio:['ignore','pipe','pipe']});
const system=(...args)=>command('systemctl',['--user',...args]);
async function digest(client){const rows=(await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;const result={};for(const {tablename} of rows){const name='public."'+tablename.replaceAll('"','""')+'"';const json=tablename==='projects'?"(to_jsonb(t)-'lifecycle_state')":'to_jsonb(t)';result[tablename]=(await client.query(`SELECT count(*)::integer AS count,encode(sha256(convert_to(COALESCE(string_agg(${json}::text,E'\\n' ORDER BY ${json}::text),''),'UTF8')),'hex') AS sha256 FROM ${name} t`)).rows[0];}return result;}
function migrate(database,label){const target=new URL(url);target.pathname=`/${database}`;const output=execFileSync(process.execPath,['backend/scripts/migrate-only.mjs'],{env:{...process.env,...cfg,DATABASE_URL:target.toString()},encoding:'utf8',timeout:120000});writeFileSync(`${folder}/migration-${label}.log`,output);return output.trim();}
async function validate(client){assert.equal(Number((await client.query("SELECT count(*) n FROM projects WHERE lifecycle_state<>'ACTIVE'")).rows[0].n),0,'Initial lifecycle must be ACTIVE');const snapshots=(await client.query("SELECT project_id,completeness,certification_owner_id,content_hash=encode(sha256(convert_to(payload::text,'UTF8')),'hex') AS valid,(SELECT count(*) FROM jsonb_object_keys(payload->'pillars')) AS pillars FROM project_history_snapshots")).rows;assert.equal(new Set(snapshots.map(s=>s.project_id)).size,Number((await client.query('SELECT count(*) AS n FROM projects')).rows[0].n));assert(snapshots.every(s=>s.valid&&Number(s.pillars)===4&&s.certification_owner_id===null));const grants=(await client.query("SELECT t,has_table_privilege('pmo_backup',t,'SELECT') AS backup_select,relrowsecurity,relforcerowsecurity FROM unnest(ARRAY['project_suspensions','suspension_members','planner_resource_inputs']) t JOIN pg_class ON oid=t::regclass")).rows;assert(grants.every(g=>g.backup_select&&g.relrowsecurity&&g.relforcerowsecurity));return {snapshots,grants,null_headcount:Number((await client.query('SELECT count(*) AS n FROM daily_manpower WHERE headcount IS NULL')).rows[0].n)};}
async function ready(base){for(let i=0;i<300;i++){if(server?.exitCode!=null)throw Error('Rehearsal API exited; see rehearsal-server.log');try{if((await fetch(base+'/api/ready')).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('API readiness timed out');}
try{
 system('stop','pmo-watchdog.timer','pmo-watchdog.service');system('stop','pmo-api.service');stopped=true;
 local=await connect('pmo');report.before=await digest(local);report.before_ledger=(await local.query('SELECT * FROM schema_migrations ORDER BY filename')).rows;
 assert(!report.before_ledger.some(x=>x.filename==='9999bc_suspensions.sql'),'Phase 4 already deployed: review existing receipt instead of redeploying');
 report.backup.missing_sequence_grants=(await local.query("WITH sequences AS MATERIALIZED (SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S') SELECT relname FROM sequences WHERE NOT has_sequence_privilege('pmo_backup',oid,'SELECT') ORDER BY relname")).rows;
 if(report.backup.missing_sequence_grants.length){await local.query('GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup');report.backup.sequence_privilege_repair=true;}
 command('pg_dump',['-h',host,'-p',port,'-U',user,'--role=pmo_backup','-d','pmo','-Fc','-f',dump]);
 report.backup.bytes=statSync(dump).size;report.backup.sha256=createHash('sha256').update(readFileSync(dump)).digest('hex');
 await admin.query(`CREATE DATABASE ${scratch}`);command('pg_restore',['-h',host,'-p',port,'-U',user,'-d',scratch,'--exit-on-error',dump]);
 const clone=await connect(scratch);try{assert.deepEqual(await digest(clone),report.before,'Restored row content differs from backup source');report.backup.restore_tested=true;report.rehearsal_migration=migrate(scratch,'restored-copy');const after=await digest(clone);for(const [table,value] of Object.entries(report.before))if(table!=='schema_migrations')assert.deepEqual(after[table],value,`Rehearsal changed ${table}`);report.rehearsal=await validate(clone);}finally{await clone.end();}
 const cloneURL=new URL(url);cloneURL.pathname=`/${scratch}`;let logs='';server=spawn(process.execPath,['backend/src/index.js'],{env:{...process.env,...cfg,DATABASE_URL:cloneURL.toString(),PORT:'3378',NODE_ENV:'test',AI_MOCK:'1'},stdio:['ignore','pipe','pipe']});server.stdout.on('data',d=>logs+=d);server.stderr.on('data',d=>logs+=d);
 try{await ready('http://127.0.0.1:3378');const login=await(await fetch('http://127.0.0.1:3378/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:process.env.PMO_SMOKE_EMAIL||'admin@hbg.com',password:process.env.PMO_SMOKE_PASSWORD||'admin123'})})).json();assert(login.token);const headers={Authorization:`Bearer ${login.token}`};const projects=await(await fetch('http://127.0.0.1:3378/api/projects',{headers})).json();assert(projects.length);const pid=projects[0].id;for(const path of [`/projects/${pid}/metrics`,`/projects/${pid}/manual-norms`,`/projects/${pid}/history`,`/projects/${pid}/snapshots`]){const r=await fetch('http://127.0.0.1:3378/api'+path,{headers});assert.equal(r.status,200,path);await r.json();}report.rehearsal_api='PASS';}finally{server.kill('SIGTERM');await once(server,'exit');server=null;writeFileSync(`${folder}/rehearsal-server.log`,logs);}
 report.local_migration=migrate('pmo','local');migrated=true;report.after=await digest(local);for(const [table,value] of Object.entries(report.before))if(table!=='schema_migrations')assert.deepEqual(report.after[table],value,`Local migration changed ${table}`);report.local_validation=await validate(local);report.after_ledger=(await local.query('SELECT * FROM schema_migrations ORDER BY filename')).rows;
 system('start','pmo-api.service');await ready('http://127.0.0.1:3000');report.api_ready=true;report.status='PASS';
}catch(e){report.status='FAIL';report.error=e.message;process.exitCode=1;console.error(e.message);}
finally{
 if(server&&server.exitCode===null){server.kill('SIGTERM');await once(server,'exit');}if(local)await local.end();await admin.query(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`);await admin.end();report.scratch_dropped=true;
 // Do not claim recovery if code/schema readiness failed. Preserve backup and error.
 if(stopped)try{system('start','pmo-api.service');system('start','pmo-watchdog.timer');}catch(e){report.service_error=e.message;report.status='FAIL';process.exitCode=1;}
 report.finished_at=new Date().toISOString();writeFileSync(`${folder}/deployment.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({status:report.status,backup:report.backup,rehearsal_api:report.rehearsal_api,api_ready:report.api_ready,error:report.error},null,2));
}
