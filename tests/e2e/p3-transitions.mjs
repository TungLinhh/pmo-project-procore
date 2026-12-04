import { legacyFixture } from './support/legacy-fixture.mjs';

// Every status change follows the shared transition rules.
const {s,projectId,zoneId,users}=await legacyFixture({port:3674});
let pass=0,fail=0;
const ok=(cond,msg)=>{console.log(`${cond?'PASS':'FAIL'} ${msg}`);cond?pass++:fail++;};
try{
  const login=await fetch(s.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@hbg.com',password:'admin123'})}).then(r=>r.json());
  const token=login.token;
  ok(!!token,'login as admin');
  const api=async(path,body,method='POST')=>{
    const r=await fetch(s.base+path,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,data:await r.json()};
  };
  const sd=await api('/api/shop-drawings',{project_id:projectId,zone_id:zoneId,drawing_code:'TR-TEST'});
  const sdId=sd.data?.id;
  ok(!!sdId,`draft shop created, got ${JSON.stringify(sd.data)}`);
  if(sdId){
    const bad=await api(`/api/shop-drawings/${sdId}/transition`,{to_status:'APPROVED'});
    ok(bad.status===422,`DRAFT to APPROVED rejected 422, got ${bad.status}`);
    const good=await api(`/api/shop-drawings/${sdId}/transition`,{to_status:'SUBMITTED'});
    ok(good.status===200 && good.data.status==='SUBMITTED','DRAFT to SUBMITTED succeeds');
    const approved=await api(`/api/shop-drawings/${sdId}/transition`,{to_status:'APPROVED'});
    const built=await api(`/api/shop-drawings/${sdId}/as-built`,{notes:'As-built E2E'});
    const again=await api(`/api/shop-drawings/${sdId}/as-built`,{notes:'duplicate'});
    ok(approved.status===200 && built.status===201 && built.data.as_built_status==='RECORDED' && again.status===409,'approved shop records as-built once');
  }
  const ms=await api('/api/material-submittals',{project_id:projectId,submittal_code:'TR-MS'});
  const msId=ms.data?.id;
  ok(!!msId,`draft submittal created, got ${JSON.stringify(ms.data)}`);
  if(msId){
    ok((await api(`/api/material-submittals/${msId}/approve`)).status===422,'approve from DRAFT rejected');
    ok((await api(`/api/material-submittals/${msId}/submit`)).status===200,'submittal submitted');
    ok((await api(`/api/material-submittals/${msId}/approve`)).status===422,'pending physical sample blocks approval');
    const sample=await api(`/api/material-submittals/${msId}/physical-sample`,{status:'ACCEPTED'},'PATCH');
    ok(sample.status===200 && sample.data.physical_sample_status==='ACCEPTED','physical sample accepted');
    const approved=await api(`/api/material-submittals/${msId}/approve`);
    ok(approved.status===200 && approved.data.status==='APPROVED','submitted submittal approved');
  }
  const ct=await api(`/api/projects/${projectId}/contracts`,{contract_no:'TR-CT',vendor_name:'TR Vendor',total_value:1000000});
  const inv=await api(`/api/contracts/${ct.data?.id}/invoices`,{invoice_no:'TR-INV',amount:100000});
  const pr=await api(`/api/invoices/${inv.data?.id}/payment-requests`,{request_no:'TR-PR',amount:90000});
  const prId=pr.data?.id;
  ok(!!prId,`pending payment request created, got ${JSON.stringify(pr.data)}`);
  if(prId){
    ok((await api(`/api/payment-requests/${prId}`,{status:'APPROVED'},'PUT')).status===200,'PENDING to APPROVED succeeds');
    const rejected=await api(`/api/payment-requests/${prId}`,{status:'REJECTED'},'PUT');
    ok(rejected.status===422,`APPROVED to REJECTED rejected, got ${rejected.status}`);
  }
  const admin=users.find(u=>u.email==='admin@hbg.com');
  const qid=(await s.db.query("INSERT INTO offline_sync_queue(user_id,resource_type,resource_json,client_timestamp) VALUES($1,'probe','{}',now()) RETURNING id",[admin.id])).rows[0].id;
  ok((await api('/api/sync/resolve',{queue_id:qid,winner:'SERVER'})).status===200,'pending sync resolved');
  const twice=await api('/api/sync/resolve',{queue_id:qid,winner:'SERVER'});
  ok(twice.status===422,`double resolve rejected, got ${twice.status}`);
}finally{await s.close();}
console.log(pass && !fail?'ALL PASS':`${fail} FAILURE(S)`);
process.exitCode=fail?1:0;
