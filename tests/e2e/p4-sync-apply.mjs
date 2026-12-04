import { legacyFixture } from './support/legacy-fixture.mjs';

// CLIENT resolution must apply the allowlisted fields and record before/after.
const {s,projectId,users}=await legacyFixture({port:3675});
let pass=0,fail=0;
const ok=(cond,msg)=>{console.log(`${cond?'PASS':'FAIL'} ${msg}`);cond?pass++:fail++;};
try{
  const login=async email=>(await fetch(s.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'admin123'})}).then(r=>r.json())).token;
  const adminT=await login('admin@hbg.com'),pmT=await login('pm@hbg.com');
  ok(!!adminT && !!pmT,'admin and PM login');
  const api=async(token,body)=>{
    const r=await fetch(s.base+'/api/sync/resolve',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status,data:await r.json()};
  };
  const admin=users.find(u=>u.email==='admin@hbg.com');
  const target=(await s.db.query('SELECT id,progress_pct FROM construction_schedule_items WHERE project_id=$1 ORDER BY id LIMIT 1',[projectId])).rows[0];
  ok(!!target,`target item exists, got ${target?.id}`);
  const seed=async(type,recordId,json)=>(await s.db.query(
    'INSERT INTO offline_sync_queue(user_id,resource_type,server_record_id,resource_json,client_timestamp) VALUES($1,$2,$3,$4,now()) RETURNING id',
    [admin.id,type,recordId,json])).rows[0].id;
  const q1=await seed('construction_schedule_item',target.id,{progress_pct:.5});
  const denied=await api(pmT,{queue_id:q1,winner:'CLIENT'});
  ok(denied.status===403,`non-owner resolve returns 403, got ${denied.status}`);
  const applied=await api(adminT,{queue_id:q1,winner:'CLIENT'});
  ok(applied.status===200 && applied.data.conflict_resolution==='CLIENT_NEWER','CLIENT resolution succeeds');
  const current=async()=>(await s.db.query('SELECT progress_pct FROM construction_schedule_items WHERE id=$1',[target.id])).rows[0].progress_pct;
  ok(Number(await current())===.5,'server progress is .5');
  const audits=(await s.db.query("SELECT before,after FROM audit_log WHERE action='SYNC_APPLY' AND resource_type='construction_schedule_item' AND resource_id=$1",[target.id])).rows;
  ok(audits.length===1 && audits[0].before && audits[0].after,'one matching audit has before and after');
  const q3=await seed('teleport_coordinates',target.id,{x:1});
  const unknown=await api(adminT,{queue_id:q3,winner:'CLIENT'});
  ok(unknown.status===422,`unknown type rejected, got ${unknown.status}`);
  const q4=await seed('daily_report',null,{notes:'x'});
  const noRef=await api(adminT,{queue_id:q4,winner:'CLIENT'});
  ok(noRef.status===422,`CLIENT without a record rejected, got ${noRef.status}`);
  const q5=await seed('construction_schedule_item',target.id,{progress_pct:9});
  const bad=await api(adminT,{queue_id:q5,winner:'CLIENT'});
  ok(bad.status===422,`progress 9 rejected, got ${bad.status}`);
  ok(Number(await current())===.5,'rejected apply leaves progress unchanged');
  await s.db.query('UPDATE construction_schedule_items SET progress_pct=$1 WHERE id=$2',[target.progress_pct,target.id]);
  ok(await current()===target.progress_pct,'original progress restored exactly, including NULL');
}finally{await s.close();}
console.log(pass && !fail?'ALL PASS':`${fail} FAILURE(S)`);
process.exitCode=fail?1:0;
