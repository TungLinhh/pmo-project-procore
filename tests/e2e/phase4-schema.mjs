import assert from 'node:assert/strict';import{writeFileSync,mkdirSync}from'node:fs';import {scratch} from './support/scratch.mjs';
const s=await scratch({port:3385,prefix:'p4_schema'}),results=[];
const test=async(name,fn)=>{try{await fn();results.push({test:name,status:'PASS'});}catch(e){results.push({test:name,status:'FAIL',reason:e.message});}};
try{
 await test('suspension schema tenant RLS and backup privileges',async()=>{const rows=(await s.db.query("SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,has_table_privilege('pmo_backup',c.oid,'SELECT') backup FROM pg_class c WHERE c.relname=ANY($1)",[['project_suspensions','suspension_members']])).rows;assert.equal(rows.length,2);assert(rows.every(r=>r.relrowsecurity&&r.relforcerowsecurity&&r.backup));});
 await test('project lifecycle default active',async()=>{const p=(await s.db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-P4','Synthetic lifecycle') RETURNING *")).rows[0];assert.equal(p.lifecycle_state,'ACTIVE');});
 await test('suspension status constraint',async()=>{assert((await s.db.query("SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass('project_suspensions')")).rows.some(r=>r.d.includes('RELEASED')&&r.d.includes('REJECTED')));});
}finally{await s.close();mkdirSync('artifacts/phase4',{recursive:true}),writeFileSync(`artifacts/phase4/schema-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(results,null,2));results.forEach(r=>console.log(JSON.stringify(r)));}process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
