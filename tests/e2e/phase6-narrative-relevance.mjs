import assert from 'node:assert/strict';
import {composeMetricAnswer} from '../../backend/src/lib/ai/metric-qa.js';
const narratives=Array.from({length:30},(_,i)=>({source_id:`issue:${i+1}`,resource_type:'issue',resource_id:i+1,project_id:1,text:i===29?'ZXYQVT Alpha valve delayed by rain':'Unrelated background issue'}));
const answer=await composeMetricAnswer({bundle:{project:{metrics:[]},formula_version:'pmo.metrics.v1',as_of:'2026-10-08T00:00:00Z'},intent:'causes',question:'Why is ZXYQVT Alpha valve delayed?',locale:'en',narratives,generate:async()=>{throw Object.assign(Error('Model off'),{code:'MODEL_OFF'});}});
assert(answer.citations.some(c=>c.resource_type==='issue'&&c.resource_id===30),'A relevant later source must survive the bounded narrative selection');
assert(answer.structured_answer.narratives.length<=12,'Prompt narrative bound retained');
console.log('PASS — late narrative relevance, citation, and prompt bound');
