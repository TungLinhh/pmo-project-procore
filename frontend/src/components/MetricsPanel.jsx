import ExecutiveDashboard from './ExecutiveDashboard.jsx';
import ProjectHistory from './ProjectHistory.jsx';
import {useEffect,useState} from 'react';
import {request} from '../api/index.js';
import {t,useLang} from '../i18n/index.js';
import SourceBadge from './SourceBadge.jsx';
import { formatApiDate, formatApiMetric, formatApiNumber } from '../utils/datetime.js';
import DataState from './DataState.jsx';
export function RemoteSection({title,path,children,...props}){
 const [open,setOpen]=useState(false),[data,setData]=useState(null),[offset,setOffset]=useState(0),[error,setError]=useState(null),[retry,setRetry]=useState(0);
 useEffect(()=>{let live=true;if(!open)return;setData(null);setError(null);request(`${path}${path.includes('?')?'&':'?'}offset=${offset}&limit=25`).then(r=>{if(live)setData(r);}).catch(e=>{if(live)setError(e);});return()=>{live=false;};},[open,path,offset,retry]);
 return <details {...props} onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}}><summary>{title}</summary>{open&&<>
 {error?<DataState kind="error" reason={error.message} requestId={error.requestId} retry={()=>setRetry(n=>n+1)}/>:data?children(data):<DataState kind="loading"/>}
 {data?.total>0&&<div><span>{t('metrics.records')}: {formatApiNumber(data.total)}</span> <button data-testid="metrics-previous" disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-25))}>{t('history.previous')}</button> <button data-testid="metrics-next" disabled={offset+data.limit>=data.total} onClick={()=>setOffset(n=>n+25)}>{t('history.next')}</button></div>}
 </>}</details>;
}
export function MetricValue({metric}){
 if(!metric)return null;
 const value=formatApiMetric(metric);
 const reasonKey=`dashboard.reason.${metric.key}`;
 const reason=t(reasonKey)===reasonKey?t('dashboard.reason.default'):t(reasonKey);
 const detail=metric.value==null?reason:t('metrics.source_detail');
 return <span data-testid="metric-value"><strong>{value}</strong> {metric.provenance&&<SourceBadge source={metric.provenance} detail={detail}/>} {metric.value==null&&<small>{reason}</small>}</span>;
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
export default function MetricsPanel({projectId,project,onRefresh,reloadKey=0,children}){
 useLang();const [bundle,setBundle]=useState(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{let live=true;setBundle(null);setError('');if(projectId)request(`/projects/${projectId}/metrics`).then(r=>{if(live)setBundle(r);}).catch(e=>{if(live)setError(e);});return()=>{live=false;};},[projectId,reload,reloadKey]);
 if(!projectId)return null;
 if(error)return <DataState kind="error" reason={error.message} requestId={error.requestId} retry={()=>setReload(n=>n+1)}/>;
 if(!bundle)return <DataState kind="loading"/>;
 const path=section=>`/projects/${projectId}/metrics?section=${section}&fingerprint=${bundle.fingerprint}&since=${bundle.since}`;
 const scopes=(data,kind)=>data.rows.map(s=><RemoteSection key={s.scope[`${kind}_id`]} data-testid="metric-scope" title={s.name} path={path(kind)+`&${kind}_id=${s.scope[`${kind}_id`]}`}>{detail=><MetricRows metrics={detail.item.metrics}/>}</RemoteSection>);
 return <>
 <ExecutiveDashboard key={projectId} projectId={projectId} project={project} asOf={bundle.as_of} metrics={bundle.project.metrics} dashboard={bundle.dashboard} onRefresh={onRefresh}>
 <details className="dashboard-metric-ledger" data-testid="dashboard-metric-ledger"><summary>{t('metrics.more_details')}</summary><div className="dashboard-metric-ledger-content">
 <RemoteSection key={`project-${bundle.fingerprint}`} title={t('metrics.all_metrics')} path={path('project')}>{data=><MetricRows metrics={data.project.metrics}/>}</RemoteSection>
 <RemoteSection key={`departments-${bundle.fingerprint}`} title={t('metrics.departments')} path={path('departments')}>{data=>data.total===0?<p role="status" data-testid="department-unavailable">{t('metrics.no_department_mappings')}</p>:scopes(data,'department')}</RemoteSection>
 <RemoteSection key={`activities-${bundle.fingerprint}`} data-testid="metric-activities" title={t('metrics.activities')} path={path('activities')}>{data=>scopes(data,'activity')}</RemoteSection>
 <a href={bundle.manual_norm_url}>{t('norms.unavailable_hint')}</a>
 <RemoteSection key={`quality-${bundle.fingerprint}`} data-testid="data-quality-report" title={t('metrics.data_quality')} path={path('quality')}>{data=><Quality quality={data}/>}</RemoteSection>
 <ProjectHistory key={projectId} projectId={projectId}/>
 </div></details>
 {children}
 </ExecutiveDashboard>
 </>;
}
