import '../tests/tools/require-test-target.mjs';
// Schema audit follow-up, plus a deliberately invalid query negative control.
import assert from 'node:assert/strict';
import {writeFileSync,unlinkSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {scratch} from '../tests/e2e/support/scratch.mjs';
const s=await scratch({prefix:'p6_schema',port:3402}),probe='backend/src/lib/schema-audit-negative-probe.js';
const env={...s.env,PGHOST:'127.0.0.1',PGPORT:'5433',PGUSER:'pmo_user',PGPASSWORD:'pmo_dev_pwd',PGDATABASE:s.name};
const run=()=>spawnSync(process.execPath,['tests/tools/schema-audit.mjs'],{env,encoding:'utf8'});
try{writeFileSync(probe,"const query = 'SELECT p.nonexistent_phase6_column FROM projects p';\n");const negative=run();writeFileSync('artifacts/phase6/schema-negative.log',negative.stdout+negative.stderr);assert.notEqual(negative.status,0);assert(negative.stdout.includes('projects.nonexistent_phase6_column'));unlinkSync(probe);const green=run();writeFileSync('artifacts/phase6/schema-followup.log',green.stdout+green.stderr);assert.equal(green.status,0,green.stdout+green.stderr);writeFileSync('artifacts/phase6/schema-followup.json',JSON.stringify({status:'PASS',dataset:'SYNTHETIC_SCRATCH',negative_control:'Known-table missing column rejected',green:'Real query audit passed'},null,2));console.log(green.stdout);}finally{try{unlinkSync(probe);}catch{}await s.close();}
