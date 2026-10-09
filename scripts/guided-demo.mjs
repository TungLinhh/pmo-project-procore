#!/usr/bin/env node
// Dedicated, disposable guided demo only. Never defaults to the operational database.
import {existsSync,mkdirSync,readFileSync,writeFileSync,chmodSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {spawnSync,spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');process.chdir(root);
const name=process.env.PMO_DEMO_NAME||'pmo_guided_demo',port=Number(process.env.PMO_DEMO_PORT||3455),mode=process.argv[2];
if(!/^pmo_guided_[a-z0-9_]+$/.test(name))throw Error('Demo requires dedicated database name pmo_guided_*');
if(!Number.isInteger(port)||port<1024||port>65535||port===3000)throw Error('Demo requires a separate HTTP port (default 3455; 3000 forbidden)');
if(!['setup','start','reset'].includes(mode))throw Error('Use setup, start or reset');
const privateDir=join(root,'.demo');mkdirSync(privateDir,{recursive:true,mode:0o700});chmodSync(privateDir,0o700);
const runtimePath=join(privateDir,'runtime.json');
const run=(cmd,args,env)=>{const r=spawnSync(cmd,args,{cwd:root,env,stdio:'inherit'});if(r.status!==0)throw Error(`${cmd} failed (${r.status})`);};
const node=(args,env)=>run(process.execPath,args,env);
if(mode!=='start'&&!existsSync('node_modules/pg'))run('npm',['ci'],process.env);
const {default:pg}=await import('pg');
const dbHost=process.env.PMO_DEMO_DB_HOST||'127.0.0.1',dbPort=Number(process.env.PMO_DEMO_DB_PORT||5433);
let saved=existsSync(runtimePath)?JSON.parse(readFileSync(runtimePath)):null;
if(saved && (new URL(saved.DATABASE_URL).pathname!==`/${name}`||Number(saved.PORT)!==port)) {
 if(mode==='start')throw Error('Saved demo target differs; run demo:setup with matching PMO_DEMO_NAME/PORT');
 saved=null;
}
const env={...process.env,DATABASE_URL:`postgresql://pmo_user:pmo_dev_pwd@${dbHost}:${dbPort}/${name}`,APP_DATABASE_URL:'',APP_DB_USER:'pmo_app',APP_DB_PASSWORD:'pmo_app_dev_pwd',DB_HOST:dbHost,DB_PORT:String(dbPort),DB_NAME:name,PORT:String(port),NODE_ENV:'development',DEMO_MODE:'1',AI_FREE_ONLY:'1',AI_MOCK:'0',AI_MODEL_OFF:process.env.PMO_DEMO_MODEL_OFF==='0'?'0':'1',AI_JOB_WORKER_DISABLED:'1',PMO_DEMO_SEED:'1',LOGIN_RATE_MAX:'1000',JWT_SECRET:saved?.JWT_SECRET||randomBytes(48).toString('hex'),DATA_ENC_KEY:saved?.DATA_ENC_KEY||randomBytes(32).toString('hex'),UPLOADS_DIR:join(privateDir,'uploads'),DEMO_FRONTEND_DIST:join(privateDir,'frontend-dist'),OPENROUTER_API_KEY:process.env.PMO_DEMO_OPENROUTER_API_KEY||''};
if(mode==='start') {
 if(!saved||!existsSync(join(env.DEMO_FRONTEND_DIST,'index.html')))throw Error('Run npm run demo:setup first');
 try{await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(800)});throw Error(`Port ${port} is occupied`);}catch(e){if(e.message.includes('occupied'))throw e;}
 const child=spawn(process.execPath,['backend/src/index.js'],{cwd:root,env,stdio:'inherit'});
 for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));
 let ready=false;for(let i=0;i<300;i++){if(child.exitCode!=null)break;try{const r=await fetch(`http://127.0.0.1:${port}/api/ready`);if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
 if(!ready){child.kill('SIGTERM');throw Error('Demo failed readiness; inspect backend output above');}
 console.log(`DEMO/SYNTHETIC ready: http://127.0.0.1:${port} — admin@hbg.com / admin123`);
 const [code]=await once(child,'exit');process.exitCode=code||0;
} else {
 const ready=spawnSync('pg_isready',['-h',dbHost,'-p',String(dbPort),'-q']).status===0;
 if(!ready){
  if(dbHost!=='127.0.0.1')throw Error('Start the configured demo Postgres first');
  const bin=process.env.PGBIN||execFileSync('pg_config',['--bindir'],{encoding:'utf8'}).trim(),data=join(privateDir,'pgdata');
  if(!existsSync(join(data,'PG_VERSION')))run(join(bin,'initdb'),['-D',data,'--auth=trust','--encoding=UTF8'],env);
  run('bash',['backend/scripts/pg-ctl.sh','start'],{...env,PGBIN:bin,PG_DATA:data,PG_PORT:String(dbPort)});
 }
 const admin=new pg.Pool({host:process.env.PGHOST_ADMIN||'/tmp',port:dbPort,user:process.env.PGUSER_ADMIN||process.env.USER,database:'postgres'});
 try {
  if(mode==='reset') {
   const active=(await admin.query('SELECT count(*)::int n FROM pg_stat_activity WHERE datname=$1',[name])).rows[0].n;
   if(active)throw Error('Stop demo:start before demo:reset; active demo connections exist');
   await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
  }
  // Existing shared roles are deliberately not altered by this demo bootstrap.
  for(const [role,sql] of [['pmo_user',"CREATE ROLE pmo_user LOGIN SUPERUSER CREATEDB PASSWORD 'pmo_dev_pwd'"],['pmo_backup','CREATE ROLE pmo_backup NOLOGIN BYPASSRLS']])if(!(await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount)await admin.query(sql);
  if(!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1',[name])).rowCount)await admin.query(`CREATE DATABASE "${name}" OWNER pmo_user`);
 }finally{await admin.end();}
node(['backend/src/db/init.js'],env);node(['scripts/load-demo-seed.mjs'],env);node(['backend/src/db/init.js'],env);node(['scripts/rebase-demo-dates.mjs'],env);node(['scripts/demo-scenario.mjs'],env);
 run('npm',['run','build','--workspace=frontend','--','--outDir',env.DEMO_FRONTEND_DIST],env);
 const keys=['DATABASE_URL','PORT','JWT_SECRET','DATA_ENC_KEY'];writeFileSync(runtimePath,JSON.stringify(Object.fromEntries(keys.map(k=>[k,env[k]])),null,2),{mode:0o600});chmodSync(runtimePath,0o600);
 console.log(`DEMO/SYNTHETIC setup complete (${name}); npm run demo:start. Reset: stop server, npm run demo:reset.`);
}
