import assert from 'node:assert/strict';import{writeFileSync,mkdirSync}from'node:fs';
process.env.NODE_ENV='test';
const results=[];let compose;
try{({explainPlanner:compose}=await import('../../backend/src/lib/schedule-planner/explain.js'));}catch{}
const result={plan:{status:'FEASIBLE',after:{finish_date:'2026-01-10'},finish_shift:{working_days:3}},options:[{type:'ACCEPT_DELAY',status:'AVAILABLE'}]};
const valid={rationale:'Reviewed finish is 2026-01-10; shift is 3.',option_ranking:['ACCEPT_DELAY'],notice_vi:'Dự thảo để phê duyệt.',notice_en:'Draft for approval.'};
for(const [name,run] of [
 ['valid',async()=>{const r=await compose({result,generate:async()=>({text:JSON.stringify(valid),provider:'mock'})});assert.equal(r.answer_source,'mock');assert.deepEqual(r.explanation,valid);}],
 ['invented number rejected',async()=>{let n=0;const r=await compose({result,generate:async()=>{n++;return {text:JSON.stringify({...valid,rationale:'Cost 99999'})};}});assert.equal(n,2);assert.equal(r.answer_source,'deterministic');assert(r.fallback);}],
 ['bad JSON retry then fallback',async()=>{let n=0;const r=await compose({result,generate:async()=>{n++;return {text:'bad JSON'};}});assert.equal(n,2);assert.equal(r.answer_source,'deterministic');}],
 ['timeout bounded fallback',async()=>{const r=await compose({result,budgetMs:50,generate:()=>new Promise(()=>{})});assert.equal(r.answer_source,'deterministic');assert.equal(r.fallback_reason,'AI_TIMEOUT');assert(r.latency_ms<1000);}],
 ['model off no invocation',async()=>{let n=0;const r=await compose({result,modelOff:true,generate:async()=>{n++;}});assert.equal(n,0);assert.equal(r.answer_source,'deterministic');}],
 ['invented date rejected',async()=>{const r=await compose({result,generate:async()=>({text:JSON.stringify({...valid,notice_en:'Finish 2099-12-31'})})});assert.equal(r.answer_source,'deterministic');}],
]){try{assert(compose,'Explain module not implemented');await run();results.push({test:name,status:'PASS'});}catch(e){results.push({test:name,status:'FAIL',reason:e.message});}}
mkdirSync('artifacts/phase3',{recursive:true}),writeFileSync(`artifacts/phase3/explain-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(results,null,2));results.forEach(r=>console.log(JSON.stringify(r)));process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
