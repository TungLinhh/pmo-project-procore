import '../tools/require-test-target.mjs';
// Self-contained scratch-only control regression suite. --root permits old-tree proof.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync,readFileSync } from 'node:fs';
import pg from 'pg';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
import { chromium } from 'playwright';
const root = resolve(process.argv.find(x => x.startsWith('--root='))?.slice(7) || '.');
const label = process.argv.find(x => x.startsWith('--label='))?.slice(8) || 'after';
const name = `pmo_phase1_${process.pid}_${Date.now()}`;
const port = Number(process.env.PHASE1_PORT || 3361);
const admin = new pg.Pool({ host: process.env.PGHOST_ADMIN || '/tmp', port: Number(process.env.PGPORT_ADMIN || 5433), user: process.env.PGUSER_ADMIN || process.env.USER, database: 'postgres', password: process.env.PGPASSWORD_ADMIN });
const host=process.env.PGHOST || '127.0.0.1', pgPort=Number(process.env.PGPORT || 5433);
const owner=process.env.PGUSER || 'pmo_user';
const password=process.env.PGPASSWORD || 'pmo_dev_pwd';
const url = `postgresql://${encodeURIComponent(owner)}:${encodeURIComponent(password)}@${host}:${pgPort}/${name}`;
const appUrl = new URL(process.env.APP_DATABASE_URL);
appUrl.pathname = `/${name}`;
const env = { ...process.env, DATABASE_URL: url, PGDATABASE: name, BASE_URL: `http://127.0.0.1:${port}`, TEST_TARGET_ALLOWLIST: name, APP_DB_USER: decodeURIComponent(appUrl.username), APP_DB_PASSWORD: decodeURIComponent(appUrl.password), APP_DATABASE_URL: appUrl.toString(), NODE_ENV: 'test', PORT: String(port), AI_MOCK: process.argv.includes('--live') ? '0' : '1', AI_RATE_MAX:'1000', LOGIN_RATE_MAX: '1000',  UPLOADS_DIR: `/tmp/${name}_uploads` };
assert.match(owner,/^[a-zA-Z_][a-zA-Z0-9_]*$/,'safe database owner identifier');
const results = []; let srv; let db; let logs = '';
let liveBlocked=null; let liveRoutes=[]; let telemetry=[];
if(process.argv.includes('--live')){
 const {existsSync,readFileSync}=await import('node:fs');const {default:dotenv}=await import('dotenv');
 for(const file of ['.env','backend/.env','deploy/single-machine/pmo.env'])if(!env.OPENROUTER_API_KEY && existsSync(file))env.OPENROUTER_API_KEY=dotenv.parse(readFileSync(file)).OPENROUTER_API_KEY || '';
 env.AI_FREE_ONLY='1';env.AI_CHAT_FALLBACK_MODEL='';
}

const evalOnly=process.argv.includes('--eval-only');
const onlyRegressions=process.argv.find(arg=>arg.startsWith('--only-regression='))?.slice(18).split(',');
const test = async (id, fn) => { if((evalOnly&&!id.startsWith('qa-eval-')) || (onlyRegressions&&!onlyRegressions.includes(id)))return;try { const details=await fn(); results.push({ id, status: 'PASS', ...details }); } catch (e) { results.push({ id, status: 'FAIL', error: e.message }); } console.log(JSON.stringify(results.at(-1))); };
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const day = n => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()+n*86400000));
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
 const p=await project();
 const zone=(await q('SELECT zone_id FROM construction_schedule_items WHERE project_id=$1',[p]))[0].zone_id;
 const a=(await q('SELECT id FROM construction_schedule_items WHERE project_id=$1',[p]))[0].id;
 await q('UPDATE construction_schedule_items SET progress_pct=0.5,plan_start_date=$1,plan_end_date=$2,plan_duration_days=10 WHERE id=$3',[day(-6),day(4),a]);
 const b=(await q("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,progress_pct,plan_start_date,plan_end_date,plan_duration_days) VALUES($1,$2,'Synthetic second activity',0.25,$3,$4,5) RETURNING id",[p,zone,day(-6),day(-2)]))[0].id;
 const depts=[];for(const code of ['P1-A','P1-B'])depts.push((await q('INSERT INTO departments(tenant_id,code,name_vi) VALUES(1,$1::text,$1::text) RETURNING id',[code]))[0].id);
 const works=[];
 for(const [id,code] of [[a,'P1-A'],[b,'P1-B']]){
  const wi=(await q("INSERT INTO work_items(project_id,code,name_vi,unit,planned_qty,source_schedule_item_id,progress_pct) VALUES($1,$2::text,$2::text,'m2',100,$3,$4) RETURNING id",[p,code,id,id===a?0.5:0.25]))[0].id;
  works.push(wi);await q('UPDATE construction_schedule_items SET work_item_id=$1 WHERE id=$2',[wi,id]);
 }
 await q("INSERT INTO schedule_links(project_id,predecessor_id,successor_id,link_type,lag_days) VALUES($1,$2,$3,'FS',0)",[p,a,b]);
 const baseline=(await q("INSERT INTO schedule_baselines(project_id,version,effective_date,is_current,applied_at,created_by) VALUES($1,1,$2,true,now(),$3) RETURNING id",[p,day(-6),author]))[0].id;
 await q('INSERT INTO schedule_baseline_items(baseline_id,schedule_item_id,plan_start_date,plan_end_date,plan_duration_days,progress_pct) SELECT $1,id,$3,$4,10,progress_pct FROM construction_schedule_items WHERE project_id=$2',[baseline,p,day(-6),day(4)]);
 for(const [offset,pa,pb] of [[-7,0.2,0.1],[0,0.5,0.25]]){
  const dr=(await q("INSERT INTO daily_reports(project_id,report_date,status,notes) VALUES($1,$2,'SUBMITTED','Synthetic rain disrupted access; inspect the workfront') RETURNING id",[p,day(offset)]))[0].id;
  for(const [wi,progress] of [[works[0],pa],[works[1],pb]])await q('INSERT INTO daily_work_items(daily_report_id,name_vi,work_item_id,progress_pct) VALUES($1,$2,$3,$4)',[dr,'Synthetic progress',wi,progress]);
  if(offset===0)for(let i=0;i<33;i++)await q("INSERT INTO daily_manpower(daily_report_id,role_name_vi,headcount,kind,work_item_id) VALUES($1,$2,$3,'labor',$4)",[dr,`Synthetic trade ${i}`,i<5?10:null,works[0]]);
 }
 for(const [severity,offset,status] of [['HIGH',-3,'OPEN'],['MEDIUM',-10,'OPEN'],['LOW',-5,'RESOLVED']])await q("INSERT INTO issues(tenant_id,project_id,title,body,severity,status,created_at,source_resource,source_id) VALUES(1,$1,'Synthetic rain delay','Rain disrupted the workfront',$2,$3,$4,'schedule_item',$5)",[p,severity,status,day(offset),a]);
 for(let i=0;i<3;i++)await q('INSERT INTO shop_drawings(project_id,zone_id,drawing_code,status,work_item_id) VALUES($1,$2,$3,$4,$5)',[p,zone,`P1-S${i}`,i<2?'SUBMITTED':'APPROVED',works[0]]);
 for(let i=0;i<3;i++)await q('INSERT INTO materials(project_id,zone_id,material_code,expected_delivery_at,delivered_at,work_item_id) VALUES($1,$2,$3,$4,$5,$6)',[p,zone,`P1-M${i}`,i<2?day(-2):null,i===0?day(-1):null,works[0]]);
 const ct=(await q("INSERT INTO contracts(project_id,contract_no,total_value) VALUES($1,'P1-CT',1000) RETURNING id",[p]))[0].id;
 const inv=(await q("INSERT INTO invoices(contract_id,invoice_no,amount) VALUES($1,'P1-INV',300) RETURNING id",[ct]))[0].id;
 await q("INSERT INTO payment_requests(invoice_id,request_no,amount,status,due_date) VALUES($1,'P1-PAID',100,'PAID',$2),($1,'P1-DUE',200,'APPROVED',$2)",[inv,day(-2)]);
 await q("INSERT INTO payments(project_id,contract_no,amount,paid_amount,status,paid_at) VALUES($1,'P1-CT',100,100,'PAID',$2)",[p,day(-1)]);
 await q("INSERT INTO audit_log(tenant_id,user_id,action,resource_type,resource_id,context,created_at) VALUES(1,$1,'UPDATE','schedule_item',$2,$3,$4)",[author,a,JSON.stringify({project_id:p}),new Date(Date.now()-2*86400000).toISOString()]);
 const installed=(await q("SELECT to_regclass('project_metric_policies') AS name"))[0].name;
 if(installed){
  await q("INSERT INTO project_metric_policies(tenant_id,project_id,working_weekdays,calendar_source,owner_id,baseline_id,planned_curve_approved,dataset_scope) VALUES(1,$1,ARRAY[1,2,3,4,5,6,7],'SYNTHETIC_EVALUATION',$2,$3,true,'DEMO_SNAPSHOT')",[p,author,baseline]);
  for(const [id,dept,weight] of [[a,depts[0],3],[b,depts[1],1]])await q("INSERT INTO activity_metric_inputs(tenant_id,project_id,schedule_item_id,department_id,is_leaf,weight,weight_status,weight_signed_by,quantity,unit,trade) VALUES(1,$1,$2,$3,true,$4,'APPROVED',$5,100,'m2','Synthetic trade')",[p,id,dept,weight,author]);
 }
 if(process.argv.includes('--live') && env.OPENROUTER_API_KEY){
  try{
   const response=await fetch('https://openrouter.ai/api/v1/models',{signal:AbortSignal.timeout(10000)});const catalog=await response.json();
   const free=(catalog.data || []).filter(m=>m.id.endsWith(':free') && m.pricing && Object.values(m.pricing).every(v=>Number(v)===0));
   const preferred=String(process.env.PHASE1_LIVE_MODELS || 'thinkingmachines/inkling-small:free,inclusionai/ling-3.0-flash-sante:free,dots-studio/dots-3-note-preview:free,liquid/lfm-2.5-2.6b:free').split(',');
   const routes=[...preferred.map(id=>free.find(m=>m.id===id)).filter(Boolean),...free.filter(m=>!preferred.includes(m.id))].slice(0,4);liveRoutes=routes.map(m=>m.id);
   if(routes.length){await q("DELETE FROM ai_provider_configs WHERE tenant_id=1 AND purpose='chat'");for(const [i,m] of routes.entries())await q("INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env,priority) VALUES(1,'chat','openrouter',$1,'OPENROUTER_API_KEY',$2)",[m.id,i]);}
  }catch{liveBlocked='OpenRouter catalog unavailable';}
 }
 const get=async(path,auth=token)=>{const r=await api(path,undefined,'GET',auth);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
 const metrics=()=>get(`/projects/${p}/metrics?section=full&since=${day(-7)}`);
 const value=(bundle,key)=>bundle.project.metrics.find(m=>m.key===key)?.value;
 const near=(actual,expected)=>assert(Math.abs(actual-expected)<0.0001,`got ${actual}, expected SQL ${expected}`);
 let oracle=readFileSync('tests/e2e/fixtures/phase1-metric-oracle.sql','utf8');
 if(!installed)oracle=oracle.replace('SELECT schedule_item_id,weight FROM activity_metric_inputs WHERE project_id=$3',`SELECT * FROM (VALUES (${a},3.0),(${b},1.0)) AS fixture(schedule_item_id,weight)`).replace('SELECT working_weekdays AS weekdays FROM project_metric_policies WHERE project_id=$3','SELECT ARRAY[1,2,3,4,5,6,7] AS weekdays');
 const oracleRows=await q(oracle,[a,b,p,day(0),day(-7)]);
 const sqlExpected={earned:oracleRows[0].earned_progress_pct,spi:oracleRows[0].spi,daily_rate:oracleRows[0].progress_rate_per_working_day};
 await test('metrics-contract-and-four-pillars',async()=>{const m=await metrics();assert.deepEqual(m.pillars,['construction','shop_drawings','materials','payments']);for(const v of m.project.metrics){assert(v.scope && v.as_of && v.formula_version && Array.isArray(v.source_records));assert(['RECORDED','DERIVED','USER_ENTERED','ASSUMED'].includes(v.provenance));assert(['High','Medium','Low'].includes(v.confidence.level));assert(v.confidence.reasons.length);assert(v.status==='available' || v.value===null);}});
 await test('earned-progress-project-department-activity',async()=>{const m=await metrics();near(value(m,'earned_progress_pct'),Number(sqlExpected.earned));near(m.departments.find(d=>d.scope.department_id===depts[0]).metrics.find(x=>x.key==='earned_progress_pct').value,50);assert.equal(m.activities.length,2);});
 await test('working-day-and-week-rates',async()=>{const m=await metrics();near(value(m,'progress_rate_per_working_day'),Number(sqlExpected.daily_rate));near(value(m,'progress_rate_per_week'),Number(sqlExpected.daily_rate)*7);assert(m.activities.every(s=>s.metrics.find(x=>x.key==='progress_rate_per_working_day').value>0));await q('UPDATE daily_reports SET report_date=$1 WHERE project_id=$2 AND report_date=$3',[day(-8),p,day(-7)]);try{assert.equal(value(await metrics(),'progress_rate_per_working_day'),null);}finally{await q('UPDATE daily_reports SET report_date=$1 WHERE project_id=$2 AND report_date=$3',[day(-7),p,day(-8)]);}});
 await test('spi-valid-cpi-unavailable',async()=>{const m=await metrics();near(value(m,'spi'),Number(sqlExpected.spi));assert.equal(value(m,'cpi'),null);});
 await test('issues-backlog-materials-payments',async()=>{const m=await metrics();assert.equal(value(m,'issues_open'),2);assert.equal(value(m,'issues_high'),1);assert.equal(value(m,'issue_age_max_days'),10);assert.equal(value(m,'shop_approval_backlog'),2);assert.equal(value(m,'materials_arrived'),1);assert.equal(value(m,'materials_overdue'),1);assert.equal(value(m,'materials_arrival_unknown'),1);near(value(m,'payment_paid_amount'),100);near(value(m,'payment_cash_vs_progress_pp'),-33.75);});
 await test('delay-and-critical-path',async()=>{const m=await metrics();assert.equal(value(m,'delay_days'),2);assert.deepEqual(value(m,'critical_path_items'),[a,b]);});
 await test('unsigned-weights-are-assumed',async()=>{await get(`/projects/${p}/metrics`);await q("UPDATE activity_metric_inputs SET weight_status='ASSUMED',weight_signed_by=NULL WHERE schedule_item_id=$1",[a]);try{const m=await metrics();assert.equal(m.project.metrics.find(x=>x.key==='earned_progress_pct').provenance,'ASSUMED');assert.equal(value(m,'spi'),null);}finally{await q("UPDATE activity_metric_inputs SET weight_status='APPROVED',weight_signed_by=$1 WHERE schedule_item_id=$2",[author,a]);}});
 await test('missing-weight-calendar-denominator-unavailable',async()=>{await metrics();await q('UPDATE activity_metric_inputs SET weight=NULL WHERE schedule_item_id=$1',[a]);try{assert.equal(value(await metrics(),'earned_progress_pct'),null);}finally{await q('UPDATE activity_metric_inputs SET weight=3 WHERE schedule_item_id=$1',[a]);}await q('UPDATE project_metric_policies SET working_weekdays=NULL WHERE project_id=$1',[p]);try{const m=await metrics();assert.equal(value(m,'progress_rate_per_working_day'),null);assert.equal(value(m,'spi'),null);}finally{await q('UPDATE project_metric_policies SET working_weekdays=ARRAY[1,2,3,4,5,6,7] WHERE project_id=$1',[p]);}await q('UPDATE schedule_baseline_items SET plan_start_date=$1,plan_end_date=$2 WHERE baseline_id=$3',[day(2),day(4),baseline]);try{assert.equal(value(await metrics(),'spi'),null);}finally{await q('UPDATE schedule_baseline_items SET plan_start_date=$1,plan_end_date=$2 WHERE baseline_id=$3',[day(-6),day(4),baseline]);}});
 await test('null-headcounts-no-productivity-imputation',async()=>{const m=await metrics();const write=await api(`/work-items/${works[0]}/productivity`,{period_start:day(-1),period_end:day(0),role_name_vi:'Synthetic missing attendance',actual_output:10,unit:'m2'});assert.equal(write.status,200,JSON.stringify(write.data));assert.equal(write.data.actual_headcount,null);const list=await get(`/work-items/${works[0]}/productivity`);assert.equal(list.find(r=>r.id===write.data.id).actual_headcount,null);assert.equal(value(m,'derived_productivity'),null);assert.equal(value(m,'headcount_recommendation'),null);assert(m.manual_norm_url.includes('/hq/manpower'));});
 await test('data-quality-current-and-phase0-demo-coverage',async()=>{const r=await get(`/projects/${p}/data-quality`);assert.deepEqual(r.manpower_reconciliation.counts,{unambiguous:5,ambiguous:0,unconvertible:28});assert.equal(r.dataset_scope,'DEMO_SNAPSHOT');assert.equal(r.phase0_reference.dataset_scope,'DEMO_SNAPSHOT');assert.equal(r.phase0_reference.full_client_data,false);assert.equal(r.phase0_reference.counts.unconvertible,28);await q('UPDATE work_items SET planned_qty=NULL,unit=NULL WHERE id=$1',[works[1]]);try{const v=await get(`/projects/${p}/data-quality`);assert(v.activities.some(row=>row.schedule_item_id===b && row.missing.includes('quantity') && row.missing.includes('unit')));}finally{await q("UPDATE work_items SET planned_qty=100,unit='m2' WHERE id=$1",[works[1]]);}});
 await test('norm-versioning-audit-owner-and-source',async()=>{const body={trade:'Synthetic trade',unit:'m2',output_per_worker_day:4,source_tag:'USER_ENTERED',confidence:'Medium',owner_id:author};const r=await api(`/projects/${p}/manual-norms`,body);assert.equal(r.status,201,JSON.stringify(r.data));const second=await api(`/projects/${p}/manual-norms`,{...body,output_per_worker_day:5});assert.equal(second.status,201);assert.equal(second.data.version,2);assert.equal((await q('SELECT count(*)::int AS n FROM manual_productivity_norms WHERE project_id=$1',[p]))[0].n,2);assert((await q("SELECT id FROM audit_log WHERE resource_type='manual_productivity_norm' AND context->>'project_id'=$1",[String(p)])).length>=2);});
 await test('norm-validation-and-tenant-isolation',async()=>{const bad=await api(`/projects/${p}/manual-norms`,{trade:'X',unit:'m2',output_per_worker_day:0,source_tag:'USER_ENTERED',confidence:'High',owner_id:author});assert.equal(bad.status,400);const tenant=(await q("INSERT INTO tenants(code,name,plan) VALUES('P1-FOREIGN','Synthetic foreign','enterprise') RETURNING id"))[0].id;await q("INSERT INTO users(tenant_id,email,name,role,password_hash) SELECT $1,'foreign@p1.test','Foreign','admin',password_hash FROM users WHERE id=$2",[tenant,author]);const login=await api('/auth/login',{email:'foreign@p1.test',password:'admin123'});const hidden=await api(`/projects/${p}/manual-norms`,undefined,'GET',login.data.token);assert.equal(hidden.status,404);const app=new pg.Client({connectionString:env.APP_DATABASE_URL});await app.connect();try{await app.query('BEGIN');await app.query(`SET LOCAL app.current_tenant='${tenant}'`);assert.equal((await app.query('SELECT id FROM manual_productivity_norms WHERE project_id=$1',[p])).rowCount,0);await app.query('ROLLBACK');}finally{await app.end();}assert.equal((await q("SELECT has_table_privilege('pmo_backup','manual_productivity_norms','SELECT') AS ok"))[0].ok,true);});
 const loadQa=()=>import(pathToFileURL(`${root}/backend/src/lib/ai/metric-qa.js`));
 if(process.env.PHASE1_CAPTURE_PROMPT==='1'){const {composeMetricAnswer}=await loadQa();const bundle=await metrics();await composeMetricAnswer({bundle,intent:'weekly_digest',question:'Weekly digest',locale:'en',narratives:[{source_id:'issue:1',resource_type:'issue',resource_id:1,project_id:p,text:'Synthetic rain disrupted the workfront.'}],generate:async args=>{mkdirSync('artifacts/phase1-diagnostics',{recursive:true});writeFileSync('artifacts/phase1-diagnostics/realistic-prompt.json',JSON.stringify({system:args.system,user:args.user,maxTokens:args.maxTokens},null,2));return {text:JSON.stringify(JSON.parse(args.user).deterministic_answer),provider:'mock',model:'mock-1'};}});}

 await test('workflow-evidence-cannot-be-invented-or-dropped',async()=>{
  const {composeMetricAnswer}=await loadQa();const bundle=await metrics();
  const question='Shopdrawing nào bị trả và cần xử lý downstream?';
  const valid=await composeMetricAnswer({bundle,intent:'shop_workflow',question,generate:async args=>({text:JSON.stringify(JSON.parse(args.user).deterministic_answer),provider:'test',model:'test'})});
  assert.equal(valid.answer_source,'model');assert(valid.structured_answer.narratives.length>0);assert(valid.citations.some(c=>c.resource_type==='shop_drawing'));
  for(const mutate of [a=>{a.narratives=[];},a=>{a.narratives[0].text='Approved with no further review required';}]){
   const bad=await composeMetricAnswer({bundle,intent:'shop_workflow',question,generate:async args=>{const a=JSON.parse(args.user).deterministic_answer;mutate(a);return {text:JSON.stringify(a),provider:'test',model:'test'};}});
   assert.equal(bad.answer_source,'deterministic');assert.notEqual(bad.provider_status,'AVAILABLE');assert(bad.structured_answer.narratives.length>0);
  }
  const site=await q("SELECT id FROM users WHERE tenant_id=1 AND role='site' LIMIT 1");
  await q('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[p,site[0].id]);
  const login=await api('/auth/login',{email:(await q('SELECT email FROM users WHERE id=$1',[site[0].id]))[0].email,password:'admin123'},'POST','');
  const denied=await api('/ai/ask',{project_id:p,question:'Payment request và retention nào cần Kế toán theo dõi?'},'POST',login.data.token);
  assert.equal(denied.status,200);assert(!denied.data.citations.some(c=>['payment_request','contract','invoice','payment'].includes(c.resource_type)));assert(/Không đủ dữ liệu/.test(denied.data.answer));
 });
 await test('repaired-json-clears-fallback-and-rejects-prose-figures',async()=>{const {composeMetricAnswer,selectMetrics}=await loadQa();const bundle=await metrics();const claims=selectMetrics(bundle,'pillar_status','SPI').map(m=>({metric_id:m.id,value:m.value,source_ids:m.source_records.slice(0,1).map(s=>`${s.resource_type}:${s.resource_id}`)}));let n=0;const good={summary:'Recorded results.',claims,narratives:[]};const repaired=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',generate:async()=>({text:++n===1?'invalid':JSON.stringify(good),provider:'test',model:'test'})});assert.equal(n,2);assert.equal(repaired.answer_source,'model');assert.equal(repaired.fallback,false);for(const summary of ['Delay is 999 days','Trễ hai mươi ngày']){const r=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',generate:async()=>({text:JSON.stringify({...good,summary}),provider:'test',model:'test'})});assert.equal(r.answer_source,'deterministic');}const cited=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',generate:async()=>({text:JSON.stringify({...good,claims:claims.map(c=>({...c,source_ids:['issue:99999']}))}),provider:'test',model:'test'})});assert.equal(cited.answer_source,'deterministic');});
 await test('norm-concurrent-versions-and-invalid-owner',async()=>{const body={trade:'Concurrent synthetic',unit:'m2',output_per_worker_day:2,source_tag:'ASSUMED',confidence:'Low',owner_id:author};const rows=await Promise.all([api(`/projects/${p}/manual-norms`,body),api(`/projects/${p}/manual-norms`,body)]);assert(rows.every(r=>r.status===201));assert.deepEqual(rows.map(r=>r.data.version).sort(),[1,2]);const invalid=await api(`/projects/${p}/manual-norms`,{...body,owner_id:99999999});assert.equal(invalid.status,404);});
 await test('quality-all-missing-inputs-and-explicit-units',async()=>{await metrics();await q('UPDATE activity_metric_inputs SET weight=NULL,department_id=NULL WHERE schedule_item_id=$1',[b]);await q('UPDATE construction_schedule_items SET work_item_id=NULL WHERE id=$1',[b]);try{const quality=await get(`/projects/${p}/data-quality`);assert.deepEqual(quality.activities.find(r=>r.schedule_item_id===b).missing,['weight','work_item_mapping','quantity','unit','department']);}finally{await q('UPDATE activity_metric_inputs SET weight=1,department_id=$1 WHERE schedule_item_id=$2',[depts[1],b]);await q('UPDATE construction_schedule_items SET work_item_id=$1 WHERE id=$2',[works[1],b]);}const missing=await api(`/work-items/${works[0]}/productivity`,{period_start:day(-1),actual_output:1});assert.equal(missing.status,400);});
 await test('qa-department-and-activity-scopes',async()=>{if(process.argv.includes('--live'))return {status:'SKIPPED',reason:'Scope isolation is evaluated with mock; live question set remains SQL-scored'};const department=await api('/ai/ask',{project_id:p,department_id:depts[0],question:'Construction progress',locale:'en'});assert.equal(department.status,200);assert.equal(department.data.metrics.find(m=>m.key==='earned_progress_pct').value,50);assert(department.data.metrics.every(m=>m.scope.type==='department'));const activity=await api('/ai/ask',{project_id:p,activity_id:b,question:'Construction progress',locale:'en'});assert.equal(activity.status,200);assert.equal(activity.data.metrics.find(m=>m.key==='earned_progress_pct').value,25);assert(activity.data.metrics.every(m=>m.scope.type==='activity'));const cause=await api('/ai/ask',{project_id:p,activity_id:b,question:'Why is the project late?',locale:'en'});assert.equal(cause.status,200);assert(!cause.data.citations.some(c=>['issue','daily_note'].includes(c.resource_type))); });
 await test('schema-extra-property-and-total-time-budget',async()=>{const {composeMetricAnswer}=await loadQa();const bundle=await metrics();let calls=0;const bad=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',generate:async()=>{calls++;return {text:JSON.stringify({summary:'Recorded.',claims:[],narratives:[],unexpected:true}),provider:'test',model:'test'};}});assert.equal(calls,2);assert.equal(bad.answer_source,'deterministic');const start=Date.now();const timeout=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',signal:AbortSignal.timeout(50),generate:()=>new Promise(()=>{})});assert.equal(timeout.provider_status,'BLOCKED');assert(Date.now()-start<1000);});
 await test('approved-vietnam-business-date-boundary',async()=>{const {businessDate}=await import(pathToFileURL(`${root}/backend/src/lib/metrics/calculate.js`));assert.equal(businessDate('2026-10-07T16:59:59Z'),'2026-10-07');assert.equal(businessDate('2026-10-07T17:00:00Z'),'2026-10-08');const {workingDays}=await import(pathToFileURL(`${root}/backend/src/lib/metrics/calculate.js`));assert.equal(workingDays('2026-10-05','2026-10-11',[1,2,3,4,5]),5);assert.equal(workingDays('2026-10-05','2026-10-11',[1,2,3,4,5],[{holiday_date:'2026-10-06'},{holiday_date:'2026-10-06'}]),4);assert.equal(workingDays('2026-10-05','2026-10-11',null),null);});
 const examples=[
 ['What is delayed?','delayed','delay_days'],['Hạng mục nào đang trễ?','delayed','delay_days'],['What is the critical path?','delayed','critical_path_items'],['Đường găng gồm gì?','delayed','critical_path_items'],
 ['Why is the project late?','causes','delay_days'],['Vì sao dự án chậm?','causes','delay_days'],['Why did rain delay work?','causes','issues_open'],['Nguyên nhân chậm tiến độ là gì?','causes','issues_open'],
 [`What changed since ${day(-7)}?`,'changes','changes_since_count'],[`Có gì thay đổi từ ${day(-7)}?`,'changes','changes_since_count'],['Weekly digest','weekly_digest','earned_progress_pct'],['Tổng hợp tuần này','weekly_digest','earned_progress_pct'],
 ['Status of each pillar','pillar_status','earned_progress_pct'],['Tình trạng bốn trụ cột','pillar_status','earned_progress_pct'],['Construction progress percent','pillar_status','earned_progress_pct'],['Tiến độ thi công bao nhiêu phần trăm?','pillar_status','earned_progress_pct'],
 ['What is the SPI?','pillar_status','spi'],['Chỉ số SPI là bao nhiêu?','pillar_status','spi'],['What is the CPI?','pillar_status','cpi'],['Chỉ số CPI hiện tại?','pillar_status','cpi'],
 ['Progress per working day','pillar_status','progress_rate_per_working_day'],['Tốc độ tiến độ mỗi ngày làm việc','pillar_status','progress_rate_per_working_day'],['Progress per week','pillar_status','progress_rate_per_week'],['Tốc độ tiến độ mỗi tuần','pillar_status','progress_rate_per_week'],
 ['Shop drawing approval backlog','pillar_status','shop_approval_backlog'],['Bản vẽ shop chờ duyệt','pillar_status','shop_approval_backlog'],['Material arrival status','pillar_status','materials_overdue'],['Tình trạng vật tư giao hàng','pillar_status','materials_overdue'],
 ['Payment status versus progress','pillar_status','payment_cash_vs_progress_pp'],['Thanh toán so với tiến độ','pillar_status','payment_cash_vs_progress_pp'],['Productivity and headcount recommendations','pillar_status','headcount_recommendation'],['Năng suất và khuyến nghị nhân lực','pillar_status','headcount_recommendation']];
 const expected=await q(oracle,[a,b,p,day(0),day(-7)]);
 const askQuestion=async(question,locale)=>{
  if(!process.argv.includes('--browser-live'))return api('/ai/ask',{project_id:p,question,locale,since:day(-7)});
  const browser=await chromium.launch();
  try{
   const page=await browser.newPage();
   await page.addInitScript(session=>{localStorage.setItem('pmo_token',session.token);localStorage.setItem('pmo_user',JSON.stringify(session.user));localStorage.setItem('pmo_lang','en');},login.data);
   await page.goto(`http://127.0.0.1:${port}/hq/assistant?project=${p}`,{waitUntil:'domcontentloaded'});
   await page.getByTestId('ai-question').fill(question);
   const responsePromise=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/ai/ask'&&r.request().method()==='POST',{timeout:45000});
   await page.getByTestId('ai-ask').click();
   const response=await responsePromise;const data=await response.json();
   await page.getByTestId('assistant-result-source').waitFor();
   mkdirSync('artifacts/role-workflows',{recursive:true});
   await page.screenshot({path:`artifacts/role-workflows/live-browser-${label}.png`,fullPage:true});
   writeFileSync(`artifacts/role-workflows/live-browser-${label}.json`,JSON.stringify({status:response.status(),answer_source:data.answer_source,model:data.model,request_id:response.headers()['x-request-id'],data},null,2));
   return {status:response.status(),data};
  }finally{await browser.close();}
 };
 const evaluateQuestion=async(i,[question,intent,key])=>{
  if(process.argv.includes('--live') && liveBlocked && !process.argv.includes('--resumable'))return {status:'BLOCKED',question,reason:liveBlocked,numeric_correct:null,citation_valid:null,fallback_correct:null};
  let r=await askQuestion(question,i%2?'vi':'en');if(process.argv.includes('--live')&&r.data.fallback_reason==='AI_TENANT_LIMIT'){console.log('Waiting for tenant admission window; limits are unchanged');await new Promise(resolve=>setTimeout(resolve,61000));r=await askQuestion(question,i%2?'vi':'en');}assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.intent,intent);assert(['mock','model','deterministic'].includes(r.data.answer_source));assert(r.data.structured_answer);const claim=r.data.structured_answer.claims.find(c=>c.metric_id.endsWith(`:${key}`));assert(claim,`missing ${key}`);const wanted=expected[0][key];if(wanted==null)assert.equal(claim.value,null);else if(Array.isArray(wanted))assert.deepEqual(claim.value,wanted);else near(claim.value,Number(wanted));assert(claim.source_ids.length);assert(claim.source_ids.every(id=>r.data.citations.some(c=>`${c.resource_type}:${c.resource_id}`===id)));
  if(intent==='causes')assert(r.data.citations.some(c=>['issue','daily_note'].includes(c.resource_type)));
  if(process.argv.includes('--live') && r.data.answer_source!=='model'){
   if(r.data.provider_status==='BLOCKED'){liveBlocked=r.data.fallback_reason || 'Provider blocked';return {status:'BLOCKED',question,reason:liveBlocked,numeric_correct:true,citation_valid:true,fallback_correct:r.data.fallback,answer_source:r.data.answer_source,latency_ms:r.data.latency_ms};}
   throw Error(`Live model output invalid: ${r.data.fallback_reason || 'No model answer'}`);
  }
  return {question,expected_key:key,expected:wanted,actual:claim.value,numeric_correct:true,citation_valid:true,fallback_correct:!r.data.fallback || r.data.answer_source==='deterministic',answer_source:r.data.answer_source,model:r.data.model,latency_ms:r.data.latency_ms};
 };
 if(process.argv.includes('--resumable')){
 const {runLiveEvaluation}=await import('../../scripts/lib/resumable-live-eval.mjs');
 const cases=examples.map((example,i)=>({id:`qa-eval-${String(i+1).padStart(2,'0')}`,i,example,expected:expected[0][example[2]]}));
 const report=await runLiveEvaluation(cases,{statePath:process.env.PHASE1_EVAL_STATE||'artifacts/phase2/live-current-state.json',attempt:async c=>{const r=await evaluateQuestion(c.i,c.example);return {status:'PASS',...r};},onProgress:r=>console.log(JSON.stringify(r))});
 for(const c of cases)results.push({id:c.id,...report.results[c.id]});
 writeFileSync(process.env.PHASE1_EVAL_REPORT||'artifacts/phase2/live-pass-rate.json',JSON.stringify(report,null,2));console.log(`Validated model answers: ${report.validated} of ${report.total}`);
 }else for(const [i,example] of examples.entries())await test(`qa-eval-${String(i+1).padStart(2,'0')}`,()=>evaluateQuestion(i,example));

 await test('invalid-json-retry-once-then-deterministic',async()=>{const {composeMetricAnswer}=await loadQa();const bundle=await metrics();let calls=0;const r=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',locale:'en',narratives:[],generate:async()=>{calls++;return{text:'not json',provider:'test',model:'test'};}});assert.equal(calls,2);assert.equal(r.answer_source,'deterministic');assert.equal(r.fallback,true);});
 await test('unsupported-figure-and-citation-rejected',async()=>{const {composeMetricAnswer,selectMetrics}=await loadQa();const bundle=await metrics();const claims=selectMetrics(bundle,'pillar_status','SPI').map(m=>({metric_id:m.id,value:999,source_ids:['issue:999999']}));const r=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',locale:'en',narratives:[],generate:async()=>({text:JSON.stringify({summary:'SPI is 999',claims,narratives:[]}),provider:'test',model:'test'})});assert.equal(r.answer_source,'deterministic');assert.doesNotMatch(r.answer,/999/);});
 await test('quota-fallback-labeled-and-bounded',async()=>{const {composeMetricAnswer}=await loadQa();const bundle=await metrics();let calls=0;const r=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',locale:'en',narratives:[],generate:async()=>{calls++;throw Object.assign(Error('quota'),{status:429,code:'AI_PROVIDER_QUOTA'});}});assert.equal(calls,1);assert.equal(r.answer_source,'deterministic');assert.equal(r.provider_status,'BLOCKED');assert.equal(r.fallback,true);});
 await test('digest-cache-and-change-invalidation',async()=>{if(process.argv.includes('--live') && liveBlocked)return {status:'SKIPPED',reason:'Blocked provider responses must not be cached; mock cache regression is authoritative'};const first=await api('/ai/ask',{project_id:p,question:'Weekly digest',locale:'en'});assert.equal(first.status,200);const second=await api('/ai/ask',{project_id:p,question:'Weekly digest',locale:'en'});assert.equal(second.data.cache_hit,true);await q('UPDATE construction_schedule_items SET progress_pct=0.6 WHERE id=$1',[a]);try{const third=await api('/ai/ask',{project_id:p,question:'Weekly digest',locale:'en'});assert.equal(third.data.cache_hit,false);}finally{await q('UPDATE construction_schedule_items SET progress_pct=0.5 WHERE id=$1',[a]);}});
 await test('metrics-and-qa-permission-scope',async()=>{const site=await api('/auth/login',{email:'site@hbg.com',password:'admin123'});const uid=site.data.user.id;await q('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[p,uid]);const m=await get(`/projects/${p}/metrics?section=full`,site.data.token);assert.equal(value(m,'payment_paid_amount'),null);assert(!m.project.metrics.find(x=>x.key==='payment_paid_amount').source_records.some(s=>s.resource_type==='payment'));});
 await test('dashboard-norm-and-assistant-browser',async()=>{
  const browser=await chromium.launch();try{const context=await browser.newContext();const session=(await api('/auth/login',{email:'admin@hbg.com',password:'admin123'})).data;await context.addInitScript(j=>{localStorage.setItem('pmo_token',j.token);localStorage.setItem('pmo_user',JSON.stringify(j.user));localStorage.setItem('pmo_lang','en');},session);const page=await context.newPage();await page.goto(`http://127.0.0.1:${port}/hq?project=${p}`);await page.getByTestId('dashboard-pillars').waitFor({timeout:5000});assert.match(await page.getByTestId('dashboard-pillars').innerText(),/43.75/);await page.screenshot({path:`artifacts/phase1/${label}-dashboard.png`,fullPage:true});await page.goto(`http://127.0.0.1:${port}/hq/manpower?project=${p}&tab=norms`);await page.getByTestId('manual-norm-table').waitFor({timeout:5000});await page.getByTestId('manual-norm-table').getByText('Synthetic trade',{exact:true}).first().waitFor({timeout:5000});assert.match(await page.getByTestId('manual-norm-table').innerText(),/Synthetic trade/);assert.equal(await page.getByTestId('manual-norm-table').locator('select').last().locator('option:checked').innerText(),session.user.full_name);await page.getByLabel('Trade',{exact:true}).fill('UI synthetic trade');await page.getByLabel('Output unit',{exact:true}).fill('m2');await page.getByLabel('Output per worker-day',{exact:true}).fill('3');await page.getByRole('button',{name:'Record new version',exact:true}).click();await page.getByTestId('manual-norm-table').getByText('UI synthetic trade',{exact:true}).waitFor();await page.screenshot({path:`artifacts/phase1/${label}-norms.png`,fullPage:true});await page.getByRole('button',{name:'VI',exact:true}).click();assert.match(await page.getByTestId('manual-norm-table').innerText(),/định mức|Định mức/);if(!process.argv.includes('--live')){await page.getByRole('button',{name:'EN',exact:true}).click();await page.goto(`http://127.0.0.1:${port}/hq/assistant?project=${p}`);await page.getByTestId('ai-question').fill('What is the SPI?');await page.getByTestId('ai-ask').click();await page.getByTestId('assistant-result-source').waitFor();assert.match(await page.getByTestId('assistant-result-source').innerText(),/Mock/);await page.route('**/api/ai/ask',async route=>{const response=await route.fetch();const answer=await response.json();await route.fulfill({json:{...answer,answer_source:'deterministic',fallback:true,fallback_reason:'SYNTHETIC_UI_OUTAGE'}});});await page.getByTestId('ai-ask').click();await page.getByTestId('answer-fallback').waitFor();assert.match(await page.getByTestId('assistant-result-source').innerText(),/Deterministic/);await page.getByRole('button',{name:'VI',exact:true}).click();assert.match(await page.getByTestId('assistant-result-source').innerText(),/Tính toán xác định/);await page.screenshot({path:`artifacts/phase1/${label}-assistant-fallback-vi.png`,fullPage:true});} }finally{await browser.close();}
 });
 if(process.env.PHASE1_LEGACY==='1')for(const suite of ['work-items-materials','cpm','ai-transport'])await test(`existing-${suite}`,async()=>{const child=spawn(process.execPath,[`tests/e2e/${suite}.mjs`],{cwd:root,env:{...env,BASE_URL:'http://127.0.0.1:3364',PGHOST:host,PGPORT:String(pgPort),PGUSER:owner,PGPASSWORD:password,PGDATABASE:name},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);const timeout=setTimeout(()=>child.kill('SIGTERM'),120000);const [code]=await once(child,'exit');clearTimeout(timeout);writeFileSync(`artifacts/phase1/existing-${suite}.log`,output);assert.equal(code,0,output);});
} finally {
 if(srv && srv.exitCode===null){srv.kill('SIGTERM');await once(srv,'exit');}
 if(db){if(process.argv.includes('--live'))telemetry=await q("SELECT provider,model,status,error,latency_ms,tokens_in,tokens_out,actual_cost_usd,request_id FROM ai_calls WHERE purpose='chat' ORDER BY id").catch(()=>[]);await db.end();}await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);await admin.end();
 mkdirSync('artifacts/phase1',{recursive:true});writeFileSync(`artifacts/phase1/${label}.json`,JSON.stringify({label,database:name,dataset:'SYNTHETIC_SCRATCH',mode:process.argv.includes('--live')?'live':'mock',live_routes:liveRoutes,telemetry,status:results.some(r=>r.status==='BLOCKED')?'BLOCKED':results.some(r=>r.status==='FAIL')?'FAIL':'PASS',results},null,2));
}
console.log(`${results.filter(x=>x.status==='PASS').length}/${results.length} PASS`);process.exitCode=results.some(x=>x.status==='FAIL')?1:results.some(x=>x.status==='BLOCKED')?2:0;
