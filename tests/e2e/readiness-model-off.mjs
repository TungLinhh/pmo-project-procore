import assert from 'node:assert/strict';
import {scratch} from './support/scratch.mjs';
const s=await scratch({prefix:'readiness_off',port:3410});
try{Object.assign(process.env,s.env,{AI_MODEL_OFF:'1'});const {callChat,callEmbed}=await import('../../backend/src/lib/ai/providers.js');const {closeDb}=await import('../../backend/src/db/index.js');try{for(const call of [()=>callChat(1,{system:'Synthetic',user:'Synthetic'}),()=>callEmbed(1,['Synthetic'])])await assert.rejects(call,e=>e.code==='MODEL_OFF','Model-off must stop chat and embeddings before provider use');console.log('PASS — model-off blocks chat and embeddings');}finally{await closeDb();}}finally{await s.close();}
