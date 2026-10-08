import assert from 'node:assert/strict';import {mkdirSync,writeFileSync} from 'node:fs';
import {scratch} from './support/scratch.mjs';import {readPlannerSnapshot} from '../../backend/src/lib/schedule-planner/source.js';
const s=await scratch({port:3382,prefix:'phase3_source'}),results=[];let client;
try{
 const pid=(await s.db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-P3-SOURCE','Synthetic planner source') RETURNING id")).rows[0].id;
 await s.start();const login=await(await fetch('http://127.0.0.1:3382/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@hbg.com',password:'admin123'})})).json();assert(login.token);
 const headers={Authorization:`Bearer ${login.token}`,'Content-Type':'application/json'};
 const signature=await(await fetch(`http://127.0.0.1:3382/api/projects/${pid}/metric-policy`,{headers})).json();
 const policy=await fetch(`http://127.0.0.1:3382/api/projects/${pid}/metric-policy`,{method:'PUT',headers,body:JSON.stringify({fingerprint:signature.fingerprint,reason:'Synthetic calendar evidence review',working_weekdays:[1,2,3,4,5],calendar_source:'SYNTHETIC-SIGNED-CALENDAR',dataset_scope:'DEMO_SNAPSHOT'})});assert.equal(policy.status,200);
 const owner=(await s.db.query("SELECT id FROM users WHERE tenant_id=1 AND email='admin@hbg.com'")).rows[0].id;
 const norm=await fetch(`http://127.0.0.1:3382/api/projects/${pid}/manual-norms`,{method:'POST',headers,body:JSON.stringify({trade:'SYNTHETIC',unit:'m3',output_per_worker_day:5,source_tag:'USER_ENTERED',confidence:'High',owner_id:owner})});assert.equal(norm.status,201);
 client=await s.db.connect();await client.query('BEGIN READ ONLY');
 const snapshot=await readPlannerSnapshot(client,{projectId:pid,tenantId:1});
 try{assert.equal(snapshot.calendar?.status,'APPROVED');assert.deepEqual(snapshot.calendar.working_weekdays,[1,2,3,4,5]);assert.match(snapshot.calendar.source_id,/SYNTHETIC-SIGNED-CALENDAR/);assert.equal(snapshot.norms[0].status,'UNAVAILABLE');assert.equal(snapshot.norms[0].approval_reason,'approved norm certification not recorded');results.push({test:'reuse-ceo-admin-calendar-signature-without-certifying-norm-owner',status:'PASS'});}catch(e){results.push({test:'reuse-ceo-admin-calendar-signature-without-certifying-norm-owner',status:'FAIL',reason:e.message});}
 await client.query('ROLLBACK');client.release();client=null;
}finally{if(client){await client.query('ROLLBACK');client.release();}await s.close();mkdirSync('artifacts/phase3',{recursive:true});writeFileSync(`artifacts/phase3/source-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(results,null,2));results.forEach(r=>console.log(JSON.stringify(r)));}
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
