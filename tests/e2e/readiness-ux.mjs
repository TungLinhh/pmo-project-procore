import assert from'node:assert/strict';import{randomBytes}from'node:crypto';import{writeFileSync,mkdirSync}from'node:fs';import{chromium}from'playwright';import{scratch}from'./support/scratch.mjs';
const s=await scratch({prefix:'readiness_ux',port:3423,fixture:true}),base='http://127.0.0.1:3423',results=[];let browser,closeAppDb;const encryptionKey=randomBytes(32).toString('hex');const test=async(id,fn)=>{if(process.env.PMO_UX_ONLY&&!new RegExp(process.env.PMO_UX_ONLY).test(id))return;try{await fn();results.push({id,status:'PASS'});}catch(e){results.push({id,status:'FAIL',error:e.message});}console.log(JSON.stringify(results.at(-1)));};
try{
 await s.start({DATA_ENC_KEY:encryptionKey,AI_JOB_WORKER_DISABLED:'1'});
 const call=async(path,body,method='GET',token)=>{const r=await fetch(base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,data:await r.json()};};
 const login=(await call('/auth/login',{email:'admin@hbg.com',password:'admin123'},'POST')).data,token=login.token;assert(token);
 const project=(await call('/projects',null,'GET',token)).data[0].id;
 const fakeKey='sk-or-v1-'+randomBytes(24).toString('hex');
 await test('credential-encrypted-write-only-and-audited',async()=>{
  assert.equal((await call('/ai/credential',null,'GET',token)).status,200);
  assert.equal((await call('/ai/credential',{api_key:fakeKey},'PUT',token)).status,422);
  const saved=await call('/ai/credential',{api_key:fakeKey,reason:'Synthetic key configuration'},'PUT',token);assert.equal(saved.status,200);assert.equal(saved.data.source,'tenant');assert(!JSON.stringify(saved).includes(fakeKey));
  const row=(await s.db.query("SELECT encrypted_key FROM ai_provider_credentials WHERE tenant_id=1")).rows[0];assert(row.encrypted_key.startsWith('enc:v1:'));assert(!row.encrypted_key.includes(fakeKey));
  const audit=(await s.db.query("SELECT * FROM audit_log WHERE resource_type='ai_credential' ORDER BY id DESC LIMIT 1")).rows[0];assert.equal(audit.user_id,login.user.id);assert(!JSON.stringify(audit).includes(fakeKey));
 });
 await test('credential-tenant-isolation-and-role-denial',async()=>{
  const foreign=(await s.db.query("INSERT INTO tenants(code,name,plan) VALUES('UX-FOREIGN','Synthetic foreign','enterprise') RETURNING id")).rows[0].id;
  const client=await s.db.connect();try{await client.query('BEGIN');await client.query('SET LOCAL ROLE pmo_app');await client.query("SELECT set_config('app.current_tenant',$1,true)",[String(foreign)]);assert.equal((await client.query('SELECT * FROM ai_provider_credentials')).rowCount,0);await client.query('ROLLBACK');}finally{client.release();}
  const pm=(await call('/auth/login',{email:'pm@hbg.com',password:'admin123'},'POST')).data;assert(pm.token);assert.equal((await call('/ai/credential',{api_key:fakeKey,reason:'Forbidden'},'PUT',pm.token)).status,403);
  const grants=(await s.db.query("SELECT relrowsecurity,relforcerowsecurity,has_table_privilege('pmo_backup',oid,'SELECT') backup FROM pg_class WHERE relname='ai_provider_credentials'")).rows[0];assert.deepEqual(grants,{relrowsecurity:true,relforcerowsecurity:true,backup:true});
 });
 await test('credential-resolution-encryption-failure-and-audit-rollback',async()=>{
  await s.db.query("INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env,priority,enabled) VALUES(1,'chat','openrouter','synthetic/test-chat','OPENROUTER_API_KEY',0,true) ON CONFLICT DO NOTHING");
  Object.assign(process.env,s.env,{AI_MOCK:'0',DATA_ENC_KEY:encryptionKey});
  const {providerCredential}=await import('../../backend/src/lib/ai/credentials.js');closeAppDb=(await import('../../backend/src/db/index.js')).closeDb;
  assert.equal(await providerCredential(1,'openrouter','OPENROUTER_API_KEY'),fakeKey);
  delete process.env.DATA_ENC_KEY;await assert.rejects(()=>providerCredential(1,'openrouter','OPENROUTER_API_KEY'),e=>e.code==='AI_KEY_ENCRYPTION_UNAVAILABLE');process.env.DATA_ENC_KEY=encryptionKey;
  const {resolveAdapters}=await import('../../backend/src/lib/ai/providers.js');assert((await resolveAdapters(1,'chat')).filter(r=>r.provider==='openrouter').every(r=>r.key===fakeKey));
  const before=(await s.db.query('SELECT encrypted_key FROM ai_provider_credentials WHERE tenant_id=1')).rows[0].encrypted_key;
  await s.db.query("CREATE FUNCTION synthetic_credential_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.resource_type='ai_credential' THEN RAISE EXCEPTION 'Synthetic audit outage'; END IF;RETURN NEW;END $$;CREATE TRIGGER synthetic_credential_audit_failure BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION synthetic_credential_audit_failure()");
  try{const failed=await call('/ai/credential',{api_key:'sk-or-v1-'+randomBytes(24).toString('hex'),reason:'Synthetic rollback'},'PUT',token);assert.equal(failed.status,500);assert.equal((await s.db.query('SELECT encrypted_key FROM ai_provider_credentials WHERE tenant_id=1')).rows[0].encrypted_key,before);}finally{await s.db.query('DROP TRIGGER synthetic_credential_audit_failure ON audit_log;DROP FUNCTION synthetic_credential_audit_failure()');}
 });
 browser=await chromium.launch();const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addInitScript(j=>{localStorage.setItem('pmo_token',j.token);localStorage.setItem('pmo_user',JSON.stringify(j.user));localStorage.setItem('pmo_lang','en');},login);const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await test('settings-hub-and-compact-sidebar-bilingual',async()=>{
  await page.goto(`${base}/hq/settings?project=${project}`);await page.getByTestId('settings-layout').waitFor({timeout:5000});assert.equal(await page.getByTestId('settings-layout').count(),1,'Settings pages are available');assert.equal(await page.locator('h1').count(),1,'Settings page has one title');
  assert.equal(await page.getByTestId('settings-primary-links').locator('a').count(),9);assert.equal(await page.locator('.shell-menu a[href*="ai-config"]').count(),0);assert.equal(await page.locator('.shell-menu a[href*="backups"]').count(),0);assert.equal(await page.locator('.shell-sidebar .shell-menu a[href*="settings"]').count(),1,'Settings có đúng một link ở nav chính (overlay hover render trùng DOM, như T55)');
  await page.getByRole('button',{name:'VI',exact:true}).click();assert.match(await page.getByTestId('settings-primary-links').locator('a').first().innerText(),/AI/);await page.getByRole('button',{name:'EN',exact:true}).click();
 });
 await test('credential-screen-never-refills-secret',async()=>{
  await page.goto(`${base}/hq/ai-config?project=${project}`);await page.getByTestId('ai-api-key').waitFor();assert.equal(await page.getByTestId('preferred-model-order').count(),1,'Requested priority is visible');const preferred=(await call('/ai/config',null,'GET',token)).data.preferred_free_models;assert.deepEqual(preferred,['thinkingmachines/inkling-small:free','inclusionai/ling-3.0-flash-sante:free','dots-studio/dots-3-note-preview:free','liquid/lfm-2.5-2.6b:free']);assert.equal(await page.getByTestId('ai-api-key').inputValue(),'');await page.getByTestId('ai-key-reason').fill('Synthetic browser key update');await page.getByTestId('ai-api-key').fill(fakeKey);await page.getByTestId('ai-key-save').click();await page.waitForFunction(()=>document.querySelector('[data-testid="ai-api-key"]')?.value==='');assert(!await page.locator('body').innerText().then(t=>t.includes(fakeKey)));
 });
 await test('model-order-business-visible-technical-in-details',async()=>{
  const cfg=(await call('/ai/config',null,'GET',token)).data;
  assert.deepEqual(cfg.preferred_free_models,['thinkingmachines/inkling-small:free','inclusionai/ling-3.0-flash-sante:free','dots-studio/dots-3-note-preview:free','liquid/lfm-2.5-2.6b:free']);
  assert.deepEqual(cfg.effective_order,cfg.preferred_free_models,'API order AND UI business order');
  await page.goto(`${base}/hq/ai-config?project=${project}`);await page.getByTestId('effective-order').waitFor({timeout:5000});
  const items=await page.getByTestId('effective-order').locator(':scope > li').all();assert.equal(items.length,4,'UI phải đủ 4 bậc');
  for(const li of items)assert(!(await li.innerText()).includes(':free'),'model IDs stay inside details until opened');
  await page.getByTestId('effective-order').locator('summary').first().click();
  assert.equal(await page.getByTestId('effective-order').locator('code').first().innerText(),cfg.preferred_free_models[0],'UI detail model ID phải khớp API');
  for(const summary of await page.getByTestId('effective-order').locator('summary').all())await summary.click();
  assert.deepEqual(await page.getByTestId('effective-order').locator('code').evaluateAll(es=>es.map(e=>e.textContent.trim())),cfg.preferred_free_models,'UI order phải = API order');
 });
 await test('model-off-ask-stays-green-with-derived-metrics',async()=>{
  const r=await call('/ai/ask',{question:'Tiến độ dự án thế nào?',project_id:project,locale:'vi',model_off:true},'POST',token);
  assert.equal(r.status,200,'model tắt vẫn xanh');assert.equal(r.data.provider,null);assert((r.data.metrics||[]).length>0,'thiếu metrics suy ra khi model tắt');
 });
 await test('assistant-clickable-examples-verified-table-and-fallback',async()=>{
  await page.goto(`${base}/hq/assistant?project=${project}`);await page.getByTestId('assistant-examples').waitFor({timeout:5000});assert.equal(await page.getByTestId('assistant-examples').count(),1,'Question examples are visible');await page.getByTestId('assistant-examples').getByRole('button',{name:'What is the SPI?',exact:true}).click();await page.getByTestId('assistant-metric-results').waitFor();assert.match(await page.getByTestId('assistant-result-source').innerText(),/Mock/);assert.match(await page.getByTestId('assistant-metric-results').innerText(),/No data available|Unavailable/);
  await page.route('**/api/ai/ask',async route=>{const response=await route.fetch();await route.fulfill({json:{...await response.json(),answer_source:'deterministic',fallback:true,fallback_reason:'SYNTHETIC_OUTAGE'}});});await page.getByTestId('ai-ask').click();await page.getByTestId('answer-fallback').waitFor();await page.getByRole('button',{name:'VI',exact:true}).click();assert.match(await page.getByTestId('assistant-examples').innerText(),/Tổng hợp tuần/);
 });
 await test('planner-option-selection-stays-draft-and-review-can-cancel',async()=>{
  await page.evaluate(()=>localStorage.setItem('pmo_lang','en'));
  let posts=0,approvals=0;
  const plan={status:'FEASIBLE',calendar:{status:'APPROVED'},before:{finish_date:'2026-10-12'},after:{finish_date:'2026-10-15'},department_deadline_shifts:{reason:'no activity-to-department mapping',rows:[]}};
  const draft=(option,id)=>({id,decision_set_id:7,status:'DRAFT',reason:'Synthetic UI comparison',request:{delay_event:{activity_id:1,duration_working_days:3,reason:'Synthetic UI comparison'}},result:{plan,option,options:['ACCEPT_DELAY','RESEQUENCE'].map(type=>({type,status:'AVAILABLE',missing_inputs:[],cost_impact:{status:'UNAVAILABLE'},manpower_impact:{status:'UNAVAILABLE'}}))}});
  const pattern=new RegExp('/api/projects/'+project+'/(planner-drafts|decision-sets)');
  await page.route(pattern,async route=>{const req=route.request(),path=new URL(req.url()).pathname;
   if(path.endsWith('/approve')){approvals++;return route.fulfill({status:500,json:{error:'Synthetic approval must not run'}});}
   if(req.method()==='POST'){posts++;return route.fulfill({status:201,json:{id:7,status:'DRAFT',answer_source:'deterministic',ranking_rule:'Synthetic rule',unavailable:[],explanation:{answer_source:'deterministic',explanation:{rationale:'Synthetic comparison'}},drafts:[draft('ACCEPT_DELAY',71),draft('RESEQUENCE',72)]}});}
   if(/\/planner-drafts\/7[12]$/.test(path))return route.fulfill({json:draft(path.endsWith('72')?'RESEQUENCE':'ACCEPT_DELAY',path.endsWith('72')?72:71)});
   if(path.endsWith('/decision-sets/7'))return route.fulfill({json:{id:7,status:'DRAFT',answer_source:'deterministic',ranking_rule:'Synthetic',unavailable:[],drafts:[draft('ACCEPT_DELAY',71),draft('RESEQUENCE',72)]}});
   return route.fulfill({json:[],headers:{'X-Total-Count':'0'}});
  });
  await page.goto(`${base}/hq/plan-change?project=${project}`);await page.getByTestId('planner-activity').fill('1');await page.getByTestId('planner-days').fill('3');await page.getByTestId('planner-reason').fill('Synthetic UI comparison');await page.getByTestId('planner-submit').click();await page.getByTestId('planner-choose-RESEQUENCE').click();await page.getByTestId('planner-draft-status').waitFor();assert.match(await page.getByTestId('planner-draft-status').innerText(),/72/);assert.equal(posts,1,'Selection reuses the stored draft');assert.equal(approvals,0);
  await page.getByTestId('planner-approval-reason').fill('Synthetic review');await page.getByTestId('planner-approve').click();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(approvals,0);await page.unroute(pattern);
 });
 await test('planner-workflow-and-phone-layout',async()=>{
  await page.goto(`${base}/hq/plan-change?project=${project}`);await page.getByTestId('planner-workflow').waitFor({timeout:5000});assert.equal(await page.getByTestId('planner-workflow').count(),1,'Planner guides the decision workflow');await page.getByTestId('planner-workflow').waitFor();assert.equal(await page.getByTestId('planner-workflow').locator('li').count(),4);
  for(const width of [1440,390]){await page.setViewportSize({width,height:900});for(const path of ['settings','assistant','ai-config','plan-change']){await page.goto(`${base}/hq/${path}?project=${project}`);await page.waitForLoadState('networkidle');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${path} fits ${width}px`);}}
  assert.deepEqual(errors,[]);
 });
}finally{if(browser)await browser.close();if(closeAppDb)await closeAppDb();await s.close();mkdirSync('artifacts/readiness',{recursive:true});writeFileSync('artifacts/readiness/ux-regressions.json',JSON.stringify({dataset:'SYNTHETIC_SCRATCH',results,status:results.some(r=>r.status==='FAIL')?'FAIL':'PASS'},null,2));}
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
