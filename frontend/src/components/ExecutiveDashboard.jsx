import {useState} from 'react';
import {Link} from 'react-router-dom';
import {t,useLang,getLang} from '../i18n/index.js';
import {RemoteSection,MetricValue} from './MetricsPanel.jsx';
const pillars={construction:['earned_progress_pct','spi','delay_days'],shop_drawings:['shop_approval_backlog'],materials:['materials_overdue'],payments:['payment_cash_vs_progress_pp']};
export default function ExecutiveDashboard({projectId,metrics}){
 useLang();const[modelOff,setModelOff]=useState(true),base=`/projects/${projectId}/executive`;
 return <div data-testid="executive-dashboard"><div className="kpi-grid">{Object.entries(pillars).map(([pillar,keys])=><section className="pillar-card" data-testid="pillar-card" key={pillar}><h3>{t(`history.pillar.${pillar}`)}</h3>{keys.map(key=><p key={key}>{t(`metrics.${key}`)}: <MetricValue metric={metrics.find(m=>m.key===key)}/></p>)}</section>)}</div>
 <RemoteSection title={t('exec.attention')} path={`/jobs/attention?project_id=${projectId}`} data-testid="executive-attention">{data=><div>{data.groups.map(group=><section key={group.key}><Link to={group.href}>{t(`att.group.${group.key}`)} · {group.count}</Link>{group.items.map(item=><p key={item.id}><Link to={item.href}>{item.code} · {item.label}</Link></p>)}</section>)}</div>}</RemoteSection>
 <label><input type="checkbox" checked={modelOff} onChange={e=>setModelOff(e.target.checked)}/>{t('exec.model_off')}</label>
 <RemoteSection key={`digest-${getLang()}-${modelOff}`} title={t('exec.digest')} path={`${base}/digest?locale=${getLang()}&model_off=${modelOff?'1':'0'}`} data-testid="executive-digest">{data=><div><p data-testid="digest-source">{t('exec.source')}: {data.answer_source} · {data.cache_hit?t('exec.cached'):t('exec.fresh')}</p>{data.fallback&&<p role="status">{t('exec.fallback')}</p>}<pre style={{whiteSpace:'pre-wrap'}}>{data.answer}</pre></div>}</RemoteSection>
 <RemoteSection title={t('exec.timeline')} path={`${base}/timeline`} data-testid="executive-timeline">{data=>data.total?<table><tbody>{data.rows.map(r=><tr key={`${r.kind}-${r.id}`}><td>{r.created_at}</td><td><Link to={r.kind==='planner'?`/hq/plan-change?project=${projectId}&draft=${r.id}`:r.kind==='compression'?`/hq/progress?project=${projectId}`:r.kind==='suspension'?`/hq/suspensions?project=${projectId}`:`/hq/data-readiness?project=${projectId}`}>{t(`exec.kind.${r.kind}`)} {r.id}</Link></td><td>{r.status}</td><td>{r.reason}</td></tr>)}</tbody></table>:<p data-testid="timeline-empty">{t('exec.empty')}</p>}</RemoteSection>
 <RemoteSection title={t('exec.holds')} path={`${base}/holds`}>{data=><div><p>{t('susp.project')}: {data.lifecycle_state}</p>{data.rows.map(r=><p key={r.id}><Link to={`/hq/suspensions?project=${projectId}`}>{t(`susp.${r.scope}`)} {r.id} · {r.status} · {r.start_date} · {r.scope_ids.join(', ')}</Link></p>)}{!data.total&&<p>{t('exec.no_holds')}</p>}</div>}</RemoteSection>
 </div>;
}
