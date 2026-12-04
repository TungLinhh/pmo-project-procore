import '../tests/tools/require-test-target.mjs';
// Reproduce the immediately preceding global-citation bug without editing the checkout.
import assert from 'node:assert/strict';
import {mkdtempSync,cpSync,symlinkSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
const root=mkdtempSync('/tmp/pmo-citation-proof-');
const id='activity-change-citations-exclude-unrelated-project-events';
try{
 for(const path of ['backend/src','backend/drizzle','backend/scripts','frontend/dist'])cpSync(resolve(path),`${root}/${path}`,{recursive:true});
 cpSync('backend/package.json',`${root}/backend/package.json`);
 symlinkSync(resolve('node_modules'),`${root}/node_modules`);
 const file=`${root}/backend/src/lib/metrics/calculate.js`;
 const current=readFileSync(file,'utf8');
 const fixed="sources:[anchor,...scopedChanges.map(r=>ref(r.history_event?'project_event':'audit_event',r.id,projectId))]";
 const old="sources:[anchor,...data.changes.map(r=>ref(r.history_event?'project_event':'audit_event',r.id,projectId))]";
 assert(current.includes(fixed),'The exact fixed expression changed; review this proof');
 writeFileSync(file,current.replace(fixed,old));
 const run=spawnSync(process.execPath,['tests/e2e/phase2-history.mjs',`--root=${root}`,'--label=citation-before'],{encoding:'utf8',timeout:120000});
 writeFileSync('artifacts/phase2/history-citation-before.log',`${run.stdout||''}${run.stderr||''}`);
 assert.equal(run.status,1,'The old expression must fail the regression');
 const results=JSON.parse(readFileSync('artifacts/phase2/history-citation-before.json','utf8'));
 assert.equal(results.find(r=>r.id===id)?.status,'FAIL');
 assert(results.filter(r=>r.id!==id).every(r=>r.status==='PASS'),'Unexpected unrelated red result');
 console.log('Verified: previous global citation expression fails; other history groups pass.');
 const green=spawnSync(process.execPath,['scripts/run-all-e2e.mjs','--filter=phase2-history'],{stdio:'inherit',timeout:120000});
 assert.equal(green.status,0,'Fixed source must pass');
}finally{rmSync(root,{recursive:true,force:true});}
