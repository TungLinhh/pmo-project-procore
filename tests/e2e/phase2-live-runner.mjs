import assert from 'node:assert/strict';import {resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
const root=resolve(process.argv.find(a=>a.startsWith('--root='))?.slice(7)||'.'),label=process.argv.find(a=>a.startsWith('--label='))?.slice(8)||'after';const results=[];
for(const id of ['rate-limit-continues-and-resume-skips-validated','unverified-results-cannot-pass','changed-oracle-cannot-resume','dead-runner-lock-is-recoverable']){
 const dir=mkdtempSync('/tmp/pmo-live-runner-');try{
 const {runLiveEvaluation}=await import(pathToFileURL(`${root}/scripts/lib/resumable-live-eval.mjs`));let clock=0;const sleeps=[],calls=[];const valid={status:'PASS',answer_source:'model',numeric_correct:true,citation_valid:true};
 const opts={statePath:dir+'/state.json',intervalMs:15000,backoffMs:65000,maxRetries:0,now:()=>clock,sleep:async ms=>{sleeps.push(ms);clock+=ms;},attempt:async c=>{calls.push(c.id);return c.id==='a'?{status:'BLOCKED',reason:'AI_RATE_LIMITED'}:valid;}};const cases=[{id:'a',expected:2},{id:'b',expected:3}];
 if(id.startsWith('rate-limit')){let r=await runLiveEvaluation(cases,opts);assert.deepEqual(calls,['a','b']);assert.equal(r.validated,1);assert(clock>=65000);calls.length=0;r=await runLiveEvaluation(cases,{...opts,attempt:async c=>{calls.push(c.id);return valid;}});assert.deepEqual(calls,['a']);assert.equal(r.validated,2);assert(sleeps.every(x=>x<=15000));}
 else if(id.startsWith('unverified')){const r=await runLiveEvaluation(cases,{...opts,attempt:async()=>({...valid,answer_source:'deterministic'})});assert.equal(r.validated,0);assert.equal(r.causes.UNVERIFIED_MODEL_ANSWER,2);}
 else if(id.startsWith('dead-runner')){writeFileSync(opts.statePath+'.lock',JSON.stringify({pid:2147483647}));const r=await runLiveEvaluation(cases,opts);assert.equal(r.validated,1);}
 else{await runLiveEvaluation(cases,opts);await assert.rejects(()=>runLiveEvaluation([{id:'a',expected:999}],opts),/oracle changed/);}
 results.push({id,status:'PASS'});
 }catch(e){results.push({id,status:'FAIL',error:e.message});}finally{rmSync(dir,{recursive:true,force:true});}
}
mkdirSync('artifacts/phase2',{recursive:true});writeFileSync(`artifacts/phase2/live-runner-${label}.json`,JSON.stringify(results,null,2));console.log(JSON.stringify(results));process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
