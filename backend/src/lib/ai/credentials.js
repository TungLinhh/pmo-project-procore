import {getDb} from '../../db/index.js';
import {dec,encConfigured} from '../crypto.js';
// Callers receive a key only at the provider boundary, never in an API response.
export async function providerCredential(tenantId,provider,envName){
 const row=await getDb().prepare('SELECT encrypted_key FROM ai_provider_credentials WHERE tenant_id=? AND provider=?').getAsync(tenantId,provider);
 if(row){
  if(!encConfigured())throw Object.assign(Error('Credential encryption unavailable'),{status:503,code:'AI_KEY_ENCRYPTION_UNAVAILABLE'});
  try{return dec(row.encrypted_key);}catch{throw Object.assign(Error('Credential cannot be decrypted'),{status:503,code:'AI_KEY_DECRYPT_FAILED'});}
 }
 return process.env[envName]||null;
}
export async function credentialStatus(tenantId){
 const row=await getDb().prepare("SELECT updated_at FROM ai_provider_credentials WHERE tenant_id=? AND provider='openrouter'").getAsync(tenantId);
 return {provider:'openrouter',configured:!!row||!!process.env.OPENROUTER_API_KEY,source:row?'tenant':process.env.OPENROUTER_API_KEY?'environment':'missing',encryption_ready:encConfigured(),updated_at:row?.updated_at||null};
}
