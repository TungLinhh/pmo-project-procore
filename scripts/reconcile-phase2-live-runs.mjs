import {createHash} from 'node:crypto';
// Inventory retained provider evaluations. Unattempted cases are never counted as failures/fallbacks.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const zone='Asia/Ho_Chi_Minh';
const local=d=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short',timeStyle:'medium'}).format(new Date(d));
const runs=[];
for(const [id,file] of [['P1-initial','artifacts/phase1/live.json'],['P1-diagnostic-rerun','artifacts/phase1/live-rerun.json'],['P1-diagnostic-final','artifacts/phase1/live-final.json']]){
 const r=read(file),q=r.results.filter(x=>x.id.startsWith('qa-eval-')),observed=q.filter(x=>x.numeric_correct!=null);
 const fallback=observed.filter(x=>x.answer_source==='deterministic'||(x.status==='BLOCKED'&&x.fallback_correct===true));
 runs.push({id,date:local(Number(r.database.split('_').at(-1))),date_basis:'scratch DB creation timestamp',code_version:'NOT_RECORDED: Phase 1 at this checkpoint; no full commit/tree hash retained',validated:observed.filter(x=>x.status==='PASS'&&x.answer_source==='model').length,fallbacks:fallback.length,unattempted:q.length-observed.length,causes:observed.filter(x=>x.status!=='PASS').map(x=>x.reason||x.error),source:file});
}
for(const [id,file,state,code] of [
 ['P2-prehistory','artifacts/phase2/prehistory-live-pass-rate.json','artifacts/phase2/prehistory-live-eval-state.json','NOT_RECORDED: Phase 1 plus dashboard/cache fixes; before journal-based history oracle'],
 ['P2-history-first','artifacts/phase2/first-current-live-pass-rate.json','artifacts/phase2/first-current-live-current-state.json','Partial source SHA256 manifest: artifacts/phase2/live-current-manifest.json; final history implementation before payload pagination'],
 ['P2-history-resume','artifacts/phase2/live-pass-rate.json','artifacts/phase2/live-current-state.json','Same partial source manifest and SQL oracle as P2-history-first; full tree hash NOT_RECORDED']]){
 const r=read(file),s=read(state),q=Object.values(r.results),attempts=id.endsWith('resume')?s.attempts.slice(read('artifacts/phase2/first-current-live-current-state.json').attempts.length):s.attempts;
 runs.push({id,date:local(attempts[0].started_at),date_basis:'first recorded question attempt',code_version:code,validated:r.validated,fallbacks:q.filter(x=>x.answer_source==='deterministic').length,unattempted:32-q.length,causes:r.causes,attempts_this_run:attempts.length,attempt_causes:attempts.filter(x=>x.status!=='PASS').map(x=>x.reason||x.error),cumulative:id.endsWith('resume'),source:file});
}
const diagnostics=['probes','ablations'].map(name=>{const file=`artifacts/phase1-diagnostics/${name}.json`,r=read(file);return {file,date:local(r.captured_at),calls:r.results.length,code_version:'NOT_RECORDED',purpose:'Direct minimal/realistic prompt diagnostics; not the 32-question evaluation',status_fields:r.results.reduce((a,x)=>(a[x.status||x.error_code||'see artifact']=(a[x.status||x.error_code||'see artifact']||0)+1,a),{})};});
mkdirSync('artifacts/phase2-review',{recursive:true});writeFileSync('artifacts/phase2-review/live-run-inventory.json',JSON.stringify({timezone:zone,runs,diagnostics,duplicates:'phase1/live-resumable.json, phase2/live-eval-state.json and summary files duplicate runs above; not additional evaluations',limits:'Historical full source hashes were not recorded; no retroactive commit/hash is invented. Initial aborted setup with no scored questions has no retained run timestamp/hash.'},null,2));
const partial=createHash('sha256').update(JSON.stringify(read('artifacts/phase2/live-current-manifest.json').source_sha256)).digest('hex');
for(const r of runs)r.code_version_id=r.id.startsWith('P2-history')?'partial SHA256 '+partial:'NOT_RECORDED';
writeFileSync('artifacts/phase2-review/live-run-inventory.json',JSON.stringify({timezone:zone,runs,diagnostics,duplicates:'phase1/live-resumable.json and summary/state aliases duplicate runs above',limits:'Full source hashes were not recorded historically; the history runs have a partial five-file manifest only. Initial pre-question setup abort has no retained timestamp/hash.'},null,2));
const table='| Run | Date (Asia/Ho_Chi_Minh) | Code version | Validated /32 | Fallbacks | Unattempted | Failure causes |\n| --- | --- | --- | ---: | ---: | ---: | --- |\n'+runs.map(r=>`| ${r.id} | ${r.date} | ${r.code_version_id} | ${r.validated} | ${r.fallbacks} | ${r.unattempted} | ${JSON.stringify(r.causes)} |`).join('\n');
writeFileSync('artifacts/phase2-review/live-run-table.md',table+'\n');console.log(table);
