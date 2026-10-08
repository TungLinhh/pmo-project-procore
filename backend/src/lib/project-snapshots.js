/** Read immutable schema-tagged payloads; never recalculate old snapshots with new formulas. */
export function decodeSnapshot(row){
 if(!row)throw Object.assign(Error('Snapshot not found'),{status:404});
 if(!row.hash_valid)throw Object.assign(Error('Snapshot integrity failure'),{status:409});
 if(![1,2].includes(row.schema_version))throw Object.assign(Error('Snapshot schema version unsupported'),{status:422});
 const {hash_valid,...snapshot}=row;return snapshot;
}
export async function captureSnapshot(client,{tenantId,projectId,reason}){
 const r=await client.query('SELECT pmo_history_snapshot($1,$2,$3,NULL) AS id',[tenantId,projectId,reason]);
 return (await client.query('SELECT *,content_hash=encode(sha256(convert_to(payload::text,\'UTF8\')),\'hex\') AS hash_valid FROM project_history_snapshots WHERE id=$1',[r.rows[0].id])).rows[0];
}
