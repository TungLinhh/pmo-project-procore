import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useServerPage } from '../hooks/usePagination.js';
import {useState} from 'react';import {request,requestPage} from '../api/index.js';import {t,useLang} from '../i18n/index.js';import TablePagination from './TablePagination.jsx';
export default function ProjectHistory({projectId}){return <ProjectHistoryBody key={projectId} projectId={projectId}/>;}
function ProjectHistoryBody({projectId}){
 useLang();const [open,setOpen]=useState(false),[snapshot,setSnapshot]=useState(null),[actionError,setError]=useState('');
 // Hai danh sách đều phân trang ở server: sự kiện có thousands dòng và bản chụp
 // cũng dài theo thời gian, nên nút ‹ › phải đi kèm tổng thật từ X-Total-Count.
 const [eventTotal,setEventTotal]=useState(null),[snapshotTotal,setSnapshotTotal]=useState(null);
 const events=useServerPage(eventTotal,{initialSize:25}),snapshots=useServerPage(snapshotTotal,{initialSize:25});
 const resource=useAsyncResource(open&&projectId?JSON.stringify([projectId,events.page,events.pageSize,snapshots.page,snapshots.pageSize]):null,async signal=>{
  const [eventPage,snapshotPage]=await Promise.all([
   requestPage(`/projects/${projectId}/history?limit=${events.pageSize}&offset=${(events.page-1)*events.pageSize}`,{signal}),
   requestPage(`/projects/${projectId}/snapshots?limit=${snapshots.pageSize}&offset=${(snapshots.page-1)*snapshots.pageSize}`,{signal}),
  ]);
  if(!signal.aborted){setEventTotal(eventPage.total);setSnapshotTotal(snapshotPage.total);}
  return {rows:eventPage.rows,snapshots:snapshotPage.rows};
 },{rows:[],snapshots:[]});
 const {rows,snapshots:snapshotRows}=resource.data;const error=actionError||resource.error?.message||'';
 async function show(id){setError('');try{setSnapshot(await request(`/projects/${projectId}/snapshots/${id}`));}catch(e){setError(e.message);}}
 if(!projectId)return null;
 return <details data-testid="project-history" onToggle={e=>setOpen(e.currentTarget.open)}><summary>{t('history.title')}</summary>{open&&<div>
 {error&&<p role="alert">{t('history.load_failed')}: {error}</p>}
 <p>{t('history.coverage')}: {t(`history.${snapshotRows[0]?.completeness||'UNKNOWN'}`)} · {t('history.owner_unset')}</p>
 <h3>{t('history.snapshots')}</h3><div data-testid="project-history-snapshots">{snapshotRows.map(s=><button className="btn btn-secondary" key={s.id} onClick={()=>show(s.id)}>{t('history.version')} {s.version} · {s.reason} · {t(`history.${s.completeness}`)}</button>)}</div>
 <TablePagination page={snapshots.page} pageCount={snapshots.pageCount} total={snapshots.total} pageSize={snapshots.pageSize} onPageChange={snapshots.setPage} onPageSizeChange={snapshots.changePageSize} unitKey="unit.record"/>
 {snapshot&&<div data-testid="history-snapshot"><p>{t('history.schema')}: {snapshot.schema_version} · {snapshot.content_hash}</p>{Object.entries(snapshot.payload.pillars).map(([pillar,data])=><details key={pillar}><summary>{t(`history.pillar.${pillar}`)} · {data.records.length}</summary><pre>{JSON.stringify(data.records,null,2)}</pre></details>)}</div>}
 <h3>{t('history.events')}</h3><table data-testid="project-history-events"><thead><tr><th scope="col">{t('history.revision')}</th><th scope="col">{t('history.source')}</th><th scope="col">{t('history.actor')}</th><th scope="col">{t('history.change')}</th></tr></thead><tbody>{rows.map(r=><tr key={r.id} data-testid="project-history-event-row"><td>{r.id}</td><td>{r.source_table}:{r.source_key}</td><td>{r.actor_kind} {r.actor_id||''}</td><td><details><summary>{r.operation} · {r.recorded_at}</summary><pre>{JSON.stringify({before:r.before_value,after:r.after_value,correlation:r.correlation_id},null,2)}</pre></details></td></tr>)}</tbody></table>
 <TablePagination page={events.page} pageCount={events.pageCount} total={events.total} pageSize={events.pageSize} onPageChange={events.setPage} onPageSizeChange={events.changePageSize} unitKey="unit.log"/>
 </div>}</details>;
}
