import '../tests/tools/require-test-target.mjs';
// Explicit operator action: back up, restore-prove, migrate scratch clone, migrate local.
import pg from 'pg';
import dotenv from 'dotenv';
import {readFileSync,writeFileSync,mkdirSync,statSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
process.umask(0o077);
const cfg=process.env;
const configured=new URL(cfg.DATABASE_URL||`postgresql://${cfg.DB_USER||'pmo_user'}:${cfg.DB_PASSWORD||'pmo_dev_pwd'}@${cfg.DB_HOST||'127.0.0.1'}:${cfg.DB_PORT||5433}/${cfg.DB_NAME||'pmo'}`);
if(!['127.0.0.1','localhost'].includes(configured.hostname)||configured.pathname!=='/pmo')throw Error('Refusing a target other than configured local pmo');
const port=String(configured.port||5433),user=process.env.PGUSER_ADMIN||process.env.USER,host=process.env.PGHOST_ADMIN||'/tmp';
const stamp=new Date().toISOString().replace(/[^0-9]/g,'');const scratch=`pmo_deploy_restore_${stamp}`;
const folder='artifacts/phase1-diagnostics';mkdirSync(folder,{recursive:true});mkdirSync('data/backups',{recursive:true});
const dump=resolve(`data/backups/pmo-before-phase01-${stamp}.dump`);
const admin=new pg.Client({host,port:Number(port),user,database:'postgres'});await admin.connect();
const report={started_at:new Date().toISOString(),target:{host:configured.hostname,port,database:'pmo'},backup:{file:dump},scratch,status:'IN_PROGRESS'};
const connect=async(database)=>{const client=new pg.Client({host,port:Number(port),user,database});await client.connect();return client;};
async function counts(client){const tables=(await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;const result={};for(const {tablename} of tables){result[tablename]=Number((await client.query(`SELECT COUNT(*) AS n FROM public."${tablename.replaceAll('"','""')}"`)).rows[0].n);}return result;}
function migrate(database,label){const url=new URL(configured);url.pathname=`/${database}`;const output=execFileSync(process.execPath,['backend/scripts/migrate-only.mjs'],{env:{...process.env,...cfg,DATABASE_URL:url.toString()},encoding:'utf8',timeout:120000});writeFileSync(`${folder}/migrate-${label}.log`,output);return output.trim();}
let local;
try{
 local=await connect('pmo');report.before_counts=await counts(local);
 report.before_ledger=(await local.query('SELECT filename,checksum FROM schema_migrations ORDER BY filename')).rows;
 execFileSync('pg_dump',['-h',host,'-p',port,'-U',user,'-d','pmo','-Fc','-f',dump],{timeout:120000,stdio:['ignore','pipe','pipe']});
 report.backup.bytes=statSync(dump).size;report.backup.sha256=createHash('sha256').update(readFileSync(dump)).digest('hex');
 const toc=execFileSync('pg_restore',['--list',dump],{encoding:'utf8'});report.backup.toc_entries=toc.split('\n').filter(l=>l&&!l.startsWith(';')).length;
 await admin.query(`CREATE DATABASE ${scratch}`);
 execFileSync('pg_restore',['-h',host,'-p',port,'-U',user,'-d',scratch,'--exit-on-error',dump],{timeout:120000,stdio:['ignore','pipe','pipe']});
 const clone=await connect(scratch);try{const restored=await counts(clone);if(JSON.stringify(restored)!==JSON.stringify(report.before_counts))throw Error('Restored row counts differ from quiesced source');report.backup.restore_verified=true;}finally{await clone.end();}
 report.scratch_migration=migrate(scratch,'scratch');
 const test=await connect(scratch);try{const after=await counts(test);for(const [table,n] of Object.entries(report.before_counts))if(table!=='schema_migrations'&&after[table]!==n)throw Error(`Scratch migration changed ${table} row count`);report.scratch_validation={existing_rows_preserved:true,nullable_heads:Number((await test.query('SELECT COUNT(*) AS n FROM daily_manpower WHERE headcount IS NULL')).rows[0].n)};}finally{await test.end();}
 report.local_migration=migrate('pmo','local');report.after_counts=await counts(local);report.after_ledger=(await local.query('SELECT filename,checksum FROM schema_migrations ORDER BY filename')).rows;
 for(const [table,n] of Object.entries(report.before_counts))if(table!=='schema_migrations'&&report.after_counts[table]!==n)throw Error(`Local migration changed ${table} row count`);
 report.grants=(await local.query("SELECT t,has_table_privilege('pmo_backup',t,'SELECT') AS backup_select FROM unnest(ARRAY['project_metric_policies','activity_metric_inputs','manual_productivity_norms','manpower_plans']) t")).rows;
 if(report.grants.some(g=>!g.backup_select))throw Error('Missing backup SELECT grant');
 report.null_heads_after=Number((await local.query('SELECT COUNT(*) AS n FROM daily_manpower WHERE headcount IS NULL')).rows[0].n);
 report.status='PASS';
}catch(e){report.status='FAIL';report.error=e.message;process.exitCode=1;console.error(e.message);}
finally{
 if(local)await local.end();await admin.query(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`);await admin.end();report.finished_at=new Date().toISOString();report.scratch_dropped=true;
 writeFileSync(`${folder}/deployment.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({status:report.status,backup:report.backup,scratch_validation:report.scratch_validation,null_heads_after:report.null_heads_after,local_migration:report.local_migration},null,2));
}
