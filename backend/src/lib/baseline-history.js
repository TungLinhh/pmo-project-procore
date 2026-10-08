export async function archiveBaseline(client,baselineId,observationKind='CREATED_VERSION'){
 return (await client.query('SELECT pmo_archive_baseline($1,$2) AS id',[baselineId,observationKind])).rows[0].id;
}
export async function immutableBaselineItems(client,baselineId){
 const row=(await client.query("SELECT payload,content_hash=encode(sha256(convert_to(payload::text,'UTF8')),'hex') AS valid FROM baseline_history_versions WHERE baseline_id=$1",[baselineId])).rows[0];
 if(!row||!row.valid)throw Object.assign(Error('Immutable baseline unavailable or integrity check failed'),{status:409});
 if(!row.payload.items.length)throw Object.assign(Error('Historical baseline has no reconstructable schedule items'),{status:422});
 return row.payload.items;
}
