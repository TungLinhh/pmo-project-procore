import assert from 'node:assert/strict';import{chromium}from'playwright';import{mkdirSync,writeFileSync}from'node:fs';
const base=process.env.BASE_URL;assert(base&&['127.0.0.1','localhost'].includes(new URL(base).hostname));const result={step:2,checks:[]};mkdirSync('artifacts/demo',{recursive:true});const b=await chromium.launch();
const api=async(path,token)=>{const r=await fetch(base+path,{headers:{Authorization:`Bearer ${token}`}});return{status:r.status,body:await r.json().catch(()=>null),total:Number(r.headers.get('x-total-count'))};};
try{const c=await b.newContext({viewport:{width:1440,height:900}});const j=await(await c.request.post(base+'/api/auth/login',{data:{email:'admin@hbg.com',password:'admin123'}})).json();await c.addInitScript(j=>{localStorage.setItem('pmo_token',j.token);localStorage.setItem('pmo_user',JSON.stringify(j.user));localStorage.setItem('pmo_lang','en');},j);const p=await c.newPage();
const projs=await(await fetch(base+'/api/projects',{headers:{Authorization:`Bearer ${j.token}`}})).json();const pid=Number(process.env.NAV_PROJECT_ID)||(Array.isArray(projs)?projs:[]).find(x=>x.code==='TEST-PROJECT')?.id||projs[0]?.id;assert(pid,'no visible project for badge totals');
// T55/TEST01: exact 2 business badges + independent totals + icon + 99+ tooltip.
// `.every` trên mảng rỗng luôn xanh — phải assert số lượng chính xác trước.
const att=await api(`/api/jobs/attention?project_id=${pid}`,j.token);assert.equal(att.status,200);
const issues=await api(`/api/projects/${pid}/issues?status=OPEN&limit=1`,j.token);
const shop=await api(`/api/shop-drawings?project_id=${pid}&status=SUBMITTED&limit=1`,j.token);
const sub=await api(`/api/material-submittals?project_id=${pid}&status=SUBMITTED&limit=1`,j.token);
const pay=await api(`/api/projects/${pid}/payment-requests?status=PENDING&limit=1`,j.token);
const expectAlerts=(att.body.groups||[]).reduce((n,g)=>n+Number(g.count||0),0)+Number(issues.total||0);
const expectApprovals=Number(shop.total||0)+Number(sub.total||0)+Number(pay.total||0);
await p.goto(base+`/hq/attention?project=${pid}`);await p.waitForLoadState('networkidle');
const badges=await p.locator('.shell-sidebar [data-testid=workspace-nav-badge]').evaluateAll(es=>es.map(e=>({ws:e.closest('[data-workspace-id]')?.dataset.workspaceId,text:e.textContent.trim(),title:e.getAttribute('title'),icon:e.closest('[data-workspace-id]')?.querySelector('svg')?1:0})));
assert.equal(badges.length,2,`exact 2 badges, got ${badges.length}`);
assert.deepEqual(badges.map(x=>x.ws).sort(),['alerts','decisions'],'badges phải alerts+decisions');
for(const x of badges){
  const expected=x.ws==='alerts'?expectAlerts:expectApprovals;
  assert(x.icon===1,`${x.ws} badge mất icon`);
  assert.equal(x.text,expected>99?'99+':String(expected),`${x.ws} badge text sai (API ${expected})`);
  assert(x.title&&x.title.startsWith(String(expected)),`${x.ws} tooltip sai (API ${expected}): ${x.title}`);
}
await p.goto(base+`/hq/settings?project=${pid}`);await p.waitForLoadState('networkidle');assert.equal(await p.getByTestId('settings-layout').count(),1,'Settings has dedicated pages');assert.equal(await p.getByTestId('settings-primary-links').locator('a').count(),9,'Settings exposes its nine areas');for(const path of ['ai-config','master-data','approval-chains','health-config','ops','security','data-security','backups']){await p.goto(base+`/hq/${path}?project=${pid}`);await p.waitForLoadState('networkidle');assert(new URL(p.url()).pathname.startsWith('/hq/settings'),'legacy route redirects into Settings');assert.equal(await p.locator('h1').count(),1,`legacy ${path} renders one page title`);}
const links=await p.locator('.shell-menu a').evaluateAll(es=>es.map(e=>new URL(e.href).pathname));assert(links.indexOf('/hq/attention')<links.indexOf('/hq/progress'));assert(links.indexOf('/hq/progress')<links.indexOf('/hq/assistant'));assert(!links.includes('/hq/issues'),'Incidents is a tab inside the alerts workspace');assert(!links.includes('/hq/ai-config'));await p.goto(base+`/hq/attention?project=${pid}`);await p.getByTestId('workspace-tabs').waitFor();assert.equal(await p.getByTestId('workspace-tabs').locator('a[href^="/hq/issues"]').count(),1,'Incidents remains reachable from its workspace tab');await p.setViewportSize({width:390,height:844});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.getByRole('button',{name:'VI',exact:true}).click();await p.getByRole('button',{name:'EN',exact:true}).waitFor();result.status='PASS';}catch(e){result.status='FAIL';result.error=e.message;process.exitCode=1;}finally{await b.close();writeFileSync(`artifacts/demo/navigation-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(result,null,2));console.log(result);}
