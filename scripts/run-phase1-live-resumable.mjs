import '../tests/tools/require-test-target.mjs';
// Scratch evaluation lifecycle belongs to phase1-metrics; no local DB is used.
import {spawn} from 'node:child_process';
const child=spawn(process.execPath,['tests/e2e/phase1-metrics.mjs','--live','--resumable','--label=live-resumable'],{stdio:'inherit',env:{...process.env,PHASE1_EVAL_STATE:process.env.PHASE1_EVAL_STATE||'artifacts/phase2/live-current-state.json',PHASE1_PORT:process.env.PHASE1_PORT||'3372'}});
child.on('exit',code=>{process.exitCode=code;});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));
