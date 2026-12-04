import { usePermissions } from '../hooks/usePermission.js';
import PageState from './PageState.jsx';
import { useEffect,useState } from 'react';
import { getUser,request } from '../api/index.js';
import { t,useLang } from '../i18n/index.js';
import { formatApiNumber } from '../utils/datetime.js';
export default function ManualNorms({projectId}){
 useLang();const me=getUser() || {};
 const [loading,setLoading]=useState(true);
 const [rows,setRows]=useState([]),[members,setMembers]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const [trade,setTrade]=useState(''),[unit,setUnit]=useState(''),[output,setOutput]=useState(''),[source,setSource]=useState('USER_ENTERED'),[confidence,setConfidence]=useState('Low'),[owner,setOwner]=useState(String(me.id || ''));
 const access=usePermissions();
 const canWrite=access.can('control','write') && (me.role==='admin'||me.is_ceo||me.role==='pmo');
 useEffect(()=>{let live=true;setError('');setLoading(true);if(!access.loading && !access.error && projectId)Promise.all([request(`/projects/${projectId}/manual-norms`),canWrite?request(`/projects/${projectId}/members`):Promise.resolve([])]).then(([r,m])=>{if(live){setRows(r);setMembers(m);}}).catch(e=>{if(live)setError(e);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[projectId,reload,canWrite,access.loading,access.error]);
 const owners=[...new Map([{id:me.id,name:me.full_name || me.name || me.email},...members.map(m=>({id:m.user_id || m.id,name:m.name || m.user_name}))].filter(m=>m.id).map(m=>[m.id,m])).values()];
 async function save(e){e.preventDefault();setBusy(true);setError('');try{await request(`/projects/${projectId}/manual-norms`,{method:'POST',body:{trade,unit,output_per_worker_day:Number(output),source_tag:source,confidence,owner_id:Number(owner)}});setOutput('');setReload(n=>n+1);}catch(e){setError(e);}finally{setBusy(false);}}
 if(access.loading)return <PageState kind="loading" />;
 if(access.error)return <PageState error={access.error} retry={access.retry} />;
 if(!projectId)return <PageState reason={t('planner.select_project')} />;
 if(loading)return <PageState kind="loading" />;
 if(error)return <PageState error={error} retry={()=>setReload(n=>n+1)} />;
 return <section className="section" data-testid="manual-norm-table"><h2>{t('norms.title')}</h2><p>{t('norms.unavailable_hint')}</p>
 {canWrite&&<form onSubmit={save} className="filter-bar">
  <label>{t('norms.trade')}<input required value={trade} maxLength={200} onChange={e=>setTrade(e.target.value)}/></label>
  <label>{t('norms.unit')}<input required value={unit} maxLength={40} onChange={e=>setUnit(e.target.value)}/></label>
  <label>{t('norms.output')}<input required type="number" min="0.000001" step="any" value={output} onChange={e=>setOutput(e.target.value)}/></label>
  <label>{t('norms.source')}<select value={source} onChange={e=>setSource(e.target.value)}>{['USER_ENTERED','RECORDED','ASSUMED'].map(s=><option key={s} value={s}>{t(`metrics.provenance.${s}`)}</option>)}</select></label>
  <label>{t('norms.confidence')}<select value={confidence} onChange={e=>setConfidence(e.target.value)}>{['Low','Medium','High'].map(s=><option key={s} value={s}>{t(`metrics.confidence.${s}`)}</option>)}</select></label>
  <label>{t('norms.owner')}<select required value={owner} onChange={e=>setOwner(e.target.value)}>{owners.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
  <button className="btn" disabled={busy||!projectId}>{t('norms.save')}</button>
 </form>}
 <div className="data-table"><table><thead><tr>{['trade','unit','output','source','confidence','owner','version'].map(k=><th key={k}>{t(`norms.${k}`)}</th>)}</tr></thead><tbody>
 {rows.map(r=><tr key={r.id}><td>{r.trade}</td><td>{r.unit}</td>{/* T43: 1.5 → "1,5" VI / "1.5" EN + đơn vị rõ; null là chưa có, không 0. */}<td title={r.unit}>{r.output_per_worker_day == null ? t('mp.unavailable') : formatApiNumber(r.output_per_worker_day)}</td><td>{t(`metrics.provenance.${r.source_tag}`)}</td><td>{t(`metrics.confidence.${r.confidence}`)}</td><td>{r.owner_name}</td><td>{r.version}</td></tr>)}
 {!rows.length&&<tr><td colSpan={7}>{t('norms.empty')}</td></tr>}
 </tbody></table></div></section>;
}
