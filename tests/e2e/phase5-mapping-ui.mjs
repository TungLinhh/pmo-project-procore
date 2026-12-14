import assert from 'node:assert/strict';import{cpSync,mkdtempSync,symlinkSync,rmSync,writeFileSync,mkdirSync}from'node:fs';import {resolve} from 'node:path';import {execFileSync} from 'node:child_process';import {chromium} from 'playwright';import {scratch} from './support/scratch.mjs';import {seedResumeProject} from './fixtures/phase4-project.mjs';
const root=mkdtempSync('/tmp/pmo-mapping-ui-'),results=[];let s,browser;
try{
 for(const name of ['backend/src','backend/scripts','backend/drizzle','frontend/src'])cpSync(resolve(name),`${root}/${name}`,{recursive:true});for(const name of ['backend/package.json','frontend/package.json','frontend/index.html','frontend/vite.config.js'])cpSync(resolve(name),`${root}/${name}`);symlinkSync(resolve('node_modules'),`${root}/node_modules`);execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd:`${root}/frontend`,stdio:'pipe'});
 s=await scratch({root,port:3392,prefix:'phase5_ui'});const {project:pid}=await seedResumeProject(s.db);await s.start();
 const base='http://127.0.0.1:3392';const login=await(await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@hbg.com',password:'admin123'})})).json();assert(login.token);
 browser=await chromium.launch();const page=await browser.newPage();await page.addInitScript(({token,user})=>{localStorage.setItem('pmo_token',token);localStorage.setItem('pmo_user',JSON.stringify(user));if(!localStorage.getItem('pmo_lang'))localStorage.setItem('pmo_lang','en');},{token:login.token,user:login.user});
 try{
 await page.goto(`${base}/hq/data-readiness?project=${pid}`);await page.getByTestId('data-readiness-screen').waitFor({timeout:5000});
 // UploadWizard: chọn file mới phải reset doc type/zone của file trước.
 const xlsx={name:'first.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('x')};
 await page.getByRole('button',{name:'Import corrections through upload wizard'}).click();
 await page.locator('#wizard-file-input').setInputFiles(xlsx);
 await page.getByRole('button',{name:'Upload →'}).click();
 await page.getByTestId('doc-type-select').waitFor();
 const zoneSelect=page.locator('.wizard-step-content select').nth(1);
 await page.waitForFunction(()=>document.querySelectorAll('.wizard-step-content select')[0]?.options.length>1);
 await zoneSelect.selectOption({index:1});
 await page.getByTestId('doc-type-select').selectOption('shop_drawing');
 assert.equal(await zoneSelect.inputValue(),'1','zone selected before switching files');
 assert.equal(await page.getByTestId('doc-type-select').inputValue(),'shop_drawing','doc type selected before switching files');
 await page.getByRole('button',{name:'← Back'}).click();
 await page.locator('#wizard-file-input').setInputFiles({...xlsx,name:'second.xlsx'});
 await page.getByRole('button',{name:'Upload →'}).click();
 await page.getByTestId('doc-type-select').waitFor();
 assert.equal(await page.getByTestId('doc-type-select').inputValue(),'','new file resets the doc type');
 assert.equal(await zoneSelect.inputValue(),'','new file resets the zone: '+JSON.stringify(await page.locator('.wizard-step-content select').evaluateAll(nodes=>nodes.map(n=>({value:n.value,options:[...n.options].map(o=>o.value)})))));
 await page.locator('.wizard-modal').getByRole('button',{name:'Close'}).click();
 await page.getByTestId('mapping-csv').fill('activity_code,department\nUNKNOWN,UNKNOWN\n');await page.getByTestId('mapping-preview').click();await page.getByTestId('mapping-rows').getByText('UNKNOWN_ACTIVITY', {exact:false}).waitFor();assert(await page.getByTestId('mapping-approve').isDisabled());await page.getByRole('heading',{name:'Department mapping',exact:true,level:1}).waitFor();await page.evaluate(()=>localStorage.setItem('pmo_lang','vi'));await page.reload();await page.getByRole('heading',{name:'Ánh xạ phòng ban',exact:true,level:1}).waitFor();results.push({test:'mapping browser preview errors and VI/EN',status:'PASS'});
 }catch(e){results.push({test:'mapping browser preview errors and VI/EN',status:'FAIL',reason:e.message});}
}finally{if(browser)await browser.close();if(s)await s.close();rmSync(root,{recursive:true,force:true});mkdirSync('artifacts/phase5',{recursive:true}),writeFileSync(`artifacts/phase5/ui-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(results,null,2));results.forEach(r=>console.log(JSON.stringify(r)));}
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
