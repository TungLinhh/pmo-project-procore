// UI reads only. AI and approval fingerprints remain fresh. Cached as_of is visible.
const entries=new Map();
export async function dashboardMetrics(key,load,{fresh=false,now=Date.now(),select=value=>value}={}){
 const id=JSON.stringify([key.tenantId,key.projectId,key.userId,[...key.visibleModules].sort(),key.since,key.date,key.generation,key.detailScope]);
 for(const [entryId,entry] of entries)if(entry.expires<=now)entries.delete(entryId);
 const cached=entries.get(id);
 if(!fresh&&cached&&cached.expires>now)return {bundle:structuredClone(select(await cached.promise)),hit:true};
 const entry={expires:now+30000,promise:Promise.resolve().then(load)};entries.set(id,entry);
 if(entries.size>200)entries.delete(entries.keys().next().value);
 try{return {bundle:structuredClone(select(await entry.promise)),hit:false};}catch(e){if(entries.get(id)===entry)entries.delete(id);throw e;}
}
export function invalidateDashboardMetrics(tenantId,projectId){for(const key of entries.keys()){const [t,p]=JSON.parse(key);if(t===tenantId&&p===projectId)entries.delete(key);}}
