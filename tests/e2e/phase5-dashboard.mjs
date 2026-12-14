import assert from 'node:assert/strict';import{cpSync,mkdtempSync,symlinkSync,rmSync,writeFileSync,mkdirSync}from'node:fs';import {resolve} from 'node:path';import {execFileSync} from 'node:child_process';import {chromium} from 'playwright';import {scratch} from './support/scratch.mjs';import {seedResumeProject} from './fixtures/phase4-project.mjs';
const root=mkdtempSync('/tmp/pmo-mapping-ui-'),results=[];let s,browser;
try{
 for(const name of ['backend/src','backend/scripts','backend/drizzle','frontend/src'])cpSync(resolve(name),`${root}/${name}`,{recursive:true});for(const name of ['backend/package.json','frontend/package.json','frontend/index.html','frontend/vite.config.js'])cpSync(resolve(name),`${root}/${name}`);symlinkSync(resolve('node_modules'),`${root}/node_modules`);execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:`${root}/frontend`,stdio:'pipe'});
 s=await scratch({root,port:3394,prefix:'phase5_dashboard'});const {project:pid}=await seedResumeProject(s.db);await s.start();
 const base='http://127.0.0.1:3394';const login=await(await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@hbg.com',password:'admin123'})})).json();assert(login.token);
 browser=await chromium.launch();const page=await browser.newPage();await page.addInitScript(({token,user})=>{localStorage.setItem('pmo_token',token);localStorage.setItem('pmo_user',JSON.stringify(user));if(!localStorage.getItem('pmo_lang'))localStorage.setItem('pmo_lang','en');},{token:login.token,user:login.user});
 try{
 await page.goto(`${base}/hq?project=${pid}`);await page.getByTestId('executive-dashboard').waitFor({timeout:5000});assert.equal(await page.getByTestId('pillar-card').count(),4);
 const badges=await page.locator('[data-testid=pillar-card] .source-badge').all();assert.equal(badges.length,4,'mỗi trụ cột một nhãn nguồn nhìn thấy');
 for(const badge of badges){assert(await badge.isVisible(),'Hidden source label fails');assert((await badge.innerText()).trim().length>0,'nhãn nguồn rỗng');}
 const enBadges=await page.locator('[data-testid=pillar-card] .source-badge').evaluateAll(es=>es.map(e=>e.textContent.trim()));
 const domOrder=await page.locator('[data-testid=pillar-card]').evaluateAll(es=>es.map(e=>e.dataset.pillar));
 assert.deepEqual(domOrder,['construction','shop_drawings','materials','payments'],'reordered DOM fails despite correct API');
 const metricsApi=await(await fetch(`${base}/api/projects/${pid}/metrics?section=project`,{headers:{Authorization:`Bearer ${login.token}`}})).json();
 for(const pillar of domOrder)assert((metricsApi.project?.metrics||[]).some(m=>m.pillar===pillar),`dataset invariant ${pillar}: DOM có mà API thiếu`);await page.getByTestId('dashboard-more').locator(':scope > summary').click();await page.getByTestId('executive-digest').locator('summary').click();await page.locator('[data-testid=digest-source][data-answer-source=deterministic]').waitFor();await page.getByTestId('timeline-empty').waitFor();
 await s.db.query(`INSERT INTO planner_drafts(tenant_id,project_id,created_by,idempotency_key,request_hash,fingerprint,status,request,result,reason) VALUES(1,${pid},${login.user.id},'phase5-timeline','h','f','DRAFT','{}','{}','Synthetic timeline event')`);
 await page.reload();await page.getByTestId('executive-dashboard').waitFor({timeout:5000});
 await page.getByTestId('dashboard-more').locator(':scope > summary').click();await page.getByTestId('view-history').click();
 await page.getByTestId('executive-timeline').locator('summary').click();
 await page.getByTestId('executive-timeline').getByRole('cell',{name:'Synthetic timeline event'}).waitFor();await page.evaluate(()=>localStorage.setItem('pmo_lang','vi'));await page.reload();await page.getByTestId('pillar-card').first().locator('.source-badge').waitFor();
 const viBadges=await page.locator('[data-testid=pillar-card] .source-badge').evaluateAll(es=>es.map(e=>e.textContent.trim()));
 assert(viBadges.every(t=>t.length>0),'nhãn nguồn VI rỗng');assert(JSON.stringify(viBadges)!==JSON.stringify(enBadges),`VI/EN nhãn nguồn phải khác nhau (EN ${JSON.stringify(enBadges)} vs VI ${JSON.stringify(viBadges)})`);await page.getByTestId('dashboard-more').locator(':scope > summary').click();await page.getByTestId('executive-dashboard').getByRole('heading',{name:'Tổng hợp tuần',exact:true}).waitFor();results.push({test:'dashboard four pillars lazy digest fallback timeline VI/EN',status:'PASS'});
 }catch(e){results.push({test:'dashboard four pillars lazy digest fallback timeline VI/EN',status:'FAIL',reason:e.message});}
}finally{if(browser)await browser.close();if(s)await s.close();rmSync(root,{recursive:true,force:true});mkdirSync('artifacts/phase5',{recursive:true}),writeFileSync(`artifacts/phase5/dashboard-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(results,null,2));results.forEach(r=>console.log(JSON.stringify(r)));}
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
