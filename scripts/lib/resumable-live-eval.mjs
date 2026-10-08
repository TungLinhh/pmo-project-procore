import {createHash} from 'node:crypto';import {existsSync,readFileSync,writeFileSync,renameSync,openSync,closeSync,unlinkSync,mkdirSync} from 'node:fs';import {dirname} from 'node:path';
export async function runLiveEvaluation(cases,{attempt,statePath,intervalMs=15000,backoffMs=65000,maxRetries=1,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),onProgress=()=>{}}){
 const signature=createHash('sha256').update(JSON.stringify(cases)).digest('hex');mkdirSync(dirname(statePath),{recursive:true});const lock=statePath+'.lock';let fd;
 try{fd=openSync(lock,'wx');}catch(e){if(e.code!=='EEXIST')throw e;const recovery=lock+'.recover';const guard=openSync(recovery,'wx');try{const owner=JSON.parse(readFileSync(lock));let alive=true;try{process.kill(owner.pid,0);}catch(check){if(check.code==='ESRCH')alive=false;else throw check;}if(alive)throw Error('Evaluation is already running');unlinkSync(lock);fd=openSync(lock,'wx');}finally{closeSync(guard);unlinkSync(recovery);}}
 writeFileSync(fd,JSON.stringify({pid:process.pid}));
 try{
 const state=existsSync(statePath)?JSON.parse(readFileSync(statePath)): {schema_version:1,signature,results:{},attempts:[],next_at:0};
 if(state.signature!==signature)throw Error('Evaluation fixture/oracle changed; use a new state path');
 const save=()=>{writeFileSync(statePath+'.tmp',JSON.stringify(state,null,2));renameSync(statePath+'.tmp',statePath);};
 const verified=r=>r&&r.status==='PASS'&&r.answer_source==='model'&&r.numeric_correct===true&&r.citation_valid===true;
 for(const c of cases){if(verified(state.results[c.id]))continue;
  for(let retry=0;retry<=maxRetries;retry++){
   while(now()<state.next_at)await sleep(Math.min(15000,state.next_at-now()));
   const started=now();state.next_at=started+intervalMs;save();
   let r;try{r=await attempt(c);}catch(e){r={status:'FAIL',reason:e.code||e.message};}
   if(r.status==='PASS'&&!verified(r))r={...r,status:'FAIL',reason:'UNVERIFIED_MODEL_ANSWER'};
   state.results[c.id]=r;state.attempts.push({id:c.id,started_at:new Date(started).toISOString(),...r});
   const limited=/LIMIT|QUOTA|429/.test(r.reason||'');
   if(limited)state.next_at=Math.max(state.next_at,now()+Math.max(backoffMs,r.retry_after_ms||0));
   save();onProgress({id:c.id,retry,...r});
   if(verified(r)||!limited)break;
  }
 }
 const values=Object.values(state.results);return {validated:values.filter(verified).length,total:cases.length,results:state.results,attempts:state.attempts,causes:values.filter(r=>!verified(r)).reduce((a,r)=>(a[r.reason||r.error||r.status]=(a[r.reason||r.error||r.status]||0)+1,a),{})};
 }finally{closeSync(fd);unlinkSync(lock);}
}
