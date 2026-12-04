// Exactly one free-model completion using synthetic evidence. No local business data.
import {readFileSync,existsSync,writeFileSync} from 'node:fs';import dotenv from 'dotenv';
process.env.NODE_ENV='test';const {explainPlanner}=await import('../backend/src/lib/schedule-planner/explain.js');
let key=process.env.OPENROUTER_API_KEY;for(const f of ['.env','backend/.env','deploy/single-machine/pmo.env'])if(!key&&existsSync(f))key=dotenv.parse(readFileSync(f)).OPENROUTER_API_KEY;
const receipt={at:new Date().toISOString(),dataset:'SYNTHETIC',calls:0,status:'BLOCKED'};
try{
 if(!key)throw Error('OpenRouter key unavailable');
 const catalog=await(await fetch('https://openrouter.ai/api/v1/models',{signal:AbortSignal.timeout(10000)})).json();
 const model=catalog.data.find(m=>m.id==='nvidia/nemotron-3.5-lightning:free'&&m.pricing&&Object.values(m.pricing).every(v=>Number(v)===0));if(!model)throw Error('Verified free model unavailable');receipt.model=model.id;
 const r=await explainPlanner({result:{plan:{status:'FEASIBLE',after:{finish_date:'2026-01-10'},finish_shift:{working_days:3}},options:[{type:'ACCEPT_DELAY',status:'AVAILABLE'}]},budgetMs:15000,generate:async args=>{
  if(receipt.calls)throw Error('Single live call budget exhausted');receipt.calls++;
  const response=await fetch('https://openrouter.ai/api/v1/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({model:model.id,messages:[{role:'system',content:args.system},{role:'user',content:args.user}],max_tokens:1400,...(model.supported_parameters?.includes('reasoning')?{reasoning:{enabled:false}}:{})}),signal:args.signal});receipt.http_status=response.status;const body=await response.json();receipt.usage=body.usage;if(!response.ok)throw Object.assign(Error(body.error?.message||`HTTP ${response.status}`),{status:response.status});return {text:body.choices?.[0]?.message?.content||'',provider:'openrouter',model:model.id};
 }});Object.assign(receipt,r,{status:r.answer_source==='model'&&!r.fallback?'PASS':'BLOCKED'});
}catch(e){receipt.cause=e.message;}
writeFileSync(process.argv.find(arg=>arg.startsWith('--output='))?.slice(9)||'artifacts/phase3/explain-live.json',JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
