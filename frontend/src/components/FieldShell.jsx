import { useProjectSelection } from '../hooks/useProjectSelection.js';
// Field Shell (mục 37 - tablet first, no hover, touch ≥ 44px)
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { t, useLang, setLang, getLang } from '../i18n/index.js';
import { useState, useEffect, useRef } from 'react';
import { getUser, setToken, setUser, auth, projects, request, defaultProjectId } from '../api/index.js';
import { ICON } from '../icons.jsx';
import ProjectPicker from './ProjectPicker.jsx';
import BackButton from './BackButton.jsx';
import '../styles/field.css';
import '../styles/operations.css';

// Online-only field app: nothing is queued on the device, so the bar must not
// promise a later sync. It only warns while the connection is down.
function OfflineNotice() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  if (online) return null;
  return (
    <div className="sync-bar offline" role="status">
      <span><span className="dot" />{t('fsh.st_offline')}</span>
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

  // Chạy MỘT lần lúc shell mở: `setProjectId` đổi identity khi search params
  // đổi, nên để nó trong deps sẽ lặp vô hạn (mỗi vòng spawn thêm một promise
  // rồi promise cũ resolve với `navigate` của route cũ). Ref giữ setter mới
  // nhất; functional update tự giữ lựa chọn người dùng đã đặt.
  const setProject = useRef(setProjectId);
  useEffect(() => { setProject.current = setProjectId; }, [setProjectId]);
  useEffect(() => {
    let active = true;
    projects.list()
      .then((list) => { if (active) setProject.current((current) => current || defaultProjectId(list)); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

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
          <BackButton
            fallbackTo={projectId ? `/field?project=${projectId}` : '/field'}
            label={t('fld.btn_back_plain')}
            className="field-back"
            alwaysShow={true}
            testId="field-back-button"
          /> :
          <button className="field-back" onClick={logout} title={t('fsh.btn_logout')}>
            <ICON.logout size={14} /><span className="field-action-label">{t('fsh.btn_logout')}</span></button>
        }
        </div>
      </header>
      <OfflineNotice />
      <div className="field-content">
        <Outlet key={`${loc.pathname}:${projectId || 'all'}`} />
      </div>
    </div>
  );
}
