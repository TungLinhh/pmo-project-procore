import '../tests/tools/require-test-target.mjs';
// One complete, sequential final-code regression pass. Every DB suite owns a scratch DB.
import assert from 'node:assert/strict';import {spawnSync,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs';
const folder='artifacts/phase2-review';mkdirSync(folder,{recursive:true});
execFileSync(process.execPath,['scripts/record-code-version.mjs'],{stdio:'inherit'});
const version=JSON.parse(readFileSync(`${folder}/final-code-version.json`));
const specs=[
 ['phase0-controls','artifacts/phase0/after.json',{PHASE0_LEGACY:'1'}],
 ['phase1-metrics','artifacts/phase1/after.json',{PHASE1_LEGACY:'1'}],
 ['phase1-live-routing','artifacts/phase1-diagnostics/routing-after.json',{}],
 ['phase2-history','artifacts/phase2/history-after.json',{}],
 ['phase2-upgrade','artifacts/phase2/upgrade-after.json',{}],
 ['phase2-dashboard','artifacts/phase2/dashboard-after.json',{}],
 ['phase2-live-runner','artifacts/phase2/live-runner-after.json',{}],
 ['phase2-payload','artifacts/phase2-review/payload-after.json',{}],
 ['phase2-backup-grants','artifacts/phase2-review/backup-grants-after.json',{}],
];
const report={started_at:new Date().toISOString(),code_version:version.source_sha256,git_head:version.git_head,worktree_dirty:version.dirty,suites:[]};
for(const [name,path,env] of specs){const started=Date.now();const child=spawnSync(process.execPath,['scripts/run-all-e2e.mjs',`--filter=${name}`],{env:{...process.env,...env},encoding:'utf8',timeout:300000});writeFileSync(`${folder}/final-${name}.log`,`${child.stdout||''}${child.stderr||''}`);let groups=[];try{const data=JSON.parse(readFileSync(path));groups=Array.isArray(data)?data:data.results;}catch{}
 const row={name,status:child.status===0&&groups.length>0&&groups.every(x=>x.status==='PASS')?'PASS':'FAIL',exit_code:child.status,elapsed_ms:Date.now()-started,groups:groups.length,source:path,code_version:version.source_sha256};report.suites.push(row);if(groups.length)copyFileSync(path,`${folder}/final-${name}.json`);console.log(JSON.stringify(row));}
execFileSync(process.execPath,['scripts/record-code-version.mjs',`${folder}/post-regression-code-version.json`]);
report.source_unchanged=JSON.parse(readFileSync(`${folder}/post-regression-code-version.json`)).source_sha256===version.source_sha256;
report.finished_at=new Date().toISOString();report.groups=report.suites.reduce((n,s)=>n+s.groups,0);report.status=report.source_unchanged&&report.suites.every(s=>s.status==='PASS')?'PASS':'FAIL';writeFileSync(`${folder}/final-regressions.json`,JSON.stringify(report,null,2));
assert.equal(report.status,'PASS','Final regression gate failed; inspect per-suite logs');
