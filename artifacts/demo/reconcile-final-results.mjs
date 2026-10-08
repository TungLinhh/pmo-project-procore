// Reconcile the one full sweep with failed-only rounds; never relabel an omitted test PASS.
import{readFileSync,existsSync,writeFileSync}from'node:fs';
const folder='artifacts/demo/final',original=JSON.parse(readFileSync(`${folder}/full-suite.json`)),rounds=[];
for(const row of original.filter(r=>r.status==='FAIL')){const attempts=[row];for(const round of ['rerun','rerun2','rerun3']){const file=`${folder}/${round}-${row.file}.json`;if(existsSync(file)){const next=JSON.parse(readFileSync(file)).find(r=>r.file===row.file);if(next)attempts.push(next);}}rounds.push({file:row.file,attempts,final:attempts.at(-1).status});}
const effective=original.map(r=>({...r,...(r.status==='FAIL'?rounds.find(x=>x.file===r.file).attempts.at(-1):{})}));const count=rows=>rows.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{});
const report={scope:'SYNTHETIC_AND_COMMITTED_DEMO_SCRATCH_ONLY',full_sweeps:1,initial:count(original),failed_only_rounds:rounds,effective:count(effective),skipped:effective.filter(r=>r.status==='SKIP'),note:'Effective counts reconcile prior PASS and failed-only reruns; this is not a second full sweep on final source.',status:effective.some(r=>r.status==='FAIL')?'FAIL':'PASS_WITH_SKIPS'};
writeFileSync(`${folder}/results-reconciled.json`,JSON.stringify(report,null,2));console.log(JSON.stringify({initial:report.initial,effective:report.effective,status:report.status}));
