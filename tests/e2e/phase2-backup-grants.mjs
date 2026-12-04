import '../tools/require-test-target.mjs';
// Reproduce Phase 1 migrate-only installs missing backup sequence grants.
import assert from 'node:assert/strict';import {resolve} from 'node:path';import {spawnSync} from 'node:child_process';import {mkdirSync,writeFileSync} from 'node:fs';import {scratch} from './support/scratch.mjs';
const root=resolve(process.argv.find(a=>a.startsWith('--root='))?.slice(7)||'.'),label=process.argv.find(a=>a.startsWith('--label='))?.slice(8)||'after';
const s=await scratch({root,port:3379,prefix:'backup_grants'}),results=[];
try{
 await s.db.query('REVOKE SELECT ON SEQUENCE activity_metric_inputs_id_seq,manual_productivity_norms_id_seq FROM pmo_backup');
 await s.db.query("DELETE FROM schema_migrations WHERE filename='9999ba_backup_sequences.sql'");
 const child=spawnSync(process.execPath,['backend/scripts/migrate-only.mjs'],{cwd:root,env:s.env,encoding:'utf8',timeout:120000});
 try{assert.equal(child.status,0,child.stderr);for(const seq of ['activity_metric_inputs_id_seq','manual_productivity_norms_id_seq'])assert.equal((await s.db.query("SELECT has_sequence_privilege('pmo_backup',$1,'SELECT') AS ok",[seq])).rows[0].ok,true,seq);results.push({id:'migrate-only-restores-legacy-backup-sequence-grants',status:'PASS'});}catch(e){results.push({id:'migrate-only-restores-legacy-backup-sequence-grants',status:'FAIL',error:e.message});}
}finally{await s.close();mkdirSync('artifacts/phase2-review',{recursive:true});writeFileSync(`artifacts/phase2-review/backup-grants-${label}.json`,JSON.stringify({results},null,2));}console.log(JSON.stringify(results));process.exitCode=results.some(x=>x.status==='FAIL')?1:0;
