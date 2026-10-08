// Step 1: read-only page survey against an explicitly isolated demo server.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const base=process.env.BASE_URL;assert(base&&new URL(base).port==='3451','Explicit isolated baseline server required');
const output='artifacts/ui/before';mkdirSync(output,{recursive:true});
const source=readFileSync('frontend/src/components/HqShell.jsx','utf8');
const routes=[...new Set([...source.matchAll(/to:'(\/hq[^']*)'/g)].map(x=>x[1]))];
const b=await chromium.launch();const c=await b.newContext();const rows=[];
try{const r=await c.request.post(base+'/api/auth/login',{data:{email:'admin@hbg.com',password:'admin123'}});const j=await r.json();assert(j.token);await c.addInitScript(j=>{localStorage.setItem('pmo_token',j.token);localStorage.setItem('pmo_user',JSON.stringify(j.user));localStorage.setItem('pmo_lang','vi');},j);const p=await c.newPage();
for(const width of [1440,390]){await p.setViewportSize({width,height:900});for(const route of routes){await p.goto(base+route+'?project=1');await p.waitForLoadState('networkidle');const name=route.replaceAll('/','_')+'-'+width+'.png';await p.screenshot({path:output+'/'+name,fullPage:true});rows.push({route,width,image:name,title:await p.locator('h1').allTextContents(),overflow:await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),alerts:await p.getByRole('alert').allTextContents()});console.log(width,route);}}
assert.equal(rows.length,routes.length*2);writeFileSync(output+'/inventory.json',JSON.stringify({status:'PASS',scope:'ISOLATED_DEMO_SNAPSHOT',routes:routes.length,rows},null,2));
}finally{await b.close();}
