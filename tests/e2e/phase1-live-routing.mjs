import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import vm from 'node:vm';
const root=resolve(process.argv.find(a=>a.startsWith('--root='))?.slice(7)||'.');
const label=process.argv.find(a=>a.startsWith('--label='))?.slice(8)||'after';
const results=[];
async function test(id,fn){try{await fn();results.push({id,status:'PASS'});}catch(e){results.push({id,status:'FAIL',error:e.message});}console.log(JSON.stringify(results.at(-1)));}
const {runChat,aiError}=await import(pathToFileURL(`${root}/backend/src/lib/ai/transport.js`));
await test('metric-routing-reserves-fallback-without-retrying-slow-primary',async()=>{
 const attempts=[];
 const candidates=['primary','fallback'].map(model=>({model,provider:'openrouter',adapter:{chat:async args=>{attempts.push({model,...args});if(model==='primary')throw aiError('timeout',504,'AI_TIMEOUT',{retryable:true});return {text:'valid'};}}}));
 const r=await runChat(candidates,{system:'s',user:'u',metricJson:true},{budgetMs:20000,retryDelayMs:0,preferFallbackOverRetry:true});
 assert.deepEqual(attempts.map(a=>a.model),['primary','fallback']);
 assert(attempts[0].timeoutMs>=13000&&attempts[0].timeoutMs<=14000);
 assert.equal(attempts[0].metricJson,true);assert.equal(r.attempts,2);
});
await test('metric-json-disables-only-optional-reasoning-and-uses-supported-json-mode',async()=>{
 // Exercise the actual adapter request, including against the old module that
 // has no options helper. Stub transport only; never send a provider request.
 const source=readFileSync(`${root}/backend/src/lib/ai/providers.js`,'utf8')
  .replace(/^import .*;$/gm,'').replace(/^export /gm,'');
 let body;
 const context=vm.createContext({process:{env:{}},postJson:async(_url,_headers,payload)=>{body=payload;return {choices:[{message:{content:'{}'}}]};}});
 vm.runInContext(`${source}\nglobalThis.testAdapter=adapters.openrouter;`,context);
 const request=async(capabilities,metricJson)=>{await context.testAdapter.chat({key:'synthetic',model:'synthetic:free',system:'s',user:'u',maxTokens:100,capabilities,metricJson});return JSON.parse(JSON.stringify(body));};
 const optional={supported_parameters:['reasoning','response_format'],reasoning:{mandatory:false}};
 const metric=await request(optional,true);
 assert.deepEqual(metric.reasoning,{enabled:false});
 assert.deepEqual(metric.response_format,{type:'json_object'});
 const mandatory=await request({...optional,reasoning:{mandatory:true}},true);
 assert.deepEqual(mandatory.reasoning,{effort:'low'});
 const unsupported=await request({supported_parameters:['reasoning']},true);
 assert.equal(unsupported.response_format,undefined);
 const generic=await request(optional,false);
 assert.deepEqual(generic.reasoning,{effort:'low'});assert.equal(generic.response_format,undefined);
 const none=await request({supported_parameters:[]},true);
 assert.equal(none.reasoning,undefined);assert.equal(none.response_format,undefined);
});
await test('numeric-prompts-exclude-irrelevant-narrative-excerpts',async()=>{
 const {composeMetricAnswer}=await import(pathToFileURL(`${root}/backend/src/lib/ai/metric-qa.js`));let sent;
 const metric={id:'project:1:spi',key:'spi',value:null,source_records:[{resource_type:'project',resource_id:1,project_id:1}]};
 const bundle={project:{metrics:[metric]},formula_version:'pmo.metrics.v1',as_of:new Date().toISOString(),manual_norm_url:'/hq/manpower?project=1&tab=norms'};
 const answer=await composeMetricAnswer({bundle,intent:'pillar_status',question:'SPI',locale:'en',narratives:[{resource_type:'daily_note',resource_id:1,source_id:'daily_note:1',text:'Unrelated synthetic narrative'}],generate:async args=>{sent=JSON.parse(args.user);return {text:JSON.stringify(sent.deterministic_answer),provider:'test',model:'test'};}});
 assert.equal(answer.answer_source,'model');assert.deepEqual(sent.narrative_records,[]);
});
mkdirSync('artifacts/phase1-diagnostics',{recursive:true});writeFileSync(`artifacts/phase1-diagnostics/routing-${label}.json`,JSON.stringify({root,results},null,2));
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
