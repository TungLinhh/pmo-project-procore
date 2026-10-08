import {useState,useEffect} from 'react';
import {request} from '../api/index.js';
import {Link} from 'react-router-dom';
import {t,useLang,getLang} from '../i18n/index.js';
import {RemoteSection,MetricValue} from './MetricsPanel.jsx';
const pillars={construction:['earned_progress_pct','spi','delay_days'],shop_drawings:['shop_approval_backlog','shop_backlog_max_age_days'],materials:['materials_overdue','material_delivery_vs_need_days'],payments:['payment_cash_vs_progress_pp']};
function DigestBody({data}){
 const[answer,setAnswer]=useState(data);useEffect(()=>setAnswer(data),[data]);
 useEffect(()=>{if(!answer.queue_url||!['QUEUED','RUNNING'].includes(answer.queue_status))return;let active=true,timer;async function poll(){try{const job=await request(answer.queue_url);if(!active)return;if(job.status==='DONE'){setAnswer({...job.result,queue_status:'DONE'});return;}if(['EXHAUSTED','EXPIRED'].includes(job.status)){setAnswer(current=>({...current,queue_status:job.status}));return;}}catch(e){if([403,404,410].includes(e.status)){if(active)setAnswer(current=>({...current,queue_status:'EXPIRED'}));return;}}if(active)timer=setTimeout(poll,5000);}timer=setTimeout(poll,5000);return()=>{active=false;clearTimeout(timer);};},[answer.queue_url,answer.queue_status]);
 return <div><p data-testid="digest-source">{t('exec.source')}: {answer.answer_source} · {answer.cache_hit?t('exec.cached'):t('exec.fresh')}</p>{answer.fallback&&<p role="status">{t('exec.fallback')}</p>}{answer.queue_status&&<p role="status">{t(`ai.queue.${answer.queue_status}`)}</p>}<pre style={{whiteSpace:'pre-wrap'}}>{answer.answer}</pre></div>;
}
export default function ExecutiveDashboard({projectId,metrics}){
 useLang();const[modelOff,setModelOff]=useState(true),base=`/projects/${projectId}/executive`;
 return <div data-testid="executive-dashboard"><div className="kpi-grid">{Object.entries(pillars).map(([pillar,keys])=><section className="pillar-card" data-testid="pillar-card" key={pillar}><h3>{t(`history.pillar.${pillar}`)}</h3>{keys.map(key=><p key={key}>{t(`metrics.${key}`)}: <MetricValue metric={metrics.find(m=>m.key===key)}/>{key==='material_delivery_vs_need_days'&&<small>{t('exec.need_date_missing')}</small>}</p>)}</section>)}</div>
 <RemoteSection title={t('exec.attention')} path={`/jobs/attention?project_id=${projectId}`} data-testid="executive-attention">{data=><div>{data.groups.map(group=><section key={group.key}><Link to={group.href}>{t(`att.group.${group.key}`)} · {group.count}</Link>{group.items.map(item=><p key={item.id}><Link to={item.href}>{item.code} · {item.label}</Link></p>)}</section>)}</div>}</RemoteSection>
 <label><input type="checkbox" checked={modelOff} onChange={e=>setModelOff(e.target.checked)}/>{t('exec.model_off')}</label>
 <RemoteSection key={`digest-${getLang()}-${modelOff}`} title={t('exec.digest')} path={`${base}/digest?locale=${getLang()}&model_off=${modelOff?'1':'0'}`} data-testid="executive-digest">{data=><DigestBody data={data}/>}</RemoteSection>
 <RemoteSection title={t('exec.timeline')} path={`${base}/timeline`} data-testid="executive-timeline">{data=>data.total?<table><tbody>{data.rows.map(r=><tr key={`${r.kind}-${r.id}`}><td>{r.created_at}</td><td><Link to={r.kind==='planner'?`/hq/plan-change?project=${projectId}&draft=${r.id}`:r.kind==='compression'?`/hq/progress?project=${projectId}`:r.kind==='suspension'?`/hq/suspensions?project=${projectId}`:`/hq/data-readiness?project=${projectId}`}>{t(`exec.kind.${r.kind}`)} {r.id}</Link></td><td>{r.status}</td><td>{r.reason}</td></tr>)}</tbody></table>:<p data-testid="timeline-empty">{t('exec.empty')}</p>}</RemoteSection>
 <RemoteSection title={t('exec.holds')} path={`${base}/holds`}>{data=><div><p>{t('susp.project')}: {data.lifecycle_state}</p>{data.rows.map(r=><p key={r.id}><Link to={`/hq/suspensions?project=${projectId}`}>{t(`susp.${r.scope}`)} {r.id} · {r.status} · {r.start_date} · {r.scope_ids.join(', ')}</Link></p>)}{!data.total&&<p>{t('exec.no_holds')}</p>}</div>}</RemoteSection>
 </div>;
}
