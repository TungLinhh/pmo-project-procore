import {useEffect,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import AiConfig from './AiConfig.jsx';
import MasterDataList from './MasterDataList.jsx';
import ChainConfig from './ChainConfig.jsx';
import HealthConfig from './HealthConfig.jsx';
import Ops from './Ops.jsx';
import Security from './Security.jsx';
import DataSecurity from './DataSecurity.jsx';
import Backup from './Backup.jsx';
const views={'ai-config':AiConfig,'master-data':MasterDataList,'approval-chains':ChainConfig,'health-config':HealthConfig,ops:Ops,security:Security,'data-security':DataSecurity,backups:Backup};
import {getUser,request} from '../api/index.js';
import {useProjectSelection} from '../hooks/useProjectSelection.js';
import {ROLE_HIDE} from '../components/navigation-access.js';
import {t,useLang} from '../i18n/index.js';
const sections=[
 ['ux.settings_ai',[['ai-config','nav.ai_config','ai-assistant']]],
 ['ux.settings_data',[['master-data','nav.master_data']]],
 ['ux.settings_workflow',[['approval-chains','nav.approval_chains','chains'],['health-config','nav.health_config']]],
 ['ux.settings_operations',[['ops','nav.ops'],['security','nav.security'],['data-security','nav.data_security'],['backups','nav.backups']]],
];
export default function Settings(){
 useLang();const [params,setParams]=useSearchParams();const selected=params.get('section')||'ai-config';const active=sections.findIndex(([,links])=>links.some(([path])=>path===selected));const View=views[selected];const [projectId]=useProjectSelection(),[features,setFeatures]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const user=getUser()||{},role=user.is_ceo?'CEO':String(user.role||'').toUpperCase(),hidden=ROLE_HIDE[role]||[];
 useEffect(()=>{let active=true;setError('');request('/me/entitlements').then(r=>{if(active)setFeatures(r.features||[]);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[retry]);
 const visibleGroups=sections.map(([title,links],index)=>({title,index,links:links.filter(([path,,feature])=>!hidden.includes(path)&&(!feature||features?.includes(feature)))})).filter(g=>g.links.length);
 const allowed=visibleGroups.some(g=>g.links.some(([path])=>path===selected));
 return <div data-testid="settings-hub">
 <nav className="tabs" role="tablist" aria-label={t('ux.settings')}>{visibleGroups.map(g=><button key={g.title} role="tab" aria-selected={active===g.index} className={active===g.index?'active':''} onClick={()=>setParams({...(projectId?{project:projectId}:{}),section:g.links[0][0]})}>{t(g.title)}</button>)}</nav>
 {error?<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>{t('opsui.retry')}</button></p>:features===null?<p role="status">{t('opsui.loading')}</p>:<section role="tabpanel">
 <nav className="filter-bar">{visibleGroups.find(g=>g.index===active)?.links.map(([path,label])=><Link key={path} className="settings-link" aria-current={path===selected?'page':undefined} to={`/hq/settings?section=${path}${projectId?'&project='+projectId:''}`}>{t(label)}</Link>)}</nav>
 {allowed&&View?<View/>:<div className="empty"><h1>{t('ux.settings')}</h1>{t('opsui.unavailable')}</div>}
 </section>}
 </div>;
}
