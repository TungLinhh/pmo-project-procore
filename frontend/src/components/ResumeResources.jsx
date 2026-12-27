import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';

import {requestPage} from '../api/index.js';
import {t,useLang} from '../i18n/index.js';
import PageState from './PageState.jsx';
import {formatApiNumber} from '../utils/datetime.js';
export default function ResumeResources({projectId,draftId}) {
 useLang();const [offset,setOffset]=useKeyedState(`${projectId}:${draftId}`,0);const number=(value,options)=>value==null?t('g.no_data'):formatApiNumber(value,options);
 const {data:page,error}=useAsyncResource(`${projectId}:${draftId}:${offset}`,signal=>requestPage(`/projects/${projectId}/planner-drafts/${draftId}/resources?limit=25&offset=${offset}`,{signal}));
 if(error)return <PageState kind="error" reason={error.message}/>;if(!page)return <PageState kind="loading"/>;
 return <section data-testid="resume-resources"><h3>{t('demo.resume_resources')}</h3>{!page.rows.length?<PageState kind="empty"/>:<>
  <div className="table-wrap resume-resource-table"><table><thead><tr><th scope="col">{t('susp.resource_activity')}</th><th scope="col">{t('planner.people_per_day')}</th><th scope="col">{t('susp.remobilization_days')}</th><th scope="col">{t('susp.ramp_up')}</th></tr></thead><tbody>{page.rows.map(r=><tr key={r.activity_id}><td>{r.activity_id}</td><td>{number(r.required_daily_workers, {maximumFractionDigits: 2})}</td><td>{number(r.remobilization_days)}</td><td>{number(r.ramp_up_days)} × {number(r.ramp_up_factor, {maximumFractionDigits: 2})}</td></tr>)}</tbody></table></div>
  <div className="resume-resource-cards">{page.rows.map(r=><article className="resume-resource-card" key={r.activity_id}><h4>{t('susp.resource_activity')} {r.activity_id}</h4><dl><div><dt>{t('planner.people_per_day')}</dt><dd>{number(r.required_daily_workers, {maximumFractionDigits: 2})}</dd></div><div><dt>{t('susp.remobilization_days')}</dt><dd>{number(r.remobilization_days)}</dd></div><div><dt>{t('susp.ramp_up')}</dt><dd>{number(r.ramp_up_days)} × {number(r.ramp_up_factor, {maximumFractionDigits: 2})}</dd></div></dl></article>)}</div>
  {page.total > page.rows.length && <div className="table-page-actions"><button disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-25))}>{t('history.previous')}</button><span>{formatApiNumber(offset + 1)}–{formatApiNumber(Math.min(offset + page.rows.length, page.total))} / {formatApiNumber(page.total)}</span><button disabled={offset+page.rows.length>=page.total} onClick={()=>setOffset(n=>n+25)}>{t('history.next')}</button></div>}
 </>}</section>;
}
