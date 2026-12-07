import { useProjectSelection } from '../hooks/useProjectSelection.js';
// Field Shell (mục 37 - tablet first, no hover, touch ≥ 44px)
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { t, useLang, setLang, getLang } from '../i18n/index.js';
import { useState, useEffect } from 'react';
import { getUser, setToken, setUser, auth, projects, request, defaultProjectId } from '../api/index.js';
import { loadOutbox, legacyOutboxCount, wireAutoFlush } from '../field/outbox.js';
import { ICON } from '../icons.jsx';
import ProjectPicker from './ProjectPicker.jsx';
import '../styles/field.css';
import '../styles/operations.css';

// Offline queue status bar (resolve: /field/sync — SERVER keeps, CLIENT applies).
function SyncStatusBar() {
  const [status, setStatus] = useState('SYNCED');
  const [queued, setQueued] = useState(0);
  useEffect(() => {
    const refresh = () => {
      try {
        const pending = loadOutbox().filter((i) => i.status === 'queued' || i.status === 'sending').length;
        setQueued(pending);
        setStatus(!navigator.onLine ? 'OFFLINE' : pending > 0 ? 'SAVED_LOCALLY'
          : legacyOutboxCount() > 0 ? 'LEGACY' : 'SYNCED');
      } catch { /* non-browser */ }
    };
    refresh();
    const handler = () => refresh();
    window.addEventListener('online', handler);
    window.addEventListener('offline', handler);
    window.addEventListener('pmo:outbox', handler);
    const t = setInterval(refresh, 5000);
    return () => {
      window.removeEventListener('online', handler);
      window.removeEventListener('offline', handler);
      window.removeEventListener('pmo:outbox', handler);
      clearInterval(t);
    };
  }, []);
  const labels = {
    OFFLINE: t('fsh.st_offline'),
    SAVED_LOCALLY: t('fsh.st_saved_local'),
    SYNCING: t('fsh.st_syncing'),
    SYNCED: t('fsh.st_synced_all'),
    LEGACY: t('outbox.legacy_notice'),
  };
  return (
    <div className={`sync-bar ${status.toLowerCase().replace('_', '-')}`}>
      <span><span className="dot" />{labels[status]}</span>
      <span>Queue: {queued}</span>
    </div>
  );
}

export default function FieldShell() {
  useLang(); // khung field: nhãn đổi ngay khi bấm [VI|EN]
  const user = getUser() || { full_name: 'Field' };
  const nav = useNavigate();
  const loc = useLocation();
  const [projectId, setProjectId] = useProjectSelection();
  const showBack = loc.pathname !== '/field' && loc.pathname !== '/field/home';

  useEffect(() => {
    wireAutoFlush();
    projects.list().then((list) => setProjectId((current) => current || defaultProjectId(list))).catch(() => {});
  }, [setProjectId]);

  function toggleLang() {
    const next = getLang() === 'vi' ? 'en' : 'vi';
    setLang(next);
    request('/me/locale', { method: 'PUT', body: { locale: next } }).catch(() => {});
  }

  async function logout() {
    try { await auth.logout(); } finally {
      setToken(null);
      setUser(null);
      nav('/login');
    }
  }

  return (
    <div className="field-shell">
      <header className="field-header">
        <div className="brand">
          <div className="logo">O</div>
          <div className="text">
            <h1>O-NEXUS Field</h1>
            <div className="role">{user.full_name || user.email} · {user.role}</div>
          </div>
        </div>
        <div className="field-project-context"><ProjectPicker value={projectId} onChange={setProjectId} placeholder={t('opsui.project_context')} /></div>
        <div className="field-header-actions">
          <button className="field-icon-btn field-language-toggle" onClick={toggleLang} title={getLang() === 'vi' ? t('shell.to_en') : t('shell.to_vi')} aria-label={getLang() === 'vi' ? t('shell.to_en') : t('shell.to_vi')}>
            {getLang() === 'vi' ? 'EN' : 'VI'}
          </button>
        {showBack ?
          <button className="field-back" onClick={() => nav(-1)} title={t('fld.btn_back_plain')}>
            <ICON.back size={14} /><span className="field-action-label">{t('fld.btn_back_plain')}</span>
          </button> :
          <button className="field-back" onClick={logout} title={t('fsh.btn_logout')}>
            <ICON.logout size={14} /><span className="field-action-label">{t('fsh.btn_logout')}</span></button>
        }
        </div>
      </header>
      <SyncStatusBar />
      <div className="field-content">
        <Outlet key={`${loc.pathname}:${projectId || 'all'}`} />
      </div>
    </div>
  );
}
