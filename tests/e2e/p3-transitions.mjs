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
  // B16: `/api/shop-drawings` đã nghỉ hưu (410) ⇒ port sang submittals v2.
  // Bất biến giữ: DRAFT→APPROVED bị 422; trình duyệt thiếu revision bị chặn;
  // SUBMITTED→APPROVED được; APPROVED→AS_BUILT được và as-built chỉ ghi MỘT lần
  // (v2 không có endpoint as-built riêng; AS_BUILT là trạng thái cuối,
  // lib/transitions.js:33-36).
  const sd=await api(`/api/projects/${projectId}/submittals`,{code:'TR-TEST',type:'SHOP_DRAWING',zone_id:zoneId});
  const sdId=sd.data?.id;
  ok(!!sdId,`draft submittal created, got ${JSON.stringify(sd.data)}`);
  if(sdId){
    const bad=await api(`/api/submittals/${sdId}/transition`,{to_status:'APPROVED'});
    ok(bad.status===422,`DRAFT to APPROVED rejected 422, got ${bad.status}`);
    const noRev=await api(`/api/submittals/${sdId}/transition`,{to_status:'SUBMITTED'});
    ok(noRev.status===422 && noRev.data?.code==='REVISION_REQUIRED',`submit needs revision, got ${noRev.status}/${noRev.data?.code}`);
    const rev=await api(`/api/submittals/${sdId}/revisions`,{});
    ok(rev.status===201,`revision created, got ${rev.status}`);
    // B16/b72b0b7: quyết định duyệt CHỈ đi qua engine bốn mắt. `transition`
    // sang APPROVED bị 422 `APPROVAL_REQUIRED` một cách có chủ ý, nên đường
    // đúng là ghi review cấp 1. Bất biến giữ nguyên: submittal thành APPROVED.
    const direct=await api(`/api/submittals/${sdId}/transition`,{to_status:'APPROVED'});
    ok(direct.status===422 && direct.data?.code==='APPROVAL_REQUIRED',
      `duyệt tay qua transition bị chặn 422/APPROVAL_REQUIRED, got ${direct.status}/${direct.data?.code}`);
    const approved=await api(`/api/submittals/${sdId}/reviews`,{level:1,result:'APPROVED'});
    ok(approved.status===201 && approved.data.submittal_status==='APPROVED',
      `review cấp 1 APPROVED đưa submittal sang APPROVED, got ${approved.status}/${approved.data?.submittal_status}`);
    const built=await api(`/api/submittals/${sdId}/transition`,{to_status:'AS_BUILT'});
    const after=await api(`/api/submittals/${sdId}`,undefined,'GET');
    const again=await api(`/api/submittals/${sdId}/transition`,{to_status:'AS_BUILT'});
    ok(built.status===200 && built.data.status==='AS_BUILT' && !!after.data?.as_built_at && again.status===422,
      `approved submittal records as-built once (built ${built.status}, at ${after.data?.as_built_at}, again ${again.status})`);
  }
  // B16: bỏ khối material-submittals (submit/approve/physical_sample_status) vì
  // `physical_sample_status` không tồn tại trong submittals v2 (mẫu là bản ghi riêng);
  // duyệt nhiều cấp đã được phủ bởi submittals.mjs:124-142 (2 cấp, cấp 1 xong chưa
  // APPROVED) và approval-engine.mjs (thứ tự cấp/sai vai trò/trùng cấp).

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
