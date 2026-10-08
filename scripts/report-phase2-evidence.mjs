// Compare scratch regression evidence; never count a fallback as a live model pass.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const dir='artifacts/phase2';const pairs=[];
for(const name of ['dashboard','history','upgrade','live-runner']){
 const before=read(`${dir}/${name}-before.json`),after=read(`${dir}/${name}-${name==='dashboard'?'final':'after'}.json`);
 const rows=x=>Array.isArray(x)?x:x.results;
 const old=new Map(rows(before).map(r=>[r.id,r]));
 if(name==='history'){const mutation=read(`${dir}/history-citation-before.json`).find(r=>r.id==='activity-change-citations-exclude-unrelated-project-events');assert.equal(mutation?.status,'FAIL');old.set(mutation.id,mutation);}
 for(const r of rows(after)){assert.equal(old.get(r.id)?.status,'FAIL',`Missing red proof: ${r.id}`);assert.equal(r.status,'PASS',`Not green: ${r.id}`);pairs.push({suite:name,id:r.id,before:'FAIL',after:'PASS'});}
}
const perf0=read(`${dir}/dashboard-before.json`).detail,perf1=read(`${dir}/dashboard-final.json`).detail;
const live=read(`${dir}/live-pass-rate.json`),answers=Object.values(live.results);
const valid=answers.filter(r=>r.status==='PASS'&&r.answer_source==='model'&&r.numeric_correct===true&&r.citation_valid===true);
assert.equal(valid.length,live.validated);assert.equal(answers.length,32);
const first=read(`${dir}/first-current-live-pass-rate.json`),state=read(`${dir}/live-current-state.json`),firstState=read(`${dir}/first-current-live-current-state.json`);
assert.equal(state.signature,firstState.signature,'Resume must use the same SQL oracle');
for(const [id,result] of Object.entries(first.results))if(result.status==='PASS')assert.deepEqual(live.results[id],result,`Validated answer was repeated/changed: ${id}`);
const resumed=live.attempts.slice(first.attempts.length);
assert.equal(resumed.length,1,'Expected the one failed live case to be retried');
assert.equal(resumed[0].id,'qa-eval-08');assert.equal(resumed[0].status,'PASS');
const previous={};for(const phase of ['phase0','phase1']){const r=read(`artifacts/${phase}/after.json`);assert.match(r.database,/^pmo_phase[01]_\d+_\d+$/);assert(r.results.every(x=>x.status==='PASS'));previous[phase]={status:'PASS',groups:r.results.length,database:r.database};}
const median=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
const report={status:'PASS',deployment:'NOT_DEPLOYED',next_phase:'NOT_STARTED',paired_regressions:pairs.length,pairs,previous,
 performance:{dataset:perf1.dataset,activities:perf1.activities,before_visible_ms:perf0.visible_ms,after_visible_ms:perf1.visible_ms,improvement_pct:100*(1-perf1.visible_ms/perf0.visible_ms),before_api_median_ms:median(perf0.api.map(x=>x.ms)),after_api_median_ms:median(perf1.api.map(x=>x.ms)),before_bytes:perf0.api[0].bytes,after_bytes:perf1.api[0].bytes,before_dom:perf0.metric_dom_nodes,after_dom:perf1.metric_dom_nodes},
 live:{status:valid.length===32?'PASS':'PARTIAL',validated:valid.length,total:32,causes:live.causes,attempts:live.attempts.length,first_pass:{validated:first.validated,total:first.total,causes:first.causes},resumed_cases:resumed.map(r=>r.id),oracle_version:'Final Phase 2 history-aware SQL fixture; changed fixtures require a new state file'},coverage:read(`${dir}/completeness-after.json`)};
writeFileSync(`${dir}/evidence-report.json`,JSON.stringify(report,null,2));
writeFileSync(`${dir}/regression-matrix.md`,'# Phase 2 regression evidence\n\n| Suite | Regression | Old source | Fixed source |\n| --- | --- | --- | --- |\n'+pairs.map(r=>`| ${r.suite} | ${r.id} | FAIL | PASS |`).join('\n')+'\n');
console.log(JSON.stringify({paired_regressions:pairs.length,previous,performance:report.performance,live:report.live},null,2));
