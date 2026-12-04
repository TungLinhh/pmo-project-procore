import '../tools/require-test-target.mjs';
// Self-contained scratch-only control regression suite. --root permits old-tree proof.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
import { chromium } from 'playwright';
const root = resolve(process.argv.find(x => x.startsWith('--root='))?.slice(7) || '.');
const label = process.argv.find(x => x.startsWith('--label='))?.slice(8) || 'after';
const name = `pmo_phase0_${process.pid}_${Date.now()}`;
const port = Number(process.env.PHASE0_PORT || 3261);
const admin = new pg.Pool({ host: process.env.PGHOST_ADMIN || '/tmp', port: Number(process.env.PGPORT_ADMIN || 5433), user: process.env.PGUSER_ADMIN || process.env.USER, database: 'postgres', password: process.env.PGPASSWORD_ADMIN });
const host=process.env.PGHOST || '127.0.0.1', pgPort=Number(process.env.PGPORT || 5433);
const owner=process.env.PGUSER || 'pmo_user';
const password=process.env.PGPASSWORD || 'pmo_dev_pwd';
const url = `postgresql://${encodeURIComponent(owner)}:${encodeURIComponent(password)}@${host}:${pgPort}/${name}`;
const appUrl = new URL(process.env.APP_DATABASE_URL);
appUrl.pathname = `/${name}`;
const env = { ...process.env, DATABASE_URL: url, PGDATABASE: name, BASE_URL: `http://127.0.0.1:${port}`, TEST_TARGET_ALLOWLIST: name, APP_DB_USER: decodeURIComponent(appUrl.username), APP_DB_PASSWORD: decodeURIComponent(appUrl.password), APP_DATABASE_URL: appUrl.toString(), NODE_ENV: 'test', PORT: String(port), AI_MOCK: '1', LOGIN_RATE_MAX: '1000', OPENROUTER_API_KEY: '', UPLOADS_DIR: `/tmp/${name}_uploads` };
assert.match(owner,/^[a-zA-Z_][a-zA-Z0-9_]*$/,'safe database owner identifier');
const results = []; let srv; let db; let logs = '';
const test = async (id, fn) => { try { await fn(); results.push({ id, status: 'PASS' }); } catch (e) { results.push({ id, status: 'FAIL', error: e.message }); } console.log(JSON.stringify(results.at(-1))); };
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
let token;
const api = async (path, body, method = 'POST', auth = token) => {
 const r = await fetch(`http://127.0.0.1:${port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
 return { status: r.status, data: await r.json() };
};
try {
 await admin.query(`CREATE DATABASE ${name} OWNER ${owner}`);
 const init = spawnSync(process.execPath, ['backend/src/db/init.js'], { cwd: root, env, encoding: 'utf8', timeout: 120000 });
 assert.equal(init.status, 0, init.stderr);
 db = new pg.Pool({ connectionString: url });
 await seedTestAccounts(db);
 await q('GRANT USAGE ON SCHEMA public TO pmo_app; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pmo_app; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_app');
 await q("UPDATE tenants SET plan = 'enterprise'");
 srv = spawn(process.execPath, ['backend/src/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
 srv.stdout.on('data', d => { logs += d; }); srv.stderr.on('data', d => { logs += d; });
 for (let i = 0; i < 150; i++) { if (srv.exitCode != null) throw Error(`server exited: ${logs}`); try { const r = await fetch(`http://127.0.0.1:${port}/api/ready`); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
 const login = await api('/auth/login', { email: 'admin@hbg.com', password: 'admin123' }); token = login.data.token; assert(token, JSON.stringify(login.data));
 const author = (await q("SELECT id FROM users WHERE email = 'admin@hbg.com'"))[0].id;
 async function project() {
  const p = (await q("INSERT INTO projects (tenant_id,code,name_vi,start_date,end_date,status) VALUES (1,$1,'Phase0',$2,$3,'ACTIVE') RETURNING id", [`P0-${Math.random()}`,day(0),day(40)]))[0].id;
  const zone = (await q("INSERT INTO zones(project_id,code) VALUES($1,'SYNTHETIC') RETURNING id", [p]))[0].id;
  await q("INSERT INTO construction_schedule_items (project_id,zone_id,name_vi,plan_start_date,plan_end_date,plan_duration_days,progress_pct,status) VALUES ($1,$4,'Phase0 activity',$2,$3,10,0,'NOT_STARTED')",[p,day(0),day(9),zone]);
  return p;
 }
 const preview = p => api(`/projects/${p}/schedule-compress/preview`, { target_end_date: day(25) });
 await test('deadline-draft-only', async () => {
  const p = await project(); const before = (await q('SELECT start_date::text,end_date::text FROM projects WHERE id=$1',[p]))[0];
  const r = await api(`/projects/${p}`, { start_date: day(1), end_date: day(30) }, 'PATCH'); assert.equal(r.status,200,JSON.stringify(r.data));
  assert.deepEqual((await q('SELECT start_date::text,end_date::text FROM projects WHERE id=$1',[p]))[0],before,'date PATCH changed official dates before approval');
  assert.equal(r.data.replan?.scenario?.status,'DRAFT');
 });
 await test('authority-helper-no-delegation', async () => {
  const { evaluateApplyAuthority } = await import(pathToFileURL(`${root}/backend/src/lib/pillar-authority.js`));
  for (const role of ['pm','pmo']) assert.equal(evaluateApplyAuthority({id:7,role},{pm_user_id:7},{type:'CTL-01',params:{extend_days:1}}, {PILLAR_APPLY_AUTHORITY:'on'}).allowed,false,`${role} delegated approval still enabled`);
 });
 await test('stale-compression-rejected', async () => {
  const p=await project();const r=await preview(p);assert.equal(r.status,201,JSON.stringify(r.data));
  await q('UPDATE construction_schedule_items SET plan_duration_days=11 WHERE project_id=$1',[p]);
  const applied=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{reason:'Review stale inputs'});assert.equal(applied.status,409,`stale preview returned ${applied.status}`);
 });
 await test('self-approval-reason-required', async () => {
  const p=await project(); const r=await preview(p);const a=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{});assert.equal(a.status,422,`self-approval without reason returned ${a.status}`);
  assert.equal((await q('SELECT status FROM schedule_scenarios WHERE id=$1',[r.data.scenario_id]))[0].status,'DRAFT');
 });
 await test('self-approval-audit-fields', async () => {
  const p=await project(); const r=await preview(p);const a=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{reason:'Reviewed plan and accepted recovery'});assert.equal(a.status,200,JSON.stringify(a.data));
  const audit=(await q("SELECT context FROM audit_log WHERE resource_type='schedule_scenario' AND resource_id=$1 AND action='APPLY' ORDER BY id DESC LIMIT 1",[r.data.scenario_id]))[0];
  assert.equal(audit.context.author,author);assert.equal(audit.context.approver,author);assert.equal(audit.context.self_approved,true);assert.equal(audit.context.reason,'Reviewed plan and accepted recovery');
 });
 await test('manpower-normalized-units', async () => {
  const p=await project();
  for(let d=0;d<2;d++) {const dr=(await q("INSERT INTO daily_reports(project_id,report_date,status) VALUES ($1,$2,'DRAFT') RETURNING id",[p,`2026-10-0${5+d}`]))[0].id;await q("INSERT INTO daily_manpower(daily_report_id,role_name_vi,headcount,kind) VALUES ($1,'Crew',10,'labor'),($1,'Crane',2,'equipment')",[dr]);}
  const a=await api(`/projects/${p}/manpower-loading?weeks=26`,undefined,'GET');assert.equal(a.status,200);
  assert.equal(a.data.total.worker_days,20);assert.equal(a.data.total.average_daily_workforce,10);assert.equal(a.data.weeks[0].roles.Crew.actual,10);assert.equal(a.data.weeks[0].roles.Crew.worker_days,20);assert.equal(a.data.equipment_total.equipment_days,4);assert.equal(a.data.equipment_total.average_daily_equipment,2);
 });
 await test('ambiguous-plan-not-converted', async () => {
  const p=await project();await q("INSERT INTO manpower_plans(project_id,kind,role_name_vi,week_start,planned_headcount) VALUES ($1,'labor','Legacy','2026-10-05',12)",[p]);
  const a=await api(`/projects/${p}/manpower-loading`,undefined,'GET');assert.equal(a.data.total.planned_worker_days,null);assert.equal(a.data.total.planned_average_daily_workforce,null);assert(a.data.reconciliation.ambiguous>=1);
 });
 await test('new-plan-explicit-units', async () => {
  const p=await project(); const r=await api(`/projects/${p}/manpower-plan`,{rows:[{role_name_vi:'Crew',week_start:'2026-10-05',kind:'labor',planned_headcount:10,working_days:5,unit:'average_daily_workforce'}]},'PUT');assert.equal(r.status,200,JSON.stringify(r.data));
  const a=await api(`/projects/${p}/manpower-loading`,undefined,'GET');assert.equal(a.data.total.planned_worker_days,50);assert.equal(a.data.total.planned_average_daily_workforce,10);
 });
 await test('audit-ui-decision-visible', async () => {
  await q("INSERT INTO audit_log(tenant_id,user_id,user_name,action,resource_type,context,note) VALUES (1,$1,'Phase0 approver','APPLY','phase0_ui',$2,'Phase0 browser evidence')",[author,JSON.stringify({author,approver:author,self_approved:true,reason:'Phase0 visible reason'})]);
  const browser=await chromium.launch();
  try {
   const context=await browser.newContext();
   const session=(await api('/auth/login',{email:'admin@hbg.com',password:'admin123'})).data;
   await context.addInitScript(j=>{localStorage.setItem('pmo_token',j.token);localStorage.setItem('pmo_user',JSON.stringify(j.user));localStorage.setItem('pmo_lang','en');},session);
   const page=await context.newPage();
   await page.goto(`http://127.0.0.1:${port}/hq/audit`);
   await page.getByTestId('approval-decision').filter({hasText:'Phase0 visible reason'}).waitFor({timeout:10000});
   assert.match(await page.getByTestId('approval-decision').filter({hasText:'Phase0 visible reason'}).innerText(),/Author.*Approver/s);
   mkdirSync('artifacts/phase0',{recursive:true});await page.screenshot({path:`artifacts/phase0/${label}-audit-en.png`,fullPage:true});
   await page.getByRole('button', { name: 'VI', exact: true }).click();
   const disclosure=page.getByTestId('approval-decision').filter({hasText:'Phase0 visible reason'});await disclosure.waitFor();assert.match(await disclosure.innerText(),/Người đề xuất.*Người duyệt/s);
   await page.screenshot({path:`artifacts/phase0/${label}-audit-vi.png`,fullPage:true});
   const p=await project();
   await page.goto(`http://127.0.0.1:${port}/hq/manpower?project=${p}`);
   await page.getByRole('heading',{name:'Manpower & Equipment',level:1}).waitFor();
   await page.locator('.kpi-strip').getByText('Unavailable',{exact:true}).first().waitFor();
   assert.doesNotMatch(await page.locator('.kpi-strip').innerText(),/null%/);
   await page.screenshot({path:`artifacts/phase0/${label}-manpower-en.png`,fullPage:true});

  } finally {await browser.close();}
 });
 await test('deadline-approval-applies-atomically',async()=>{
  const p=await project(); const draft=await api(`/projects/${p}`,{end_date:day(30)},'PATCH');
  const before=(await q('SELECT end_date::text FROM projects WHERE id=$1',[p]))[0].end_date;
  assert.equal(before,day(40),'draft mutated deadline');
  const scenario=draft.data.replan.scenario.id;
  const r=await api(`/ai/drafts/${draft.data.replan.draft.id}/approve`,{reason:'Approved complete deadline plan'});assert.equal(r.status,200,JSON.stringify(r.data));
  assert.equal((await q('SELECT end_date::text FROM projects WHERE id=$1',[p]))[0].end_date,day(30));
  assert.equal((await q('SELECT status FROM schedule_scenarios WHERE id=$1',[scenario]))[0].status,'APPLIED');
  assert.equal((await q("SELECT count(*)::int AS n FROM audit_log WHERE action='APPLY' AND resource_type='schedule_scenario' AND resource_id=$1",[scenario]))[0].n,1);
 });
 await test('stale-dependency-rejected',async()=>{
  const p=await project();const r=await preview(p);
  const id=(await q('SELECT id FROM construction_schedule_items WHERE project_id=$1',[p]))[0].id;
  const other=(await q("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_duration_days) SELECT project_id,zone_id,'New activity',2 FROM construction_schedule_items WHERE id=$1 RETURNING id",[id]))[0].id;
  await q("INSERT INTO schedule_links(project_id,predecessor_id,successor_id,link_type,lag_days) VALUES ($1,$2,$3,'FS',0)",[p,id,other]);
  const a=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{reason:'Reviewed prior graph'});assert.equal(a.status,409,`changed graph returned ${a.status}`);
 });
 await test('stale-holiday-rejected',async()=>{
  const p=await project();const r=await preview(p);
  const holiday=(await q('INSERT INTO site_holidays(tenant_id,holiday_date,name) VALUES (1,$1,$2) RETURNING id',[day(3),`Phase0 ${Math.random()}`]))[0].id;
  try {const a=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{reason:'Reviewed prior calendar'});assert.equal(a.status,409,`changed calendar returned ${a.status}`);}finally{await q('DELETE FROM site_holidays WHERE id=$1',[holiday]);}
 });
 await test('audit-failure-rolls-back-business',async()=>{
  const p=await project();const r=await preview(p);
  const before=await q('SELECT id,plan_start_date::text,plan_end_date::text FROM construction_schedule_items WHERE project_id=$1',[p]);
  await q("CREATE FUNCTION phase0_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='APPLY' THEN RAISE EXCEPTION 'Phase0 injected audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER phase0_fail BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION phase0_fail_audit()");
  try {const a=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{reason:'Atomic rollback test'});assert.equal(a.status,500);assert.deepEqual(await q('SELECT id,plan_start_date::text,plan_end_date::text FROM construction_schedule_items WHERE project_id=$1',[p]),before);assert.equal((await q('SELECT status FROM schedule_scenarios WHERE id=$1',[r.data.scenario_id]))[0].status,'DRAFT');}
  finally {await q('DROP TRIGGER phase0_fail ON audit_log; DROP FUNCTION phase0_fail_audit()');}
 });
 await test('pm-pmo-api-cannot-approve',async()=>{
  const p=await project();const r=await preview(p);
  for(const role of ['pm','pmo']) {const login=await api('/auth/login',{email:`${role}@hbg.com`,password:'admin123'});const uid=(await q('SELECT id FROM users WHERE email=$1',[`${role}@hbg.com`]))[0].id;await q('INSERT INTO project_members(project_id,user_id) VALUES($1,$2)',[p,uid]);
   const a=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{reason:'No delegation'},'POST',login.data.token);assert.equal(a.status,403);
  }
 });
 await test('concurrent-approval-writes-once',async()=>{
  const p=await project();const r=await preview(p);
  const replies=await Promise.all([1,2].map(()=>api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{reason:'Concurrent review'})));
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);assert.equal((await q("SELECT count(*)::int AS n FROM audit_log WHERE action='APPLY' AND resource_type='schedule_scenario' AND resource_id=$1",[r.data.scenario_id]))[0].n,1);
 });

 async function progressDraft(p) {
  const work=(await q("INSERT INTO work_items(project_id,code,name_vi,progress_pct,source_schedule_item_id) SELECT $1,$2,'Phase0 quantity',0,id FROM construction_schedule_items WHERE project_id=$1 LIMIT 1 RETURNING id",[p,`P0-${p}`]))[0].id;
  await q('UPDATE construction_schedule_items SET work_item_id=$1 WHERE project_id=$2',[work,p]);
  const r=await api('/ai/progress-proposals',{project_id:p,work_item_id:work,progress_pct:50,text:'Update progress to 50%'});assert.equal(r.status,201,JSON.stringify(r.data));
  return {work,id:r.data.proposal.id};
 }
 await test('progress-self-approval-reason-required',async()=>{
  const p=await project();const draft=await progressDraft(p);
  const r=await api(`/ai/progress-proposals/${draft.id}/apply`,{});assert.equal(r.status,422);assert.equal(Number((await q('SELECT progress_pct FROM work_items WHERE id=$1',[draft.work]))[0].progress_pct),0);
 });
 await test('generic-progress-approval-cannot-bypass-apply',async()=>{
  const p=await project();const draft=await progressDraft(p);
  const r=await api(`/ai/drafts/${draft.id}/approve`,{reason:'Reviewed progress evidence'});assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(Number((await q('SELECT progress_pct FROM work_items WHERE id=$1',[draft.work]))[0].progress_pct),0.5);
  const audit=(await q("SELECT context FROM audit_log WHERE resource_id=$1 AND resource_type='ai_progress_proposal' AND action='AI_PROPOSAL_APPLY'",[draft.id]))[0];assert.equal(audit.context.author,author);assert.equal(audit.context.self_approved,true);
 });
 await test('pillar-self-approval-reason-required',async()=>{
  const p=await project();const r=await api(`/projects/${p}/pillar-scenarios/simulate`,{type:'CTL-01',params:{extend_days:2}});assert.equal(r.status,201,JSON.stringify(r.data));
  const a=await api(`/pillar-scenarios/${r.data.id}/apply`,{});assert.equal(a.status,422);
 });
 await test('pillar-approved-plan-still-applies',async()=>{
  const p=await project();const r=await api(`/projects/${p}/pillar-scenarios/simulate`,{type:'CTL-01',params:{extend_days:2}});assert.equal(r.status,201);
  const a=await api(`/pillar-scenarios/${r.data.id}/apply`,{reason:'Reviewed pillar shift'});assert.equal(a.status,200,JSON.stringify(a.data));assert.equal(a.data.scenario.status,'APPLIED');
  const audit=(await q("SELECT context FROM audit_log WHERE resource_type='pillar_scenario' AND resource_id=$1 AND action='APPLY'",[r.data.id]))[0];assert.equal(audit.context.self_approved,true);assert.equal(audit.context.reason,'Reviewed pillar shift');
 });
 await test('pillar-calendar-staleness-rejected',async()=>{
  const p=await project();const r=await api(`/projects/${p}/pillar-scenarios/simulate`,{type:'CTL-01',params:{extend_days:2}});assert.equal(r.status,201,JSON.stringify(r.data));
  const holiday=(await q('INSERT INTO site_holidays(tenant_id,holiday_date,name) VALUES (1,$1,$2) RETURNING id',[day(4),`Phase0 pillar ${Math.random()}`]))[0].id;
  try {const a=await api(`/pillar-scenarios/${r.data.id}/apply`,{reason:'Reviewed prior pillar calendar'});assert.equal(a.status,409);}finally{await q('DELETE FROM site_holidays WHERE id=$1',[holiday]);}
 });
 await test('different-approver-audit-fields',async()=>{
  const p=await project();const r=await preview(p);const ceo=await api('/auth/login',{email:'ceo@hbg.com',password:'admin123'});
  const a=await api(`/schedule-scenarios/${r.data.scenario_id}/apply`,{},'POST',ceo.data.token);assert.equal(a.status,200,JSON.stringify(a.data));
  const audit=(await q("SELECT context FROM audit_log WHERE resource_type='schedule_scenario' AND resource_id=$1 AND action='APPLY'",[r.data.scenario_id]))[0];assert.equal(audit.context.author,author);assert.equal(audit.context.approver,ceo.data.user.id);assert.equal(audit.context.self_approved,false);
 });
 await test('date-proposal-with-empty-schedule',async()=>{
  const p=await project();await q('DELETE FROM construction_schedule_items WHERE project_id=$1',[p]);
  const r=await api(`/projects/${p}`,{end_date:null},'PATCH');assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.replan.scenario.status,'DRAFT');assert.equal((await q('SELECT end_date::text FROM projects WHERE id=$1',[p]))[0].end_date,day(40));
  const a=await api(`/schedule-scenarios/${r.data.replan.scenario.id}/apply`,{reason:'Reviewed unset deadline'});assert.equal(a.status,200);assert.equal((await q('SELECT end_date FROM projects WHERE id=$1',[p]))[0].end_date,null);
 });
 await test('missing-working-calendar-not-converted',async()=>{
  const p=await project();const r=await api(`/projects/${p}/manpower-plan`,{rows:[{role_name_vi:'No calendar',kind:'labor',week_start:'2026-10-05',planned_headcount:10,unit:'average_daily_workforce'}]},'PUT');assert.equal(r.status,400);
 });
 await test('duplicate-actuals-are-ambiguous',async()=>{
  const p=await project();const dr=(await q("INSERT INTO daily_reports(project_id,report_date,status) VALUES($1,'2026-10-05','DRAFT') RETURNING id",[p]))[0].id;
  await q("INSERT INTO daily_manpower(daily_report_id,kind,role_name_vi,headcount) VALUES($1,'labor','Duplicated crew',5),($1,'labor','Duplicated crew',5)",[dr]);
  const r=await api(`/projects/${p}/manpower-loading`,undefined,'GET');assert.equal(r.data.reconciliation.ambiguous,2);assert.equal(r.data.total.worker_days,null);
 });
 await test('new-plan-tenant-isolation-and-backup-grants',async()=>{
  const p=await project();await q("INSERT INTO manpower_plans(project_id,role_name_vi,week_start,planned_headcount) VALUES($1,'Tenant check','2026-10-05',1)",[p]);
  const app=new pg.Client({connectionString:env.APP_DATABASE_URL});await app.connect();
  try {await app.query('BEGIN');await app.query("SET LOCAL app.current_tenant='999999'");const hidden=await app.query('SELECT id FROM manpower_plans WHERE project_id=$1',[p]);assert.equal(hidden.rowCount,0);await app.query('ROLLBACK');}finally{await app.end();}
  assert.equal((await q("SELECT has_table_privilege('pmo_backup','manpower_plans','SELECT') AS allowed"))[0].allowed,true);
  const tenant=(await q('SELECT tenant_id FROM manpower_plans WHERE project_id=$1',[p]))[0].tenant_id;assert.equal(tenant,1);
 });

 if (process.env.PHASE0_LEGACY === '1') {
  const tenant=(await q("INSERT INTO tenants(code,name,plan) VALUES('pilot','Scratch pilot','small') RETURNING id"))[0].id;
  await q("INSERT INTO users(tenant_id,email,name,role,password_hash) SELECT $1,'admin@pilot.test','Scratch pilot','admin',password_hash FROM users WHERE id=$2",[tenant,author]);
  await q("INSERT INTO projects(tenant_id,code,name_vi,status) VALUES($1,'PILOT-001','Scratch pilot','ACTIVE')",[tenant]);
  const legacyEnv={...env,BASE_URL:`http://127.0.0.1:${port}`,PGHOST:host,PGPORT:String(pgPort),PGUSER:owner,PGPASSWORD:password,PGDATABASE:name};
  for (const suite of ['pillar-authority','manpower-plan','pillar-sim','schedule-compress','deadline-replan']) {
   await test(`legacy-${suite}`,async()=>{
    const child=spawn(process.execPath,[`tests/e2e/${suite}.mjs`],{cwd:root,env:legacyEnv,stdio:['ignore','pipe','pipe']});
    let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
    const timeout=setTimeout(()=>child.kill('SIGTERM'),120000);
    const [code]=await once(child,'exit');clearTimeout(timeout);
    mkdirSync('artifacts/phase0',{recursive:true});writeFileSync(`artifacts/phase0/${label}-${suite}.log`,output);
    assert.equal(code,0,output);
   });
  }
 }

} finally {
 if(srv && srv.exitCode===null){srv.kill('SIGTERM');await once(srv,'exit');}
 if(db)await db.end();await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);await admin.end();
 mkdirSync('artifacts/phase0',{recursive:true});writeFileSync(`artifacts/phase0/${label}.json`,JSON.stringify({label,database:name,results},null,2));
}
console.log(`${results.filter(x=>x.status==='PASS').length}/${results.length} PASS`);process.exitCode=results.some(x=>x.status==='FAIL')?1:0;
