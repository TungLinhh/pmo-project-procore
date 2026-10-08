import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {spawnSync,spawn} from 'node:child_process';
import {once} from 'node:events';
const result={checks:[]};let child;
try {
 const pkg=JSON.parse(readFileSync('package.json'));for(const key of ['demo:setup','demo:start','demo:reset'])assert(pkg.scripts[key],`Missing ${key}`);
 const bad=spawnSync(process.execPath,['scripts/guided-demo.mjs','reset'],{env:{...process.env,PMO_DEMO_NAME:'pmo'},encoding:'utf8'});assert.notEqual(bad.status,0);assert.match(bad.stderr,/pmo_guided/);result.checks.push('operational database rejected before writes');
 if(process.env.DEMO_CLI_INTEGRATION==='1') {
  const env={...process.env,PMO_DEMO_NAME:`pmo_guided_cli_${process.pid}`,PMO_DEMO_PORT:'3458'};
  const run=mode=>{const r=spawnSync(process.execPath,['scripts/guided-demo.mjs',mode],{env,encoding:'utf8',timeout:180000});assert.equal(r.status,0,r.stderr+r.stdout);};
  run('setup');run('setup');result.checks.push('setup twice idempotent');
  child=spawn(process.execPath,['scripts/guided-demo.mjs','start'],{env,stdio:'pipe'});let logs='';child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
  let ready=false;for(let i=0;i<300;i++){try{if((await fetch('http://127.0.0.1:3458/api/ready')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready,logs);
  assert.equal((await(await fetch('http://127.0.0.1:3458/api/demo-info')).json()).is_demo,true);result.checks.push('start ready and demo badge contract');
  child.kill('SIGTERM');await once(child,'exit');child=null;run('reset');result.checks.push('reset dedicated database reseeds');
 }
 result.status='PASS';
}catch(e){result.status='FAIL';result.error=e.stack;process.exitCode=1;}finally{if(child)child.kill('SIGTERM');writeFileSync(`artifacts/demo/cli-${process.argv.includes('--red')?'red':'green'}.json`,JSON.stringify(result,null,2));console.log(result);}
