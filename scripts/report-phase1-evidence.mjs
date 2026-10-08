// Rerunnable comparison of scratch-only regressions and SQL-oracle Q&A results.
import assert from 'node:assert/strict';
import { readFileSync,writeFileSync } from 'node:fs';
const read=name=>JSON.parse(readFileSync(`artifacts/phase1/${name}.json`,'utf8'));
const before=read('before'),after=read('after'),live=read('live');
for(const run of [before,after,live]){
 assert.match(run.database,/^pmo_phase1_\d+_\d+$/);
 assert.equal(run.dataset,'SYNTHETIC_SCRATCH');
}
const current=new Map(after.results.map(r=>[r.id,r]));
const pairs=before.results.map(old=>{
 const next=current.get(old.id);assert(next,`Missing after result: ${old.id}`);
 assert.equal(old.status,'FAIL',`No red proof: ${old.id}`);
 assert.equal(next.status,'PASS',`Regression not fixed: ${old.id}`);
 return {id:old.id,before:old.status,after:next.status};
});
function score(run){
 const rows=run.results.filter(r=>r.id.startsWith('qa-eval-'));
 assert(rows.length>=30);
 return {status:rows.every(r=>r.status==='PASS')?'PASS':rows.some(r=>r.status==='FAIL')?'FAIL':'BLOCKED',
  questions:rows.length,passed:rows.filter(r=>r.status==='PASS').length,
  blocked:rows.filter(r=>r.status==='BLOCKED').length,
  numeric_correct:rows.filter(r=>r.numeric_correct===true).length,
  citation_valid:rows.filter(r=>r.citation_valid===true).length,
  fallback_correct:rows.filter(r=>r.fallback_correct===true).length,
  model_answers:rows.filter(r=>r.answer_source==='model'&&r.status==='PASS').length,
  unobserved:rows.filter(r=>r.numeric_correct==null).length};
}
const report={paired_regressions:pairs.length,mock:score(after),live:score(live),
 existing_suites:after.results.filter(r=>r.id.startsWith('existing-')),
 live_routes:live.live_routes,provider_attempts:live.telemetry};
writeFileSync('artifacts/phase1/evaluation-summary.json',JSON.stringify(report,null,2)+'\n');
writeFileSync('artifacts/phase1/regression-matrix.md',[
 '# Phase 1 scratch regression evidence','',
 'Synthetic fixtures only. Before is the preserved completed Phase 0 tree; after is the Phase 1 tree. Each row links by stable regression ID to the JSON run artifacts.','',
 '| Regression | Before | After |','| --- | --- | --- |',
 ...pairs.map(p=>`| ${p.id} | ${p.before} | ${p.after} |`),'',
 `Mock SQL-oracle evaluation: ${report.mock.passed}/${report.mock.questions} PASS.`,
 `Live evaluation: ${report.live.status}; ${report.live.model_answers} verified model answers, ${report.live.blocked} blocked questions, ${report.live.unobserved} unobserved questions.`,
 'A correct deterministic fallback is scored separately and never establishes a live-model pass.',''
].join('\n'));
console.log(JSON.stringify(report,null,2));
process.exitCode=report.mock.status==='PASS'&&report.existing_suites.every(r=>r.status==='PASS')?0:1;
