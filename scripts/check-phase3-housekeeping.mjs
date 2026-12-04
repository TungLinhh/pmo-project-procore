import '../tests/tools/require-test-target.mjs';
// Step 0: browser reads only. Login/logout change session records, never project data.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
const activityOnly=process.argv.includes('--activity-only');
const base=process.env.BASE_URL,folder='artifacts/phase3';mkdirSync(folder,{recursive:true});
const browser=await chromium.launch();let token;const results=[];
async function check(name,fn){try{const detail=await fn();results.push({check:name,status:'PASS',...detail});console.log(JSON.stringify(results.at(-1)));}catch(error){results.push({check:name,status:'FAIL',error:error.message});console.log(JSON.stringify(results.at(-1)));throw error;}}
try{
 const context=await browser.newContext();await context.addInitScript(()=>localStorage.setItem('pmo_lang','en'));const page=await context.newPage();
 await check('local-readiness',async()=>{assert.equal((await fetch(base+'/api/ready')).status,200);});
 await check('login',async()=>{await page.goto(base+'/login');await page.locator('input[type=email]').fill(process.env.PMO_SMOKE_EMAIL||'admin@hbg.com');await page.locator('input[type=password]').fill(process.env.PMO_SMOKE_PASSWORD||'admin123');await page.locator('button[type=submit]').click();await page.waitForURL('**/hq');token=await page.evaluate(()=>localStorage.getItem('pmo_token'));assert(token);});
 const headers={Authorization:`Bearer ${token}`};const projectsResponse=await fetch(base+'/api/projects',{headers});assert.equal(projectsResponse.status,200);const projects=await projectsResponse.json();assert(projects.length);
 // Source: MetricsPanel.jsx:36-41. Expand each actual deployed details element.
 const project=projects[0].id;await page.goto(`${base}/hq?project=${project}`);const panel=page.getByTestId('deterministic-metrics');await panel.waitFor();
 async function expand(summary,section){const response=page.waitForResponse(r=>new URL(r.url()).searchParams.get('section')===section&&r.url().includes('/metrics'));await summary.click();const r=await response;assert.equal(r.status(),200);return r.json();}
 if(!activityOnly)await check('project-section',async()=>{const data=await expand(panel.getByText('All metrics',{exact:true}),'project');const metrics=data.project.metrics;assert(metrics.length>0);const section=panel.getByText('All metrics',{exact:true}).locator('..');await section.getByTestId('metric-value').first().waitFor();assert.equal(await section.getByTestId('metric-value').count(),metrics.length);return {project_id:project,metrics:metrics.length,recorded_or_derived_values:metrics.filter(m=>m.value!==null).length,unavailable:metrics.filter(m=>m.value===null).length};});
 if(!activityOnly)await check('department-section',async()=>{const data=await expand(panel.getByText('By department',{exact:true}),'departments');assert(data.rows.length>0,'No department rows returned');const section=panel.getByText('By department',{exact:true}).locator('..');const scope=section.getByTestId('metric-scope').first();await scope.waitFor();const detail=await expand(scope.locator(':scope > summary'),'department');assert(detail.item.metrics.length>0);await scope.getByTestId('metric-value').first().waitFor();assert.equal(await scope.getByTestId('metric-value').count(),detail.item.metrics.length);return {department_rows:data.rows.length,total:data.total,expanded_metrics:detail.item.metrics.length};});
 await check('activity-section',async()=>{const section=panel.getByTestId('metric-activities');const data=await expand(section.locator(':scope > summary'),'activities');assert(data.rows.length>0);const scope=section.getByTestId('metric-scope').first();await scope.waitFor();const detail=await expand(scope.locator(':scope > summary'),'activity');assert(detail.item.metrics.length>0);await scope.getByTestId('metric-value').first().waitFor();assert.equal(await scope.getByTestId('metric-value').count(),detail.item.metrics.length);return {activity_rows:data.rows.length,total:data.total,expanded_metrics:detail.item.metrics.length};});
}catch(e){process.exitCode=1;console.error(e.message);}
finally{
 if(token)await check('logout',async()=>{const r=await fetch(base+'/api/auth/logout',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:'{}'});assert.equal(r.status,200);}).catch(()=>{process.exitCode=1;});
 await browser.close();writeFileSync(`${folder}/${activityOnly?'activity-only':'housekeeping-dashboard'}.json`,JSON.stringify({captured_at:new Date().toISOString(),target:'DEPLOYED_LOCAL',business_writes:0,status:results.some(r=>r.status==='FAIL')?'FAIL':'PASS',results},null,2));
}
