import {useEffect,useState} from 'react';import {request} from '../api/index.js';import {t,useLang} from '../i18n/index.js';
export default function ProjectHistory({projectId}){
 useLang();const [open,setOpen]=useState(false),[rows,setRows]=useState([]),[snapshots,setSnapshots]=useState([]),[snapshot,setSnapshot]=useState(null),[offset,setOffset]=useState(0),[error,setError]=useState('');
 useEffect(()=>{setRows([]);setSnapshots([]);setSnapshot(null);setOffset(0);},[projectId]);
 useEffect(()=>{let live=true;if(!open||!projectId)return;setError('');Promise.all([request(`/projects/${projectId}/history?limit=25&offset=${offset}`),request(`/projects/${projectId}/snapshots?limit=25`)]).then(([events,versions])=>{if(live){setRows(events);setSnapshots(versions);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[projectId,open,offset]);
 async function show(id){setError('');try{setSnapshot(await request(`/projects/${projectId}/snapshots/${id}`));}catch(e){setError(e.message);}}
 if(!projectId)return null;
 return <details data-testid="project-history" onToggle={e=>setOpen(e.currentTarget.open)}><summary>{t('history.title')}</summary>{open&&<div>
 {error&&<p role="alert">{t('history.load_failed')}: {error}</p>}
 <p>{t('history.coverage')}: {t(`history.${snapshots[0]?.completeness||'UNKNOWN'}`)} · {t('history.owner_unset')}</p>
 <h3>{t('history.snapshots')}</h3><div>{snapshots.map(s=><button className="btn-secondary" key={s.id} onClick={()=>show(s.id)}>{t('history.version')} {s.version} · {s.reason} · {t(`history.${s.completeness}`)}</button>)}</div>
 {snapshot&&<div data-testid="history-snapshot"><p>{t('history.schema')}: {snapshot.schema_version} · {snapshot.content_hash}</p>{Object.entries(snapshot.payload.pillars).map(([pillar,data])=><details key={pillar}><summary>{t(`history.pillar.${pillar}`)} · {data.records.length}</summary><pre>{JSON.stringify(data.records,null,2)}</pre></details>)}</div>}
 <h3>{t('history.events')}</h3><table><thead><tr><th>{t('history.revision')}</th><th>{t('history.source')}</th><th>{t('history.actor')}</th><th>{t('history.change')}</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{r.id}</td><td>{r.source_table}:{r.source_key}</td><td>{r.actor_kind} {r.actor_id||''}</td><td><details><summary>{r.operation} · {r.recorded_at}</summary><pre>{JSON.stringify({before:r.before_value,after:r.after_value,correlation:r.correlation_id},null,2)}</pre></details></td></tr>)}</tbody></table>
 <button disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-25))}>{t('history.previous')}</button><button disabled={rows.length<25} onClick={()=>setOffset(n=>n+25)}>{t('history.next')}</button>
 </div>}</details>;
}
