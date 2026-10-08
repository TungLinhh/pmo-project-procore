// Optional diagnostics: lengths/timing only. Never record headers, keys or prompt contents.
import {appendFileSync} from 'node:fs';
const original=globalThis.fetch;
if(process.env.PMO_AI_PROFILE_FILE)globalThis.fetch=async(url,options)=>{
 if(String(url)==='https://openrouter.ai/api/v1/chat/completions'){
  const payload=JSON.parse(options.body),characters=(payload.messages||[]).reduce((n,m)=>n+String(m.content||'').length,0);
  appendFileSync(process.env.PMO_AI_PROFILE_FILE,JSON.stringify({started_at:new Date().toISOString(),model:payload.model,prompt_characters:characters,prompt_tokens_estimate:Math.ceil(characters/4),estimate_method:'characters / 4; provider usage authoritative',max_tokens:payload.max_tokens,reasoning:payload.reasoning,response_format:payload.response_format})+'\n');
 }
 return original(url,options);
};
