import {useRef,useState} from 'react';
import {useAsyncResource} from '../hooks/useAsyncResource.js';
import {request,requestPage,getUser,authorizedFetch} from '../api/index.js';
import {useProjectSelection} from '../hooks/useProjectSelection.js';
import {t,useLang} from '../i18n/index.js';
import UploadWizard from '../components/UploadWizard.jsx';
import ProjectHistory from '../components/ProjectHistory.jsx';
import {newId} from '../utils/id.js';
export default function DataReadiness(){
 const[projectId]=useProjectSelection();
 return <ProjectDataReadiness key={projectId||'none'} projectId={projectId}/>;
}
function ProjectDataReadiness({projectId}){
 useLang();const[uploadOpen,setUploadOpen]=useState(false),[csv,setCsv]=useState('activity_code,department\n'),[draft,setDraft]=useState(null),[offset,setOffset]=useState(0),[reason,setReason]=useState(''),[error,setError]=useState(null),[busy,setBusy]=useState(false);
 const lastAct=useRef(null);
 const base=`/projects/${projectId}/data-readiness`,user=getUser(),mayApprove=user?.role==='admin'||(user?.role==='pmo'&&user?.is_ceo);
 const list=useAsyncResource(projectId||null,async()=> (await requestPage(`${base}?limit=25`)).rows,[]);
 const drafts=list.data,setDrafts=list.setData;
 const detail=useAsyncResource(draft?`${base}:${draft.id}:${offset}`:null,()=>requestPage(`${base}/${draft.id}/rows?limit=25&offset=${offset}`),{rows:[],total:0});
 const rows=detail.data.rows,total=detail.data.total||0;
 // T39: lỗi giữ mã yêu cầu + thử lại hành động vừa rồi (kể cả 503).
 async function act(fn){setBusy(true);setError(null);lastAct.current=fn;try{await fn();setDrafts((await requestPage(`${base}?limit=25`)).rows);}catch(e){setError({message:e.message,requestId:e.requestId||e.status});}finally{setBusy(false);}}
 async function download(path='/template',filename='department-mapping.csv'){const text=await (await authorizedFetch(`/api${base}${path}`)).text();const url=URL.createObjectURL(new Blob([text],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url);}
 const readError=list.error||detail.error;
 if(!projectId)return <p>{t('planner.select_project')}</p>;
 return <div data-testid="data-readiness-screen"><h1>{t('readiness.title')}</h1><p>{t('readiness.instructions')}</p>{(error||readError)&&<p role="alert" data-testid="readiness-error">{(error||readError).message}{(error||readError).requestId?` [${(error||readError).requestId}]`:''} <button className="btn-text" onClick={()=>lastAct.current?act(lastAct.current):(list.reload(),detail.reload())}>{t('readiness.retry')}</button></p>}<button onClick={()=>act(()=>download())}>{t('readiness.template')}</button><button data-testid="quality-export" onClick={()=>act(()=>download('/gaps','data-quality-gaps.csv'))}>{t('readiness.export')}</button><button onClick={()=>setUploadOpen(true)}>{t('readiness.import')}</button><p>{t('readiness.quality_hint')}</p><UploadWizard open={uploadOpen} onClose={()=>setUploadOpen(false)} defaultProjectId={projectId}/><label>{t('readiness.csv')}<textarea data-testid="mapping-csv" rows={8} value={csv} onChange={e=>setCsv(e.target.value)}/></label><input type="file" accept=".csv,text/csv" aria-label={t('readiness.csv')} onChange={e=>{const file=e.target.files?.[0];if(file){if(file.size>1024*1024)setError({message:t('readiness.too_large'),requestId:null});else file.text().then(setCsv).catch(err=>setError({message:err.message,requestId:err.requestId||null}));}}}/><button data-testid="mapping-preview" disabled={busy} onClick={()=>act(async()=>{setOffset(0);setDraft(await request(base,{method:'POST',headers:{'Idempotency-Key':newId()},body:JSON.stringify({csv})}));})}>{t('readiness.preview')}</button>
 {draft&&<section><h2>{t('planner.draft')} {draft.id} · {draft.status}</h2><p>{t('readiness.errors')}: {draft.error_count}</p><table data-testid="mapping-rows"><thead><tr><th>{t('readiness.activity')}</th><th>{t('readiness.department')}</th><th>{t('readiness.errors')}</th></tr></thead><tbody>{rows.map(r=><tr key={r.row}><td>{r.activity_code||r.record_id}</td><td>{r.department||r.quantity||r.weight||r.duration}</td><td>{r.errors.join(', ')}</td></tr>)}</tbody></table><button disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-25))}>{t('history.previous')}</button><button disabled={offset+25>=total} onClick={()=>setOffset(offset+25)}>{t('history.next')}</button>{mayApprove&&draft.status==='DRAFT'&&<><label>{t('planner.approval_reason')}<textarea value={reason} maxLength={2000} onChange={e=>setReason(e.target.value)}/></label><button data-testid="mapping-approve" disabled={busy||draft.error_count>0} onClick={()=>act(async()=>setDraft(await request(`${base}/${draft.id}/approve`,{method:'POST',body:JSON.stringify({reason})})))}>{t('planner.approve')}</button><button disabled={busy} onClick={()=>act(async()=>setDraft(await request(`${base}/${draft.id}/reject`,{method:'POST',body:JSON.stringify({reason})})))}>{t('planner.reject')}</button></>}</section>}
 <section><h2>{t('readiness.recent')}</h2>{drafts.map(d=><button key={d.id} onClick={()=>{setOffset(0);setDraft(d);}}>{d.id} · {d.status} · {d.row_count}</button>)}</section><ProjectHistory projectId={projectId}/></div>;
}
