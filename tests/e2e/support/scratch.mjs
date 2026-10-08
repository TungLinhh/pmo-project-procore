import pg from 'pg';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {resolve} from 'node:path';
export async function scratch({root=process.cwd(),demo=false,port=3371,prefix='phase2',init=true}={}){
 const name=`pmo_${prefix}_${process.pid}_${Date.now()}`;
 const admin=new pg.Pool({host:process.env.PGHOST_ADMIN||'/tmp',port:Number(process.env.PGPORT_ADMIN||5433),user:process.env.PGUSER_ADMIN||process.env.USER,database:'postgres'});
 const url=`postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/${name}`;
 const env={...process.env,DATABASE_URL:url,APP_DATABASE_URL:'',APP_DB_USER:'pmo_app',APP_DB_PASSWORD:'pmo_app_dev_pwd',NODE_ENV:'test',PORT:String(port),AI_MOCK:'1',LOGIN_RATE_MAX:'1000',UPLOADS_DIR:`/tmp/${name}_uploads`};
 let server,logs='';const db=new pg.Pool({connectionString:url});
 const close=async()=>{if(server&&server.exitCode===null&&server.signalCode===null){server.kill('SIGTERM');await once(server,'exit');}// pg Pool.end() can resolve before idle sockets finish their Terminate handshake.
 const sockets=[...db._clients].filter(c=>!c._ended).map(c=>once(c,'end'));await db.end();await Promise.all(sockets);await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);await admin.end();};
 const run=(args)=>{const r=spawnSync(process.execPath,args,{cwd:root,env,encoding:'utf8',timeout:120000});if(r.status!==0)throw Error(r.stderr||r.stdout);return r.stdout;};
 try{
 await admin.query(`CREATE DATABASE ${name} OWNER pmo_user`);
 if(init)run(['backend/src/db/init.js']);
 if(demo){const seed=resolve('backend/src/db/seed/demo/demo-project.sql');execFileSync('psql',['-h','127.0.0.1','-p','5433','-U','pmo_user','-d',name,'-v','ON_ERROR_STOP=1','-q','-f',seed],{env:{...env,PGPASSWORD:'pmo_dev_pwd'},stdio:['ignore','ignore','pipe']});run(['backend/src/db/init.js']);}
 await db.query('GRANT USAGE ON SCHEMA public TO pmo_app');
 if(init)await db.query("UPDATE tenants SET plan='enterprise'");
 return {name,url,env,db,run,close,async start(extra={},serverRoot=root){let occupied=false;try{await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(500)});occupied=true;}catch{}if(occupied)throw Error(`Scratch port ${port} is already occupied`);server=spawn(process.execPath,['backend/src/index.js'],{cwd:serverRoot,env:{...env,...extra},stdio:['ignore','pipe','pipe']});server.stdout.on('data',d=>logs+=d);server.stderr.on('data',d=>logs+=d);for(let i=0;i<300;i++){if(server.exitCode!=null)throw Error(logs);try{if((await fetch(`http://127.0.0.1:${port}/api/ready`)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error(`Not ready: ${logs}`);},get logs(){return logs;}};
 }catch(e){await close();throw e;}
}
