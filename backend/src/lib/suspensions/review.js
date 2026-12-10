import{createHash}from'node:crypto';import{decodeSnapshot}from'../project-snapshots.js';import{planningScheduleSource}from'../baseline.js';
export function reviewResume({snapshot,current,memberIds,asOf=new Date().toISOString()}){
 const checklist=[],member=new Set(memberIds);const items=current.items.filter(i=>member.has(i.id));
 const add=(key,pillar,status,value,reason,sources)=>checklist.push({key,pillar,status,value,reason,source_records:sources.slice(0,25),source_count:sources.length,as_of:asOf,provenance:'DERIVED',formula_version:'resume-review-1',carried_forward:false});
 const refs=(table,rows)=>rows.map(r=>({resource_table:table,resource_id:r.id}));
 add('construction_progress','construction',!items.length||items.some(i=>i.progress_pct==null)?'UNAVAILABLE':'NEEDS_REVIEW',items.length,'Current progress must be reviewed; held snapshot is reference only',refs('construction_schedule_items',items));
 const issues=current.issues.filter(i=>!['RESOLVED','CLOSED'].includes(i.status));add('open_issues','construction',issues.length?'NEEDS_REVIEW':'RECORDED',issues.length,'Current project issues; may include dependencies outside held scope',refs('issues',issues));
 add('drawing_validity','shop_drawings',!current.shops.length?'UNAVAILABLE':current.shops.some(s=>s.status!=='APPROVED')?'NEEDS_REVIEW':'RECORDED',current.shops.length,'Current approval status is evidence, not renewed validity certification',refs('shop_drawings',current.shops));
 const old=new Map((snapshot.pillars.shop_drawings?.records||[]).filter(r=>r.source_table==='shop_drawings').map(r=>[String(r.source_key),r.value]));
 const changed=current.shops.filter(s=>!old.has(String(s.id))||Object.entries(old.get(String(s.id))||{}).some(([k,v])=>Object.hasOwn(s,k)&&JSON.stringify(s[k])!==JSON.stringify(v)));
 add('drawing_revisions','shop_drawings',changed.length?'NEEDS_REVIEW':'RECORDED',changed.length,'Compare current recorded drawing fields with frozen source values',refs('shop_drawings',changed));
 add('material_arrival','materials',current.materials.length?'NEEDS_REVIEW':'UNAVAILABLE',current.materials.length,'Check current delivery and acceptance evidence',refs('materials',current.materials));
 for(const key of ['material_reservations','material_condition'])add(key,'materials','UNAVAILABLE',null,'No certified current reservation or condition evidence schema',refs('materials',current.materials));
 add('contract_position','payments',current.contracts.length?'NEEDS_REVIEW':'UNAVAILABLE',current.contracts.length,'Current contracts require human review; no automatic extension',refs('contracts',current.contracts));
 const paid=current.payments.filter(p=>p.status==='PAID'),valid=paid.length&&paid.every(p=>p.paid_amount!=null&&Number.isFinite(Number(p.paid_amount)));
 add('paid_position','payments',valid?'NEEDS_REVIEW':'UNAVAILABLE',valid?paid.reduce((n,p)=>n+Number(p.paid_amount),0):null,'Recorded paid amounts; no automatic carry-forward or settlement',refs('payments',paid));
 return{schema_version:1,as_of:asOf,snapshot_schema_version:snapshot.schema_version,checklist,requires_human_review:true,fingerprint:createHash('sha256').update(JSON.stringify(current)).digest('hex')};
}
export async function readResumeReview(client,{hold,tenantId}){
 const row=(await client.query("SELECT *,content_hash=encode(sha256(convert_to(payload::text,'UTF8')),'hex') AS hash_valid FROM project_history_snapshots WHERE id=$1 AND tenant_id=$2 AND project_id=$3",[hold.snapshot_id,tenantId,hold.project_id])).rows[0];const snapshot=decodeSnapshot(row).payload;
 const memberIds=(await client.query('SELECT activity_id FROM suspension_members WHERE suspension_id=$1 AND tenant_id=$2',[hold.id,tenantId])).rows.map(r=>r.activity_id);
 const isV2=(await planningScheduleSource(client,hold.project_id))==='v2';
 const current={};for(const[key,table]of Object.entries({items:'construction_schedule_items',issues:'issues',shops:'shop_drawings',materials:'materials',contracts:'contracts',payments:'payments'})){
  if(key==='items'&&isV2){current[key]=(await client.query(`SELECT jsonb_build_object('id',a.id,'status',a.status,'progress_pct',CASE WHEN a.status='DONE' THEN 1 WHEN COALESCE(b.contract_qty,0)>0 THEN LEAST(1,COALESCE(pe.verified_qty,0)/b.contract_qty) ELSE NULL END) AS data FROM activities a JOIN projects p ON p.id=a.project_id LEFT JOIN boq_items b ON b.id=a.boq_item_id LEFT JOIN LATERAL (SELECT SUM(q.qty) verified_qty FROM progress_entries q WHERE q.activity_id=a.id AND q.status='VERIFIED') pe ON true WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY a.id`,[hold.project_id,tenantId])).rows.map(r=>r.data);continue;}
  current[key]=(await client.query(`SELECT to_jsonb(t) AS data FROM ${table} t JOIN projects p ON p.id=t.project_id WHERE p.id=$1 AND p.tenant_id=$2 ORDER BY t.id`,[hold.project_id,tenantId])).rows.map(r=>r.data);}
 return reviewResume({snapshot,current,memberIds});
}
