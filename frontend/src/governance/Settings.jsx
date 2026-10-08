import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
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
 useLang();const [projectId]=useProjectSelection(),[features,setFeatures]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const user=getUser()||{},role=user.is_ceo?'CEO':String(user.role||'').toUpperCase(),hidden=ROLE_HIDE[role]||[];
 useEffect(()=>{let active=true;setError('');request('/me/entitlements').then(r=>{if(active)setFeatures(r.features||[]);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[retry]);
 return <div data-testid="settings-hub"><div className="page-header"><div><h1>{t('ux.settings')}</h1><p className="meta">{t('ux.settings_hint')}</p></div></div>
 {error?<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>{t('opsui.retry')}</button></p>:features===null?<p role="status">{t('opsui.loading')}</p>:<div className="pillar-grid settings-grid">{sections.map(([title,links])=>{const visible=links.filter(([path,,feature])=>!hidden.includes(path)&&(!feature||features.includes(feature)));return visible.length?<section className="section" key={title}><h2>{t(title)}</h2>{visible.map(([path,label])=><Link key={path} className="settings-link" to={`/hq/${path}${projectId?'?project='+projectId:''}`}>{t(label)} <span aria-hidden="true">→</span></Link>)}</section>:null;})}</div>}
 </div>;
}
