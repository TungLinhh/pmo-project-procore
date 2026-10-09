// App Shell (UI-002) - role-based sidebar, icon đơn sắc
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { getUser, setToken, setUser, request, requestPage, auth } from '../api/index.js';
import { t, useLang, setLang, getLang } from '../i18n/index.js';
import { ICON } from '../icons.jsx';
import BellDropdown from './BellDropdown.jsx';
import '../styles/hq.css';
import '../styles/operations.css';
import { ROLE_HIDE } from './navigation-access.js';
import ProjectPicker from './ProjectPicker.jsx';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import DatabaseReadinessNotice from './DatabaseReadinessNotice.jsx';
import { formatApiTime } from '../utils/datetime.js';
import WorkspaceTabs from './WorkspaceTabs.jsx';
import { settingsPageForPath } from '../governance/settings-pages.js';
import { dataPageLabelForPath } from '../hq/data-catalog-definitions.js';

const WORKSPACES = [
  { id: 'control', to: '/hq', labelKey: 'nav.control_center', icon: ICON.dashboard, routes: ['/hq'] },
  { id: 'alerts', to: '/hq/attention', labelKey: 'workspace.alerts', icon: ICON.issues, badge: 'alerts', routes: ['/hq/attention', '/hq/issues'], tabs: [
    { to: '/hq/attention', labelKey: 'nav.attention' },
    { to: '/hq/issues', labelKey: 'nav.issues' },
  ] },
  { id: 'progress', to: '/hq/progress', labelKey: 'workspace.progress', icon: ICON.progress, routes: ['/hq/progress', '/hq/manpower', '/hq/qa', '/field/daily-report'], tabs: [
    { to: '/hq/progress', labelKey: 'workspace.schedule' },
    { to: '/hq/manpower', labelKey: 'nav.manpower' },
    { to: '/field/daily-report', labelKey: 'workspace.daily_log' },
    { to: '/hq/qa', labelKey: 'nav.qa' },
  ] },
  { id: 'shop', to: '/hq/shop', labelKey: 'nav.shop', icon: ICON.shop, routes: ['/hq/shop'] },
  { id: 'materials', to: '/hq/materials', labelKey: 'nav.materials', icon: ICON.materials, routes: ['/hq/materials'] },
  { id: 'payment', to: '/hq/payment', labelKey: 'nav.payment', icon: ICON.payment, routes: ['/hq/payment'] },
  { id: 'assistant', to: '/hq/assistant', labelKey: 'nav.assistant', icon: ICON.search, flag: 'ai-assistant', routes: ['/hq/assistant'] },
  { id: 'decisions', to: '/hq/plan-change', labelKey: 'workspace.decisions', icon: ICON.calendar, badge: 'approvals', routes: ['/hq/plan-change', '/hq/suspensions', '/hq/approval'], tabs: [
    { to: '/hq/plan-change', labelKey: 'planner.title' },
    { to: '/hq/suspensions', labelKey: 'susp.title' },
    { to: '/hq/approval', labelKey: 'nav.approval' },
  ] },
  { id: 'data', to: '/hq/data', labelKey: 'workspace.data', icon: ICON.database, pinned: true, routes: ['/hq/data', '/hq/projects', '/hq/uploads', '/hq/data-readiness', '/hq/bim', '/hq/otd'] },
  { id: 'settings', to: '/hq/settings/ai-models', labelKey: 'ux.settings', icon: ICON.settings, pinned: true,
    routes: ['/hq/settings', '/hq/notifications', '/hq/audit', '/hq/ai-config', '/hq/health-config', '/hq/approval-chains', '/hq/master-data', '/hq/security', '/hq/data-security', '/hq/ops', '/hq/backups'] },
];

const pathMatches = (path, route) => route === '/hq'
  ? path === route
  : path === route || path.startsWith(`${route}/`);
const workspaceForPath = (path) => WORKSPACES.find((workspace) => workspace.routes.some((route) => pathMatches(path, route)));
const tabForPath = (workspace, path) => workspace?.tabs?.find((tab) => pathMatches(path, tab.to));

// Sidebar visibility per role (server still enforces everything).


export default function HqShell() {
  const user = getUser() || { full_name: 'Guest', role: 'PMO' };
  const role = (user.is_ceo ? 'CEO' : (user.role || 'PMO')).toUpperCase();
  const hide = ROLE_HIDE[role] || [];
  const nav = useNavigate();
  const location = useLocation();
  const [projectId, setProjectId] = useProjectSelection();
  // Task 10 i18n: subscribe ngon ngu de re-render nav khi toggle.
  useLang();

  // Plan entitlements (Small/Mid/Enterprise): hide enterprise-only nav items for
  // lower plans. Backend requireFeature() still enforces — this is UX only.
  // Default: show everything until entitlements load (no flicker-deny).
  const [isDemo,setIsDemo]=useState(false);
  useEffect(()=>{request('/demo-info').then(r=>setIsDemo(r.is_demo===true)).catch(()=>{});},[]);
  const [counts,setCounts]=useState({});
  useEffect(() => {
    let live = true;
    setCounts({});
    if (!projectId) return undefined;
    const load = async () => {
      try {
        const [attention, issues, shop, materials, payments] = await Promise.all([
          request(`/jobs/attention?project_id=${projectId}`),
          requestPage(`/projects/${projectId}/issues?status=OPEN&limit=1`),
          requestPage(`/shop-drawings?project_id=${projectId}&status=SUBMITTED&limit=1`),
          requestPage(`/material-submittals?project_id=${projectId}&status=SUBMITTED&limit=1`),
          requestPage(`/projects/${projectId}/payment-requests?status=PENDING&limit=1`),
        ]);
        const groupCounts = Array.isArray(attention?.groups) ? attention.groups.map((group) => group.count) : null;
        const alertCount = groupCounts?.every(Number.isFinite) && Number.isFinite(issues.total)
          ? groupCounts.reduce((total, count) => total + count, 0) + issues.total
          : null;
        const approvalTotals = [shop.total, materials.total, payments.total];
        const approvalCount = approvalTotals.every(Number.isFinite)
          ? approvalTotals.reduce((total, count) => total + count, 0)
          : null;
        if (live) setCounts({ alerts: alertCount, approvals: approvalCount });
      } catch { /* A denied or failed count stays unavailable, never zero. */ }
    };
    load();
    const timer = setInterval(load, 30000);
    return () => { live = false; clearInterval(timer); };
  }, [projectId]);
  const [features, setFeatures] = useState(null);
  const [plan, setPlan] = useState('');
  const [accessError, setAccessError] = useState('');
  const [accessRetry, setAccessRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setAccessError('');
    request('/me/entitlements')
      .then((j) => { if (live && Array.isArray(j?.features)) { setFeatures(j.features); setPlan(j.plan || ''); } })
      .catch(e => { if (live) setAccessError(e.message); });
    return () => { live = false; };
  }, [accessRetry]);

  // Theme: light/dark (lưu localStorage theo mặc định)
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('pmo_theme') || 'light'; } catch { return 'light'; }
  });
  useEffect(() => {
    document.body.classList.toggle('theme-dark', theme === 'dark');
    try { localStorage.setItem('pmo_theme', theme); } catch {}
  }, [theme]);

  // T19 sidebar: rail 64px mặc định, overlay 240px khi hover/focus/pin — không
  // bao giờ đẩy layout (content bounding box không đổi). Pin lưu theo user.
  const userKey = user?.id ?? user?.email ?? 'guest';
  const pinStorageKey = `pmo_sidebar_pin:${userKey}`;
  const [pinned, setPinned] = useState(() => {
    try { return localStorage.getItem(pinStorageKey) === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { setPinned(localStorage.getItem(pinStorageKey) === '1'); } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey]);
  const togglePin = () => setPinned((prev) => {
    const next = !prev;
    try { localStorage.setItem(pinStorageKey, next ? '1' : '0'); } catch {}
    if (!next) setHoverOpen(false);
    return next;
  });
  const [hoverOpen, setHoverOpen] = useState(false);
  const enterTimer = useRef(null);
  const leaveTimer = useRef(null);
  const asideRef = useRef(null);
  const hamburgerRef = useRef(null);
  // Dọn timers khi unmount — hover kẹt là overlay ma.
  useEffect(() => () => { clearTimeout(enterTimer.current); clearTimeout(leaveTimer.current); }, []);
  const overlayOpen = pinned || hoverOpen;
  const openSoon = () => {
    clearTimeout(leaveTimer.current);
    clearTimeout(enterTimer.current);
    enterTimer.current = setTimeout(() => setHoverOpen(true), 150);
  };
  const closeSoon = () => {
    clearTimeout(enterTimer.current);
    clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setHoverOpen(false), 250);
  };
  const cancelClose = () => clearTimeout(leaveTimer.current);
  const onAsideKeyDown = (e) => {
    if (e.key === 'Escape' && !pinned) {
      clearTimeout(enterTimer.current);
      clearTimeout(leaveTimer.current);
      setHoverOpen(false);
    }
  };
  const onAsideFocus = () => {
    clearTimeout(enterTimer.current);
    clearTimeout(leaveTimer.current);
    setHoverOpen(true);
  };
  const onAsideBlur = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) closeSoon();
  };
  // Đóng hover khi chuyển route (không mang overlay sang màn khác).
  useEffect(() => { setHoverOpen(false); }, [location.pathname]);

  // Mobile drawer state - mặc định ẩn trên mobile, độc lập pin desktop
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Auto-close drawer khi route thay đổi (location từ useLocation — reactive)
  useEffect(() => { setDrawerOpen(false); }, [location.pathname]);
  // T19: drawer trap focus + Esc + trả focus về nút mở (không hover trên mobile).
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const aside = asideRef.current;
    const prev = document.activeElement;
    try { aside?.querySelector('.drawer-close')?.focus(); } catch {}
    const onKey = (e) => {
      if (e.key === 'Escape') { setDrawerOpen(false); return; }
      if (e.key !== 'Tab' || !aside) return;
      const items = [...aside.querySelectorAll('a[href],button:not([disabled])')].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      try { if (prev && prev.focus) prev.focus(); } catch {}
    };
  }, [drawerOpen]);

  const [lastTabs, setLastTabs] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('pmo_workspace_last_tab') || '{}');
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  });
  // Task 10 i18n: lan dau vao app, neu chua chon tay thi theo locale server.
  useEffect(() => {
    try {
      if (localStorage.getItem('pmo_lang')) return;
    } catch { /* non-browser */ }
    request('/auth/me')
      .then((j) => { if (j?.user?.locale === 'en' || j?.user?.locale === 'vi') setLang(j.user.locale); })
      .catch(() => {});
  }, []);
  const rememberTab = (workspaceId, path) => setLastTabs((previous) => {
    if (previous[workspaceId] === path) return previous;
    const next = { ...previous, [workspaceId]: path };
    try { localStorage.setItem('pmo_workspace_last_tab', JSON.stringify(next)); } catch {}
    return next;
  });
  const activeWorkspace = workspaceForPath(location.pathname);
  const activeTab = tabForPath(activeWorkspace, location.pathname);
  const activeSettingsPage = activeWorkspace?.id === 'settings' ? settingsPageForPath(location.pathname) : null;
  const activeDataPageLabel = activeWorkspace?.id === 'data' ? dataPageLabelForPath(location.pathname) : null;
  useEffect(() => {
    if (activeWorkspace && activeTab) rememberTab(activeWorkspace.id, activeTab.to);
    // rememberTab is stable in behavior and intentionally omitted to avoid a write loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspace?.id, activeTab?.to]);
  async function logout() {
    try { await auth.logout(); } finally {
      setToken(null);
      setUser(null);
      nav('/login');
    }
  }

  // Task 10 i18n: toggle VI/EN + luu server (fire-and-forget).
  function toggleLang() {
    const next = getLang() === 'vi' ? 'en' : 'vi';
    setLang(next);
    request('/me/locale', { method: 'PUT', body: { locale: next } }).catch(() => {});
  }

  const initials = (user.full_name || user.email || '?').split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();
  // U2: giờ dữ liệu thật do màn hình dispatch (pmo:data-loaded). Chưa có thì
  // không hiển thị gì — không dùng giờ render để giả làm "đã đồng bộ".
  const [dataAt, setDataAt] = useState(null);
  useEffect(() => {
    setDataAt(null);
    const onData = (e) => { try { setDataAt(new Date(e.detail?.at || Date.now())); } catch {} };
    window.addEventListener('pmo:data-loaded', onData);
    return () => window.removeEventListener('pmo:data-loaded', onData);
  }, [location.pathname, projectId]);
  const dataAtStr = dataAt ? formatApiTime(dataAt) : null;

  const isPathAvailable = (path, tab = {}) => {
    const segment = path.split('/').filter(Boolean)[1] || '';
    return (!tab.hidden || !hide.includes(tab.hidden)) && !hide.includes(segment) && (!tab.flag || features === null || features.includes(tab.flag));
  };
  const visibleWorkspaces = WORKSPACES.filter((workspace) => (
    (!workspace.flag || features === null || features?.includes(workspace.flag)) &&
    (workspace.tabs ? workspace.tabs.some((tab) => isPathAvailable(tab.to, tab)) : workspace.routes.some((path) => isPathAvailable(path)))
  ));
  const navTarget = (workspace) => {
    const availableTabs = (workspace.tabs || []).filter((tab) => isPathAvailable(tab.to, tab));
    const remembered = lastTabs[workspace.id];
    const target = availableTabs.some((tab) => tab.to === remembered) ? remembered : availableTabs[0]?.to || workspace.to;
    return projectId ? `${target}?project=${projectId}` : target;
  };
  const workspaceTabs = (activeWorkspace?.tabs || [])
    .filter((tab) => isPathAvailable(tab.to, tab))
    .map((tab) => ({
      ...tab,
      label: t(tab.labelKey),
      testId: 'workspace-tab',
      to: projectId ? `${tab.to}?project=${projectId}` : tab.to,
      originalTo: tab.to,
    }));
  return (
    <div className="shell rail">
      <a className="skip-link" href="#workspace-content">{t('opsui.skip_content')}</a>
      {/* Mobile hamburger - chỉ hiện <768px */}
      <button
        ref={hamburgerRef}
        className="shell-hamburger"
        onClick={() => setDrawerOpen(true)}
        aria-label={t('shell.open_menu')}
        title={t('shell.open_menu')}
      >
        <ICON.menu size={18} />
      </button>

      {/* Mobile drawer overlay */}
      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}

      <aside ref={asideRef} className={`shell-sidebar${drawerOpen ? ' open' : ''}`}
        onMouseEnter={openSoon} onMouseLeave={closeSoon}
        onFocus={onAsideFocus} onBlur={onAsideBlur} onKeyDown={onAsideKeyDown}>
        <div className="shell-brand">
          {/* Logo công ty chưa có — khi rail chỉ hiện nút mở, tránh logo trùng
              chỗ với nút và tạo cảm giác vướng nhau. */}
          <div className="logo">O</div>
          <div className="text">
            <span className="name">O-NEXUS</span>
            <span className="sub">{t('shell.sub_product')}</span>
          </div>
          {/* T19: nút ghim overlay (per-user). Tạm dùng nhãn expand/collapse có
              sẵn — wording Ghim/Bỏ ghim chờ đợt i18n. */}
          <button
            className="rail-toggle"
            data-testid="sidebar-pin"
            onClick={togglePin}
            aria-label={pinned ? t('shell.menu_collapse') : t('shell.menu_expand')}
            aria-pressed={pinned}
            title={pinned ? t('shell.menu_collapse') : t('shell.menu_expand')}
          >
            <span className="rail-toggle-icon">
              {pinned ? <ICON.chevron size={14} /> : <ICON.menu size={15} />}
            </span>
          </button>
          {/* Close button - chỉ hiện trong drawer mode (mobile) */}
          <button className="drawer-close" onClick={() => setDrawerOpen(false)} aria-label={t('shell.close_menu')}>
            <ICON.close size={16} />
          </button>
        </div>
        <nav className="shell-menu" aria-label={t('workspace.navigation')} onClick={() => setDrawerOpen(false)} inert={overlayOpen ? true : undefined}>
          <div className="shell-menu-main">
            {visibleWorkspaces.filter((workspace) => !workspace.pinned).map((workspace) => {
              const Icon = workspace.icon;
              const count = workspace.badge ? counts[workspace.badge] : null;
              const badgeHint = workspace.badge === 'alerts' ? t('workspace.badge_alerts') : t('workspace.badge_approvals');
              const badgeTitle = count == null ? t(workspace.labelKey) : `${count} ${t('workspace.badge_items')}. ${badgeHint}`;
              return (
                <NavLink key={workspace.id} to={navTarget(workspace)} end={workspace.id === 'control'} data-testid="workspace-nav-item" data-workspace-id={workspace.id}
                  title={badgeTitle} aria-label={count == null ? t(workspace.labelKey) : `${t(workspace.labelKey)}, ${count} ${t('workspace.badge_items')}`}>
                  <span className="workspace-nav-icon"><Icon size={17} />
                    {count != null && count > 0 && <small className="workspace-nav-badge" data-testid="workspace-nav-badge" title={badgeTitle} aria-label={badgeTitle}>{count > 99 ? '99+' : count}</small>}
                  </span>
                  <span className="workspace-nav-label">{t(workspace.labelKey)}</span>
                </NavLink>
              );
            })}
          </div>
          <div className="shell-menu-pinned">
            {visibleWorkspaces.filter((workspace) => workspace.pinned).map((workspace) => {
              const Icon = workspace.icon;
              return (
                <NavLink key={workspace.id} to={navTarget(workspace)} end={workspace.id === 'control'} data-testid="workspace-nav-item" data-workspace-id={workspace.id}
                  title={t(workspace.labelKey)} aria-label={t(workspace.labelKey)}>
                  <span className="workspace-nav-icon"><Icon size={17} /></span>
                  <span className="workspace-nav-label">{t(workspace.labelKey)}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
        <div className="shell-footer">
          <div className="shell-avatar">{initials}</div>
          <div className="shell-user">
            <div className="shell-user-name">{user.full_name || user.email}</div>
            <div className="shell-user-role">{user.is_ceo ? 'CEO' : user.role}{plan ? ` · ${plan}` : ''}</div>
          </div>
          <button className="field-icon-btn" style={{ padding: '4px 8px', minHeight: 28, fontSize: 11 }} onClick={logout} title={t('shell.logout')}>
            <ICON.logout size={13} />
          </button>
        </div>
      </aside>
      {/* T19: overlay 240px khi hover/focus/pin — fixed, không đẩy layout nên
          content bounding box không đổi. Ẩn trên mobile (drawer riêng). */}
      <div className="shell-nav-overlay" hidden={!overlayOpen} data-testid="sidebar-overlay"
        onMouseEnter={cancelClose} onMouseLeave={closeSoon}>
        <nav className="shell-menu shell-menu-full" aria-label={t('workspace.navigation')}>
          <div className="shell-menu-main">
            {visibleWorkspaces.filter((workspace) => !workspace.pinned).map((workspace) => {
              const Icon = workspace.icon;
              const count = workspace.badge ? counts[workspace.badge] : null;
              const badgeHint = workspace.badge === 'alerts' ? t('workspace.badge_alerts') : t('workspace.badge_approvals');
              const badgeTitle = count == null ? t(workspace.labelKey) : `${count} ${t('workspace.badge_items')}. ${badgeHint}`;
              return (
                <NavLink key={workspace.id} to={navTarget(workspace)} end={workspace.id === 'control'} data-testid="workspace-nav-item" data-workspace-id={workspace.id}
                  title={badgeTitle} aria-label={count == null ? t(workspace.labelKey) : `${t(workspace.labelKey)}, ${count} ${t('workspace.badge_items')}`}>
                  <span className="workspace-nav-icon"><Icon size={17} />
                    {count != null && count > 0 && <small className="workspace-nav-badge" data-testid="workspace-nav-badge" title={badgeTitle} aria-label={badgeTitle}>{count > 99 ? '99+' : count}</small>}
                  </span>
                  <span className="workspace-nav-label">{t(workspace.labelKey)}</span>
                </NavLink>
              );
            })}
          </div>
          <div className="shell-menu-pinned">
            {visibleWorkspaces.filter((workspace) => workspace.pinned).map((workspace) => {
              const Icon = workspace.icon;
              return (
                <NavLink key={workspace.id} to={navTarget(workspace)} end={workspace.id === 'control'} data-testid="workspace-nav-item" data-workspace-id={workspace.id}
                  title={t(workspace.labelKey)} aria-label={t(workspace.labelKey)}>
                  <span className="workspace-nav-icon"><Icon size={17} /></span>
                  <span className="workspace-nav-label">{t(workspace.labelKey)}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      </div>
      <div className="shell-main">
        <div className="shell-header">
          <nav className="workspace-heading" aria-label={t('workspace.breadcrumb')} data-testid="workspace-breadcrumb">
            {!activeTab && !activeSettingsPage && activeWorkspace?.id !== 'data' && <><span>{t('nav.projects')}</span><ICON.chevron size={13} /></>}
            <span>{activeWorkspace ? t(activeWorkspace.labelKey) : t('shell.title')}</span>
            {activeTab && <><ICON.chevron size={13} /><span aria-current="page">{t(activeTab.labelKey)}</span></>}
            {!activeTab && activeSettingsPage && <><ICON.chevron size={13} /><span aria-current="page">{t(activeSettingsPage.labelKey)}</span></>}
            {!activeTab && activeDataPageLabel && <><ICON.chevron size={13} /><span aria-current="page">{t(activeDataPageLabel)}</span></>}
          </nav>
          <div className="workspace-project"><ProjectPicker value={projectId} onChange={setProjectId} allowAll={location.pathname === '/hq/assistant'} placeholder={t('opsui.project_context')} /></div>
          <div className="shell-header-right">{isDemo&&<span data-testid="demo-badge" className="badge" title="DEMO/SYNTHETIC">{t('demo.data_badge')}</span>}
            {dataAtStr && <span className="shell-freshness"><span className="dot" />{t('shell.synced')} {dataAtStr}</span>}
            <button
              className="field-icon-btn"
              onClick={toggleLang}
              title={getLang() === 'vi' ? t('shell.to_en') : t('shell.to_vi')}
              style={{ background: 'transparent', border: '1px solid var(--c-border)', borderRadius: 6, padding: '4px 8px', cursor: 'pointer', fontSize: 11, fontWeight: 700 }}
            >
              {getLang() === 'vi' ? 'EN' : 'VI'}
            </button>
            <button
              className="field-icon-btn theme-toggle"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              title={theme === 'dark' ? t('shell.light') : t('shell.dark')}
              style={{ background: 'transparent', border: '1px solid var(--c-border)', borderRadius: 6, padding: '4px 8px', cursor: 'pointer' }}
            >
              {theme === 'dark' ? <ICON.sun size={14} /> : <ICON.moon size={14} />}
            </button>
            <BellDropdown />
          </div>
        </div>
        <DatabaseReadinessNotice />
        {accessError && <div className="workspace-access-error" role="alert">{t('opsui.access_failed')} <button className="btn-text" onClick={() => setAccessRetry(n => n + 1)}>{t('opsui.retry')}</button></div>}
        <div className="shell-content" id="workspace-content" tabIndex={-1}>
          {activeWorkspace?.tabs && <WorkspaceTabs tabs={workspaceTabs} onTabChange={(tab) => rememberTab(activeWorkspace.id, tab.originalTo)} />}
          <div data-testid="workflow-frame" className="workflow-frame"><Outlet key={`${location.pathname}:${projectId || 'all'}`} /></div>
        </div>
      </div>
    </div>
  );
}
