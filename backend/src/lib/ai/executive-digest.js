import{composeMetricAnswer}from'./metric-qa.js';
const cache=new Map();
export async function executiveDigest({bundle,user,locale='vi',modelOff=false,generate}){
 const key=JSON.stringify([user.tenant_id,user.id,user.role,user.is_ceo,bundle.project.scope,bundle.fingerprint,locale,modelOff]);const old=cache.get(key);if(old?.expires>Date.now())return{...old.value,cache_hit:true};
 const value=await composeMetricAnswer({bundle,user,locale,intent:'weekly_digest',question:locale==='vi'?'Tổng hợp tuần':'Weekly digest',narratives:bundle.narrative_records,tenantId:user.tenant_id,generate:modelOff?async()=>{throw Object.assign(Error('Model off'),{status:503,code:'MODEL_OFF'});}:generate});
 if(cache.size>=500)cache.delete(cache.keys().next().value);cache.set(key,{value,expires:Date.now()+(value.provider_status==='BLOCKED'?60000:300000)});return{...value,cache_hit:false};
}
