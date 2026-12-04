import '../tests/tools/require-test-target.mjs';
// Scratch evaluation lifecycle belongs to phase1-metrics; no local DB is used.
import {spawn} from 'node:child_process';
const child=spawn(process.execPath,['tests/e2e/phase1-metrics.mjs','--live','--resumable','--eval-only','--label=phase6-live'],{stdio:'inherit',env:{...process.env,PHASE1_EVAL_STATE:process.env.PHASE1_EVAL_STATE||'artifacts/phase6/live-state.json',PHASE1_EVAL_REPORT:'artifacts/phase6/live-pass-rate.json',PHASE1_PORT:process.env.PHASE1_PORT||'3397'}});
child.on('exit',code=>{process.exitCode=code;});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));
