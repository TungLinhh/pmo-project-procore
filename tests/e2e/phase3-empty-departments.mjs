import assert from 'node:assert/strict';
import {cpSync,mkdtempSync,symlinkSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {scratch} from './support/scratch.mjs';
const root=mkdtempSync('/tmp/pmo-department-message-'),results=[];
const label=process.argv.includes('--red')?'red':'green';let s,browser;
try{
 for(const name of ['backend/src','backend/scripts','backend/drizzle','frontend/src'])cpSync(resolve(name),`${root}/${name}`,{recursive:true});
 for(const name of ['backend/package.json','frontend/package.json','frontend/index.html','frontend/vite.config.js'])cpSync(resolve(name),`${root}/${name}`);
 symlinkSync(resolve('node_modules'),`${root}/node_modules`);
 execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:`${root}/frontend`,stdio:'pipe'});
 s=await scratch({root,fixture:true,port:3381,prefix:'department_message'});await s.start();
 const pid=(await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT' AND tenant_id=1")).rows[0].id;
 browser=await chromium.launch();const page=await browser.newPage();
 const login=await(await fetch('http://127.0.0.1:3381/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@hbg.com',password:'admin123'})})).json();assert(login.token);
 await page.addInitScript(token=>{localStorage.setItem('pmo_token',token);localStorage.setItem('pmo_lang','en');},login.token);
 for(const [locale,title,message] of [['en','By department','No activities are mapped to departments'],['vi','Theo bộ phận','Chưa có hạng mục nào được ánh xạ tới bộ phận']]){
  await page.goto(`http://127.0.0.1:3381/hq?project=${pid}`);await page.getByTestId('dashboard-more').locator(':scope > summary').click();await page.getByTestId('dashboard-metric-ledger').waitFor();await page.getByTestId('dashboard-metric-ledger').locator(':scope > summary').click();
  if(locale==='vi')await page.getByRole('button',{name:'VI',exact:true}).click();
  await page.getByTestId('dashboard-metric-ledger').getByText(title,{exact:true}).click();
  try{await page.getByText(message,{exact:true}).waitFor({timeout:3000});results.push({test:`empty-department-message-${locale}`,status:'PASS'});}catch(error){results.push({test:`empty-department-message-${locale}`,status:'FAIL',reason:error.message});}
 }
 const department=(await s.db.query("INSERT INTO departments(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-STEP0','Synthetic department') RETURNING id")).rows[0].id;
 const mapped=await s.db.query('UPDATE activity_metric_inputs SET department_id=$2 WHERE project_id=$1 AND schedule_item_id=(SELECT min(id) FROM construction_schedule_items WHERE project_id=$1)',[pid,department]);assert.equal(mapped.rowCount,1);
 await page.goto(`http://127.0.0.1:3381/hq?project=${pid}`);await page.getByTestId('dashboard-more').locator(':scope > summary').click();await page.getByTestId('dashboard-metric-ledger').waitFor();await page.getByTestId('dashboard-metric-ledger').locator(':scope > summary').click();await page.getByTestId('dashboard-metric-ledger').getByText('By department',{exact:true}).click();await page.getByText('Synthetic department',{exact:true}).waitFor();assert.equal(await page.getByTestId('department-unavailable').count(),0);results.push({test:'mapped-department-still-visible',status:'PASS'});
}finally{if(browser)await browser.close();if(s)await s.close();rmSync(root,{recursive:true,force:true});mkdirSync('artifacts/phase3',{recursive:true});writeFileSync(`artifacts/phase3/empty-departments-${label}.json`,JSON.stringify(results,null,2));for(const result of results)console.log(JSON.stringify(result));}
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
