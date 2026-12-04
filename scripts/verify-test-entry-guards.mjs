// Probe the migrated entrypoints without a database or server. The preload
// prevents network or child-process I/O even if an entrypoint regresses.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import '../tests/tools/require-test-target.mjs';
const folder=process.argv.find(a=>a.startsWith('--output='))?.slice(9)||'artifacts/readiness-fixes-2026-10-26';
mkdirSync(folder,{recursive:true});
const files=JSON.parse(readFileSync(`${folder}/guard-migration.json`)).changes.map(x=>x.file);
const dir=mkdtempSync(join(tmpdir(),'pmo-guard-probe-'));
const preload=join(dir,'deny-io.cjs');
writeFileSync(preload,`const cp=require('node:child_process');for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=()=>{throw Error('UNEXPECTED_CHILD_IO')};require('node:net').Socket.prototype.connect=()=>{throw Error('UNEXPECTED_NETWORK_IO')};global.fetch=()=>{throw Error('UNEXPECTED_HTTP_IO')};require('node:module').syncBuiltinESMExports();`);
const rows=[];
try {
 for(const file of files) {
  const child=spawnSync(process.execPath,['--require',preload,file],{env:{PATH:process.env.PATH,HOME:process.env.HOME},encoding:'utf8',timeout:5000,maxBuffer:1024*1024});
  const out=String(child.stdout)+String(child.stderr);
  rows.push({file,status:child.status!==0 && /MISSING_CONFIG/.test(out) && !/UNEXPECTED_.*_IO/.test(out)?'PASS':'FAIL',exit:child.status,signal:child.signal});
 }
}finally{rmSync(dir,{recursive:true,force:true});}
writeFileSync(`${folder}/entry-guards.json`,JSON.stringify(rows,null,2));
console.log(JSON.stringify({total:rows.length,passed:rows.filter(x=>x.status==='PASS').length,failed:rows.filter(x=>x.status==='FAIL')}));
if(rows.some(x=>x.status==='FAIL'))process.exitCode=1;
