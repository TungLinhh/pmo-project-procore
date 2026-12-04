import { legacyFixture } from './support/legacy-fixture.mjs';

const { s, projectId } = await legacyFixture({ port: 3673 });
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) failures++; };
try {
  const login=await fetch(s.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@hbg.com',password:'admin123'})});
  const {token}=await login.json();
  ok(!!token,'login');
  const get=async p=>{const r=await fetch(s.base+p,{headers:{Authorization:`Bearer ${token}`}});return {s:r.status,j:await r.json()};};
  const contract=(await s.db.query('SELECT id FROM contracts WHERE project_id=$1 ORDER BY id LIMIT 1',[projectId])).rows[0].id;
  await s.db.query("INSERT INTO invoices(contract_id,invoice_no,invoice_date,amount,status) VALUES($1,'BULK-EXTRA',CURRENT_DATE,100,'DRAFT')",[contract]);
  const bulk=await get(`/api/projects/${projectId}/invoices?limit=500`);
  ok(bulk.s===200 && Array.isArray(bulk.j) && bulk.j.length>3,`bulk has more invoices than the page size, got ${bulk.j?.length}`);
  ok(bulk.j.every(i=>i.contract_id && i.contract_no),'every row carries contract_id and contract_no');
  const contracts=(await get(`/api/projects/${projectId}/contracts`)).j;
  let perContract=0;
  for(const c of contracts){
    const one=await get(`/api/contracts/${c.id}/invoices`);
    perContract+=one.j.length;
    for(const inv of one.j)ok(bulk.j.some(b=>b.id===inv.id && b.contract_id===c.id),`invoice ${inv.invoice_no} present in bulk`);
  }
  ok(perContract===bulk.j.length,'bulk exactly matches the per-contract total');
  const limited=await get(`/api/projects/${projectId}/invoices?limit=3`);
  ok(limited.s===200 && limited.j.length===3,`limit respected, got ${limited.j.length}`);
  const missing=await get('/api/projects/999999999/invoices');
  ok(missing.s===404,`unknown project returns 404, got ${missing.s}`);
} finally {await s.close();}
console.log(failures?`${failures} FAILURE(S)`:'ALL PASS');
process.exitCode=failures?1:0;
