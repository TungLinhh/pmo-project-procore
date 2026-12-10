import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import pg from 'pg';
import { seedResumeProject } from './fixtures/phase4-project.mjs';
const out=process.argv.find(a=>a.startsWith('--output='))?.slice(9)||'artifacts/permission-ux-2026-10-27/latest';
mkdirSync(out,{recursive:true});
const db=new pg.Pool({connectionString:process.env.DATABASE_URL});const results=[];
const browser=await chromium.launch();let context,page;
const sessions={};let project;let jsErrors=[];let beforeBusiness;
async function business(){const out={};for(const table of ['project_suspensions','planner_drafts','planner_decision_sets','manual_productivity_norms','payments','payment_requests'])out[table]=(await db.query(`SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY id),'[]'::jsonb) data FROM ${table} x`)).rows[0].data;return out;}
async function check(id,fn){try{await fn();assert.deepEqual(jsErrors,[],'no browser JS exceptions');await page?.screenshot({path:`${out}/${id}.png`,fullPage:true});results.push({id,status:'PASS'});}catch(e){results.push({id,status:'FAIL',reason:e.message});await page?.screenshot({path:`${out}/${id}.png`,fullPage:true});}console.log(JSON.stringify(results.at(-1)));}
async function visit(role,path,configure,lang='en'){
 await context?.close();context=await browser.newContext({viewport:{width:1440,height:900}});
 await context.addInitScript(({s,lang})=>{localStorage.setItem('pmo_token',s.token);localStorage.setItem('pmo_user',JSON.stringify(s.user));localStorage.setItem('pmo_lang',lang);},{s:sessions[role],lang});
 page=await context.newPage();jsErrors=[];page.on('pageerror',e=>jsErrors.push(e.message));page.setDefaultTimeout(5000);if(configure)await configure(page);
 const url=new URL(path,process.env.BASE_URL);url.searchParams.set('project',project);await page.goto(url.href);await page.mouse.move(1000,80);
 await page.waitForLoadState('networkidle',{timeout:3000}).catch(()=>{});
}
async function denied(){await page.locator('[data-testid="page-state"][data-state="forbidden"]').waitFor();assert.equal(await page.locator('form').count(),0);assert(!/cannot read|Forbidden:|All-pillar|role 'SITE'|INTERNAL_DENIED/i.test(await page.innerText('body')));}
// Đếm số request thật sự khớp pattern: glob trượt (ví dụ thiếu query string)
// thì trang tải 200 bình thường và bài sẽ xanh giả nếu không kiểm bộ đếm.
const reject=(pattern,status=403)=>{const hits={n:0};const configure=p=>p.route(pattern,r=>{hits.n+=1;return r.fulfill({status,contentType:'application/json',headers:{'X-Request-ID':'ux-denied-probe'},body:JSON.stringify({error:'INTERNAL_DENIED: Forbidden role or project policy'})});});configure.hits=hits;return configure;};
try{
 await db.query("UPDATE tenants SET plan='enterprise' WHERE code='hbg'");({project}=await seedResumeProject(db));
 for(const role of ['admin','site']){const email=`${role}@hbg.com`;const s=await(await fetch(process.env.BASE_URL+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'admin123'})})).json();sessions[role]=s;await db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[project,s.user.id]);}
 beforeBusiness=await business();
 for(const route of ['/hq/plan-change','/hq/suspensions','/hq/approval','/hq/payment'])await check(`site-${route.split('/').pop()}-denied`,async()=>{await visit('site',route);await denied();assert.equal(await page.locator('[data-testid="planner-input-step"],[data-testid="hold-scope-step"],input[type="file"]').count(),0);assert(!/All approval items|processed all|all processed/i.test(await page.innerText('body')));});
 for(const [route,pattern]of [['/hq/suspensions','**/api/projects/*/suspensions?*'],['/hq/approval','**/api/projects/*/payment-requests?*'],['/hq/payment','**/api/projects/*/invoices?*'],['/hq/bim','**/api/projects/*/bim-models*']])await check(`admin-${route.split('/').pop()}-403`,async()=>{await visit('admin',route,reject(pattern));await denied();assert.equal(await page.getByRole('button',{name:/retry|try again/i}).count(),0);assert(!/All approval items have been processed/.test(await page.innerText('body')));});
 await check('admin-permissions-endpoint-denied',async()=>{await visit('admin','/hq/plan-change',reject('**/api/me/permissions'));await denied();});
 await check('admin-approval-500-retry-not-empty-success',async()=>{
  let failing=true;await visit('admin','/hq/approval',async p=>p.route('**/api/projects/*/payment-requests?*',r=>failing?r.fulfill({status:500,contentType:'application/json',body:'{"error":"INTERNAL_DENIED"}'}):r.continue()));
  await page.locator('[data-testid="page-state"][data-state="error"]').waitFor();assert(!/All approval items have been processed/.test(await page.innerText('body')));
  failing=false;await page.getByRole('button',{name:/retry|try again/i}).click();await page.locator('[data-testid="page-state"][data-state="error"]').waitFor({state:'hidden'});
 });
 await check('site-bim-allowed-history-still-denied',async()=>{
  await visit('site','/hq/bim');assert.equal(await page.locator('[data-state="forbidden"]').count(),0);await page.locator('input[type="file"]').waitFor();
  const headers={Authorization:`Bearer ${sessions.site.token}`};assert.equal((await fetch(`${process.env.BASE_URL}/api/projects/${project}/bim-models`,{headers})).status,200);assert.equal((await fetch(`${process.env.BASE_URL}/api/projects/${project}/history`,{headers})).status,403);
 });
 await check('site-manpower-no-master-data-failure',async()=>{await visit('site','/hq/manpower');assert.equal(await page.locator('[data-testid="page-state"][data-state="forbidden"]').count(),0);assert(!/cannot read master_data|Forbidden:/.test(await page.innerText('body')));await page.getByTestId('manpower-norms').waitFor();});
 for(const lang of ['vi','en'])await check(`site-settings-denied-${lang}`,async()=>{await visit('site','/hq/settings/ai-models',null,lang);await denied();});
 for(const [name,path,pattern]of [
  ['norms','/hq/settings/productivity','**/api/projects/*/manual-norms'],
  ['catalog','/hq/settings/catalogs?r=subcontractors','**/api/master-data/subcontractors?*'],
  ['catalog-edit','/hq/settings/catalogs/edit?r=subcontractors&id=1','**/api/master-data/subcontractors'],
  ['settings-entitlements','/hq/settings/ai-models','**/api/me/entitlements'],
 ])await check(`admin-${name}-403`,async()=>{const rejectRoute=reject(pattern);await visit('admin',path,rejectRoute);assert.ok(rejectRoute.hits.n>0,`pattern ${pattern} không khớp request nào — 403 giả`);await denied();});
 await check('admin-plan-post-denied-removes-form',async()=>{
  await visit('admin','/hq/plan-change',reject('**/api/projects/*/decision-sets'));
  await page.getByTestId('planner-activity').fill('1');await page.getByTestId('planner-days').fill('2');await page.getByTestId('planner-reason').fill('Synthetic denied proposal');await page.getByTestId('planner-submit').click();await denied();
 });
 await check('admin-suspensions-404-unavailable-not-empty',async()=>{await visit('admin','/hq/suspensions',reject('**/api/projects/*/suspensions?*',404));await page.locator('[data-state="not-found"]').waitFor();assert.equal(await page.locator('form,[data-testid="hold-scope-step"]').count(),0);assert(!/INTERNAL_DENIED/.test(await page.innerText('body')));});
 await check('permissions-pending-does-not-flash-forms',async()=>{
  let release;const wait=new Promise(r=>release=r);
  await context?.close();context=null;
  // Route delay ends before visit's bounded network wait, while we inspect the page.
  const navigation=visit('admin','/hq/plan-change',async p=>p.route('**/api/me/permissions',async r=>{await wait;await r.continue();}));
  try{while(!page || !page.url().includes('/hq/plan-change'))await new Promise(r=>setTimeout(r,10));await page.locator('[data-state="loading"]').first().waitFor();assert.equal(await page.locator('[data-testid="planner-input-step"]').count(),0);}finally{release();await navigation;}
  await page.getByTestId('planner-input-step').waitFor();
 });
 const readOnly=async p=>p.route('**/api/me/permissions',async r=>{const response=await r.fetch();const data=await response.json();data.permissions.control.write=false;data.permissions.payment.write=false;await r.fulfill({response,json:data});});
 for(const [name,path,selector]of [['planner','/hq/plan-change','[data-testid="planner-input-step"]'],['payment','/hq/payment','[data-testid="payment-request-modal"]'],['norms','/hq/settings/productivity','[data-testid="manual-norm-table"] form']])await check(`admin-read-only-${name}`,async()=>{
  await visit('admin',path,readOnly);assert.equal(await page.locator(selector).count(),0);if(name==='payment')assert.equal(await page.getByRole('button',{name:/create.*payment|new.*request/i}).count(),0);
 });
 await check('admin-norm-post-denied-hides-form',async()=>{
  await visit('admin','/hq/settings/productivity',async p=>p.route('**/api/projects/*/manual-norms',r=>r.request().method()==='POST'?r.fulfill({status:403,contentType:'application/json',body:'{"error":"INTERNAL_DENIED"}'}):r.continue()));
  const form=page.getByTestId('manual-norm-table').locator('form');await form.waitFor();await form.locator('input').nth(0).fill('Synthetic');await form.locator('input').nth(1).fill('m3');await form.locator('input').nth(2).fill('2');await form.locator('button').click();await denied();
 });
 await check('admin-control-form-still-usable',async()=>{await visit('admin','/hq/plan-change');await page.getByTestId('planner-input-step').waitFor();assert.equal(await page.getByTestId('planner-submit').isEnabled(),true);});
 await check('denied-actions-do-not-change-business-rows',async()=>{assert.deepEqual(await business(),beforeBusiness);});
}finally{await context?.close();await browser.close();await db.end();writeFileSync(`${out}/results.json`,JSON.stringify(results,null,2));}
if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
