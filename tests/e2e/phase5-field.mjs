import assert from 'node:assert/strict';import{cpSync,mkdtempSync,symlinkSync,rmSync,writeFileSync,mkdirSync}from'node:fs';import {resolve} from 'node:path';import {execFileSync} from 'node:child_process';import {chromium} from 'playwright';import {scratch} from './support/scratch.mjs';import {seedResumeProject} from './fixtures/phase4-project.mjs';
const root=mkdtempSync('/tmp/pmo-mapping-ui-'),results=[];let s,browser;
try{
 for(const name of ['backend/src','backend/scripts','backend/drizzle','frontend/src'])cpSync(resolve(name),`${root}/${name}`,{recursive:true});for(const name of ['backend/package.json','frontend/package.json','frontend/index.html','frontend/vite.config.js'])cpSync(resolve(name),`${root}/${name}`);symlinkSync(resolve('node_modules'),`${root}/node_modules`);execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:`${root}/frontend`,stdio:'pipe'});
 s=await scratch({root,port:3395,prefix:'phase5_field'});const {project:pid}=await seedResumeProject(s.db);await s.start();
 const base='http://127.0.0.1:3395';const login=await(await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@hbg.com',password:'admin123'})})).json();assert(login.token);
 browser=await chromium.launch();const page=await browser.newPage();await page.addInitScript(({token,user})=>{localStorage.setItem('pmo_token',token);localStorage.setItem('pmo_user',JSON.stringify(user));if(!localStorage.getItem('pmo_lang'))localStorage.setItem('pmo_lang','en');},{token:login.token,user:login.user});
 try{
 await page.setViewportSize({width:390,height:844});await page.goto(`${base}/field/issue?project=${pid}`);await page.getByTestId('field-issue-title').fill('SYNTHETIC phone issue');await page.getByTestId('field-issue-body').fill('Synthetic field evidence');await page.getByTestId('field-issue-save').click();await page.getByTestId('field-issue-saved').waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // T59: UI báo saved là chưa đủ — SQL phải có đúng project/title/body.
  const issueRows=(await s.db.query(`SELECT title,body,project_id FROM issues WHERE project_id=$1 AND title='SYNTHETIC phone issue'`,[pid])).rows;
  assert.equal(issueRows.length,1,'issue persisted exactly once');assert.equal(issueRows[0].body,'Synthetic field evidence');
  await page.goto(`${base}/field/daily-report?project=${pid}`);await page.getByTestId('daily-note').fill('SYNTHETIC phone report');assert(await page.getByTestId('daily-create').evaluate(el=>el.getBoundingClientRect().height>=44));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByTestId('daily-create').click();
  // T59: báo cáo phải persist đúng project + date (không chỉ nút bấm được).
  const todayStr=new Date().toISOString().slice(0,10);
  let repFound=false;
  for(let i=0;i<30&&!repFound;i++){await new Promise(r=>setTimeout(r,500));
    const list=await(await fetch(`${base}/api/projects/${pid}/daily-reports`,{headers:{Authorization:`Bearer ${login.token}`}})).json();
    repFound=(Array.isArray(list)?list:[]).some(x=>String(x.report_date).slice(0,10)===todayStr);}
  assert(repFound,'daily report visible via API after UI create');
  const repRows=(await s.db.query(`SELECT report_date::text d FROM daily_reports WHERE project_id=$1 AND report_date=CURRENT_DATE`,[pid])).rows;
  assert.equal(repRows.length,1,`daily report persisted for project+today (got ${repRows.length})`);
  results.push({test:'phone issue capture and daily report touch layout',status:'PASS'});
 }catch(e){results.push({test:'phone issue capture and daily report touch layout',status:'FAIL',reason:e.message});}
}finally{if(browser)await browser.close();if(s)await s.close();rmSync(root,{recursive:true,force:true});mkdirSync('artifacts/phase5',{recursive:true}),writeFileSync(`artifacts/phase5/field-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(results,null,2));results.forEach(r=>console.log(JSON.stringify(r)));}
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
