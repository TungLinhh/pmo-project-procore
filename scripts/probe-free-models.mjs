// Synthetic prompts only. Keys are read in-process and never written to evidence.
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import dotenv from 'dotenv';
const ablate=process.argv.includes('--ablate');const dir=process.env.PMO_PROBE_OUTPUT_DIR||'artifacts/phase6/models';mkdirSync(dir,{recursive:true});
let key=process.env.OPENROUTER_API_KEY;
for(const file of ['.env','backend/.env','deploy/single-machine/pmo.env'])if(!key&&existsSync(file))key=dotenv.parse(readFileSync(file)).OPENROUTER_API_KEY;
if(!key)throw Error('BLOCKED: configured OpenRouter key unavailable');
const realistic=JSON.parse(readFileSync('artifacts/phase1-diagnostics/realistic-prompt.json'));
const catalog=await (await fetch('https://openrouter.ai/api/v1/models',{signal:AbortSignal.timeout(10000)})).json();
const free=(catalog.data||[]).filter(m=>m.id.endsWith(':free')&&m.pricing&&Object.values(m.pricing).every(v=>Number(v)===0));
const wanted=['nvidia/nemotron-3.5-lightning:free','nvidia/nemotron-3-ultra-550b-a55b:free','liquid/lfm-2.5-2.6b:free','inclusionai/ling-3.0-flash-sante:free','google/gemma-4-26b-a4b-it:free'];
const models=(process.env.PMO_PROBE_MODELS?process.env.PMO_PROBE_MODELS.split(','):ablate?['nvidia/nemotron-3.5-lightning:free','inclusionai/ling-3.0-flash-sante:free','liquid/lfm-2.5-2.6b:free','thinkingmachines/inkling-small:free']:wanted).map(id=>free.find(m=>m.id===id)).filter(Boolean);
const results=[];let lastStart=0;
for(const model of models)for(const kind of (ablate?['realistic']:['minimal','realistic'])){
 // Diagnostic calls bypass application admission to isolate upstream latency.
 // Still serialize and pace to at most ten new requests/minute.
 const pause=6000-(Date.now()-lastStart);if(pause>0)await new Promise(r=>setTimeout(r,pause));
 const prompt=kind==='minimal'?{system:'Reply with JSON only.',user:'Return exactly {"ok":true}.',maxTokens:128}:realistic;
 const messages=[{role:'system',content:prompt.system},{role:'user',content:prompt.user}];
 const characters=prompt.system.length+prompt.user.length;
 const row={model:model.id,kind,context_length:model.context_length,prompt_characters:characters,prompt_tokens_estimate:Math.ceil(characters/4),token_estimate_method:'characters / 4; provider usage is authoritative',prompt_sha256:createHash('sha256').update(JSON.stringify(messages)).digest('hex'),max_tokens:kind==='minimal'?128:4096,timeout_ms:45000,reasoning:ablate&&!model.reasoning?.mandatory?'disabled':'low',json_mode:ablate&&model.supported_parameters?.includes('response_format'),time_to_headers_ms:null};
 const started=Date.now();lastStart=started;
 try{
  const response=await fetch('https://openrouter.ai/api/v1/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json','X-Title':'PMO synthetic timeout diagnostic'},body:JSON.stringify({model:model.id,messages,max_tokens:row.max_tokens,...(row.json_mode?{response_format:{type:'json_object'}}:{}),...(model.supported_parameters?.includes('reasoning')?{reasoning:row.reasoning==='disabled'?{enabled:false}:{effort:'low'}}:{})}),signal:AbortSignal.timeout(row.timeout_ms)});
  row.time_to_headers_ms=Date.now()-started;row.http_status=response.status;
  const body=await response.json();row.latency_ms=Date.now()-started;row.usage=body.usage||null;row.generation_id=body.id||null;
  row.finish_reason=body.choices?.[0]?.finish_reason;const content=body.choices?.[0]?.message?.content||'';
  row.content_characters=content.length;row.status=response.ok&&!body.error&&content?'ANSWER':'BLOCKED';
  row.error=body.error?{code:body.error.code,message:body.error.message}:null;
  if(content){try{const parsed=JSON.parse(content);row.json_valid=true;row.minimal_value_valid=kind==='minimal'?parsed.ok===true:null;row.answer=parsed;}catch{row.json_valid=false;row.answer_excerpt=content.slice(0,1000);}}
 }catch(e){row.latency_ms=Date.now()-started;row.status='BLOCKED';row.error={code:e.name,message:e.message};}
 results.push(row);console.log(JSON.stringify(row));writeFileSync(`${dir}/${ablate?'ablations':'probes'}.json`,JSON.stringify({captured_at:new Date().toISOString(),dataset:'SYNTHETIC_SCRATCH_PROMPTS',admission:'Direct serialized diagnostic; application admission deliberately excluded; paced <=10/min',results},null,2));
}
