import{answerMetricQuestion}from'./metric-qa.js';
const cache=new Map();
export async function executiveDigest({bundle,user,locale='vi',modelOff=false,generate}){
 const key=JSON.stringify([user.tenant_id,user.id,user.role,user.is_ceo,bundle.project.scope,bundle.fingerprint,locale,modelOff]);const old=cache.get(key);if(old?.expires>Date.now())return{...old.value,cache_hit:true};
 const value=await answerMetricQuestion({bundle,user,locale,question:locale==='vi'?'Tổng hợp tuần':'Weekly digest',modelOff,generate});
 if(cache.size>=500)cache.delete(cache.keys().next().value);cache.set(key,{value,expires:Date.now()+(value.provider_status==='BLOCKED'?60000:300000)});return{...value,cache_hit:false};
}
