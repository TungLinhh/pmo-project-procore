import ExecutiveDashboard from './ExecutiveDashboard.jsx';
import ProjectHistory from './ProjectHistory.jsx';
import {useEffect,useState} from 'react';
import {request} from '../api/index.js';
import {t,useLang} from '../i18n/index.js';
import SourceBadge from './SourceBadge.jsx';
import { formatApiDate, formatApiNumber, formatApiCurrency } from '../utils/datetime.js';
export function RemoteSection({title,path,children,...props}){
 const [open,setOpen]=useState(false),[data,setData]=useState(null),[offset,setOffset]=useState(0),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{let live=true;if(!open)return;setData(null);setError('');request(`${path}${path.includes('?')?'&':'?'}offset=${offset}&limit=25`).then(r=>{if(live)setData(r);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[open,path,offset,retry]);
 return <details {...props} onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}}><summary>{title}</summary>{open&&<>
 {error?<p role="alert">{t('metrics.load_failed')}: {error} <button onClick={()=>setRetry(n=>n+1)}>{t('opsui.retry')}</button></p>:data?children(data):<p>{t('g.loading')}</p>}
 {data?.total!=null&&<div><span>{t('metrics.records')}: {data.total}</span> <button data-testid="metrics-previous" disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-25))}>{t('history.previous')}</button> <button data-testid="metrics-next" disabled={offset+data.limit>=data.total} onClick={()=>setOffset(n=>n+25)}>{t('history.next')}</button></div>}
 </>}</details>;
}
export function MetricValue({metric}){
 if(!metric)return null;
 const value=metric.value==null?t('g.no_data'):Array.isArray(metric.value)?metric.value.join(', '):metric.unit==='VND'?formatApiCurrency(metric.value):formatApiNumber(metric.value,{maximumFractionDigits:2});
 const unit=metric.unit==='count'?t('metrics.unit.items'):metric.unit==='VND'?'':metric.unit;
 const detail=[metric.unavailable_reason,...(metric.confidence?.reasons||[])].filter(Boolean).join(' · ');
 return <span data-testid="metric-value"><strong>{value}</strong>{metric.value!=null&&unit&&` ${unit}`} {metric.provenance&&<SourceBadge source={metric.provenance} detail={detail}/>} {metric.value==null&&metric.unavailable_reason&&<small>{metric.unavailable_reason}</small>}</span>;
}
function Evidence({metric}){
 const render=records=><><div>{formatApiDate(metric.as_of)} · {metric.formula_version}</div><div>{metric.confidence?.reasons?.join(' · ')}</div><div>{records.map(r=>`${r.resource_type}:${r.resource_id}`).join(', ')}</div></>;
 return metric.evidence_url?<RemoteSection title={t('metrics.sources')} path={metric.evidence_url}>{data=>render(data.rows)}</RemoteSection>:<details><summary>{t('metrics.sources')}</summary>{render(metric.source_records)}</details>;
}
export function MetricRows({metrics}){
 return <div className="data-table"><table><thead><tr><th>{t('metrics.metric')}</th><th>{t('metrics.value')}</th><th>{t('metrics.evidence')}</th></tr></thead><tbody>{metrics.map(m=><tr key={m.id}><td>{t(`metrics.${m.key}`)}</td><td><MetricValue metric={m}/></td><td><Evidence metric={m}/></td></tr>)}</tbody></table></div>;
}
function Quality({quality}){
 return <><p>{t('metrics.dataset_scope')}: {t(`metrics.dataset.${quality.dataset_scope}`)}</p><p>{t('metrics.current_reconciliation')}: {t('metrics.unambiguous')} {quality.manpower_reconciliation.counts.unambiguous} · {t('metrics.ambiguous')} {quality.manpower_reconciliation.counts.ambiguous} · {t('metrics.unconvertible')} {quality.manpower_reconciliation.counts.unconvertible}</p><p>{t('metrics.phase0_demo')}: {quality.phase0_reference.counts.unambiguous} / {quality.phase0_reference.counts.ambiguous} / {quality.phase0_reference.counts.unconvertible} · {quality.phase0_reference.captured_at}</p><table><thead><tr><th>{t('metrics.activities')}</th><th>{t('metrics.missing')}</th></tr></thead><tbody>{quality.rows.map(r=><tr key={r.schedule_item_id}><td>{r.name}</td><td>{r.missing.map(k=>t(`metrics.missing.${k}`)).join(', ')}</td></tr>)}</tbody></table></>;
}
export default function MetricsPanel({projectId}){
 useLang();const [bundle,setBundle]=useState(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{let live=true;setBundle(null);setError('');if(projectId)request(`/projects/${projectId}/metrics`).then(r=>{if(live)setBundle(r);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[projectId,reload]);
 if(!projectId)return null;
 if(error)return <div role="alert">{t('metrics.load_failed')}: {error} <button onClick={()=>setReload(n=>n+1)}>{t('opsui.retry')}</button></div>;
 if(!bundle)return <p>{t('g.loading')}</p>;
 const path=section=>`/projects/${projectId}/metrics?section=${section}&fingerprint=${bundle.fingerprint}&since=${bundle.since}`;
 const scopes=(data,kind)=>data.rows.map(s=><RemoteSection key={s.scope[`${kind}_id`]} data-testid="metric-scope" title={s.name} path={path(kind)+`&${kind}_id=${s.scope[`${kind}_id`]}`}>{detail=><MetricRows metrics={detail.item.metrics}/>}</RemoteSection>);
 return <section className="section" data-testid="deterministic-metrics">
 <div className="section-title">{t('metrics.title')}</div><p className="meta">{t('metrics.as_of')}: {formatApiDate(bundle.as_of)} <button onClick={()=>setReload(n=>n+1)}>{t('metrics.refresh')}</button></p>
 <ExecutiveDashboard key={projectId} projectId={projectId} metrics={bundle.project.metrics}/>
 <RemoteSection key={`project-${bundle.fingerprint}`} title={t('metrics.all_metrics')} path={path('project')}>{data=><MetricRows metrics={data.project.metrics}/>}</RemoteSection>
 <RemoteSection key={`departments-${bundle.fingerprint}`} title={t('metrics.departments')} path={path('departments')}>{data=>data.total===0?<p role="status" data-testid="department-unavailable">{t('metrics.no_department_mappings')}</p>:scopes(data,'department')}</RemoteSection>
 <RemoteSection key={`activities-${bundle.fingerprint}`} data-testid="metric-activities" title={t('metrics.activities')} path={path('activities')}>{data=>scopes(data,'activity')}</RemoteSection>
 <a href={bundle.manual_norm_url}>{t('norms.unavailable_hint')}</a>
 <RemoteSection key={`quality-${bundle.fingerprint}`} data-testid="data-quality-report" title={t('metrics.data_quality')} path={path('quality')}>{data=><Quality quality={data}/>}</RemoteSection>
 <ProjectHistory key={projectId} projectId={projectId}/>
 </section>;
}
