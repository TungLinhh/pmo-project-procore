// Replay saved provider outputs through the production numeric/citation boundary.
// No provider calls and no database reads.
import {readFileSync,writeFileSync} from 'node:fs';
import {validateMetricEvidence} from '../backend/src/lib/ai/metric-qa.js';
const dir='artifacts/phase1-diagnostics';
const prompt=JSON.parse(JSON.parse(readFileSync(`${dir}/realistic-prompt.json`)).user);
const selected=prompt.deterministic_answer.claims.map(c=>({id:c.metric_id,value:c.value,source_records:c.source_ids.map(s=>{const at=s.lastIndexOf(':');return {resource_type:s.slice(0,at),resource_id:s.slice(at+1)};})}));
const validation=[];
for(const file of ['probes','ablations'])for(const row of JSON.parse(readFileSync(`${dir}/${file}.json`)).results.filter(r=>r.kind==='realistic')){
 let status=row.status==='BLOCKED'?'BLOCKED':'INVALID_OUTPUT',error=row.error?.message;
 if(row.answer)try{validateMetricEvidence(row.answer,selected,prompt.narrative_records);status='VALIDATED_MODEL_ANSWER';error=null;}catch(e){error=e.message;}
 validation.push({file,model:row.model,reasoning:row.reasoning,json_mode:row.json_mode,latency_ms:row.latency_ms,prompt_tokens:row.usage?.prompt_tokens,reasoning_tokens:row.usage?.completion_tokens_details?.reasoning_tokens,status,error});
}
writeFileSync(`${dir}/probe-validation.json`,JSON.stringify(validation,null,2));
const live=JSON.parse(readFileSync('artifacts/phase1/live-final.json'));
const qa=live.results.filter(r=>r.id.startsWith('qa-eval-'));
const summary={status:live.status,questions:qa.length,validated_model_answers:qa.filter(r=>r.status==='PASS'&&r.answer_source==='model'&&r.numeric_correct&&r.citation_valid).length,blocked:qa.filter(r=>r.status==='BLOCKED').length,unattempted:qa.filter(r=>r.numeric_correct===null).length,counts:live.results.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{})};
writeFileSync(`${dir}/live-summary.json`,JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
