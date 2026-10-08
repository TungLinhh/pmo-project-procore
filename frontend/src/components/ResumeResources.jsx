import {useEffect,useState} from 'react';
import {requestPage} from '../api/index.js';
import {t,useLang} from '../i18n/index.js';
import PageState from './PageState.jsx';
export default function ResumeResources({projectId,draftId}) {
 useLang();const [page,setPage]=useState(null),[offset,setOffset]=useState(0),[error,setError]=useState('');
 useEffect(()=>{let live=true;setPage(null);setError('');requestPage(`/projects/${projectId}/planner-drafts/${draftId}/resources?limit=25&offset=${offset}`).then(p=>{if(live)setPage(p);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[projectId,draftId,offset]);
 if(error)return <PageState kind="error" reason={error}/>;if(!page)return <PageState kind="loading"/>;
 return <section data-testid="resume-resources"><h3>{t('demo.resume_resources')}</h3>{!page.rows.length?<PageState kind="empty"/>:<div className="table-wrap"><table><thead><tr><th>ID</th><th>{t('demo.workers')}</th><th>{t('demo.remob')}</th><th>{t('demo.ramp')}</th></tr></thead><tbody>{page.rows.map(r=><tr key={r.activity_id}><td>{r.activity_id}</td><td>{r.required_daily_workers}</td><td>{r.remobilization_days}</td><td>{r.ramp_up_days} × {r.ramp_up_factor}</td></tr>)}</tbody></table></div>}<button disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-25))}>{t('history.previous')}</button><button disabled={offset+page.rows.length>=page.total} onClick={()=>setOffset(n=>n+25)}>{t('history.next')}</button></section>;
}
