// App Shell (UI-002) - role-based sidebar, icon đơn sắc
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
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
import { usePermissions } from '../hooks/usePermission.js';
import DatabaseReadinessNotice from './DatabaseReadinessNotice.jsx';
import { formatApiTime } from '../utils/datetime.js';
import WorkspaceTabs from './WorkspaceTabs.jsx';
import BackButton from './BackButton.jsx';
import { settingsPageForPath } from '../governance/settings-pages.js';
import { dataPageLabelForPath } from '../hq/data-catalog-definitions.js';

const WORKSPACES = [
  { id: 'control', group: 'exec', to: '/hq', labelKey: 'nav.control_center', icon: ICON.dashboard, routes: ['/hq'] },
  { id: 'command', group: 'exec', to: '/hq/command', labelKey: 'nav.command', icon: ICON.progress, routes: ['/hq/command'] },
  { id: 'alerts', group: 'exec', to: '/hq/attention', labelKey: 'workspace.alerts', icon: ICON.issues, badge: 'alerts', routes: ['/hq/attention', '/hq/issues'], tabs: [
    { to: '/hq/attention', labelKey: 'nav.attention' },
    { to: '/hq/issues', labelKey: 'nav.issues' },
  ] },
  { id: 'shop', group: 'pillars', to: '/hq/submittals', labelKey: 'nav.shop', icon: ICON.shop, routes: ['/hq/submittals', '/hq/rfis', '/hq/correspondences'], tabs: [
    { to: '/hq/submittals', labelKey: 'nav.submittals' },
    { to: '/hq/rfis', labelKey: 'nav.rfis' },
    { to: '/hq/correspondences', labelKey: 'nav.correspondences' },
  ] },
  { id: 'materials', group: 'pillars', to: '/hq/procurement', labelKey: 'nav.materials', icon: ICON.materials, routes: ['/hq/procurement'] },
  { id: 'progress', group: 'pillars', to: '/hq/construction', labelKey: 'workspace.progress', icon: ICON.progress, routes: ['/hq/progress', '/hq/construction', '/hq/manpower', '/hq/qa', '/hq/quality', '/hq/daily-report', '/hq/otd'], tabs: [
    // Thứ tự tự nhiên từ hiện trường đến lịch: khối lượng -> nhật ký -> nhân lực -> chất lượng -> lịch.
    // Route /hq/qa vẫn hoạt động cho deep-link nhưng bỏ khỏi tab chính để tránh trùng với /hq/quality.
    { to: '/hq/construction', labelKey: 'nav.construction' },
    { to: '/hq/daily-report', labelKey: 'workspace.daily_log' },
    { to: '/hq/manpower', labelKey: 'nav.manpower' },
    { to: '/hq/quality', labelKey: 'nav.quality' },
    { to: '/hq/progress', labelKey: 'workspace.schedule' },
  ] },
  { id: 'payment', group: 'pillars', to: '/hq/payment', labelKey: 'nav.payment', icon: ICON.payment, routes: ['/hq/payment'] },
  { id: 'assistant', group: 'intel', to: '/hq/assistant', labelKey: 'nav.assistant', icon: ICON.search, flag: 'ai-assistant', routes: ['/hq/assistant'] },
  { id: 'decisions', group: 'intel', to: '/hq/plan-change', labelKey: 'workspace.decisions', icon: ICON.calendar, badge: 'approvals', routes: ['/hq/plan-change', '/hq/suspensions', '/hq/approval'], tabs: [
    { to: '/hq/plan-change', labelKey: 'planner.title' },
    { to: '/hq/suspensions', labelKey: 'susp.title' },
    { to: '/hq/approval', labelKey: 'nav.approval' },
  ] },
  { id: 'data', to: '/hq/data', labelKey: 'workspace.data', icon: ICON.database, pinned: true, routes: ['/hq/data', '/hq/uploads', '/hq/data-readiness', '/hq/bim', '/hq/explorer'], tabs: [
    { to: '/hq/data', labelKey: 'data.tab_catalog', end: true },
    { to: '/hq/uploads', labelKey: 'nav.uploads' },
    { to: '/hq/explorer', labelKey: 'nav.explorer' },
    { to: '/hq/data-readiness', labelKey: 'readiness.title' },
    { to: '/hq/bim', labelKey: 'nav.bim', flag: 'bim-library' },
  ] },
  { id: 'settings', to: '/hq/settings', labelKey: 'ux.settings', icon: ICON.settings, pinned: true,
    routes: ['/hq/settings', '/hq/notifications', '/hq/audit', '/hq/ai-config', '/hq/health-config', '/hq/approval-chains', '/hq/master-data', '/hq/security', '/hq/data-security', '/hq/ops', '/hq/backups'] },
];


const pathMatches = (path, route) => route === '/hq'
  ? path === route
  : path === route || path.startsWith(`${route}/`);
const workspaceForPath = (path) => WORKSPACES.find((workspace) => workspace.routes.some((route) => pathMatches(path, route)));
const tabForPath = (workspace, path) => workspace?.tabs?.find((tab) => pathMatches(path, tab.to));

// Sidebar visibility per role (server still enforces everything).


export default function HqShell() {
  const access = usePermissions();
  const canReadControl = access.can('control', 'read');
  const canReadPayments = access.can('payment', 'read');
  const canReadShop = access.can('shop', 'read');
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
          requestPage(`/projects/${projectId}/submittals?status_in=SUBMITTED,REVIEWING&type=SHOP_DRAWING&limit=1`),
          requestPage(`/projects/${projectId}/submittals?status_in=SUBMITTED,REVIEWING&type=MATERIAL&limit=1`),
          canReadPayments ? requestPage(`/projects/${projectId}/payment-requests?status=PENDING&limit=1`) : Promise.resolve({ total: null }),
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
  }, [projectId, canReadPayments]);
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

  // Sidebar đơn: rail 64px mặc định; ghim = mở rộng giữ nguyên (đẩy layout
  // mượt qua grid transition); không ghim + hover/focus = bung phủ mượt
  // (fixed overlay, content không xê dịch). Hết hover/blur/Esc = tự thu gọn
  // mượt. Một DOM duy nhất — không nhân đôi workspace-nav-item (lỗi cũ làm
  // count nhân đôi, guided/workspace-sidebar đỏ oan). Pin lưu theo user.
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
  // expanded = ghim (đẩy layout mượt); hovering = hover/focus tạm (phủ mượt,
  // không đẩy layout). Cả hai đều hiện nhãn; thu gọn mới ẩn nhãn.
  const hovering = hoverOpen && !pinned;
  const labelsVisible = pinned || hoverOpen;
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
  const isProjectOverview = /^\/hq\/projects\/[^/]+/.test(location.pathname);
  const isIssueDetail = /^\/hq\/issues\/item/.test(location.pathname);
  const isBimViewer = /^\/hq\/bim\/[^/]+/.test(location.pathname);
  const isDataTable = /^\/hq\/data\/tables\//.test(location.pathname);
  const isOtd = /^\/hq\/otd/.test(location.pathname);
  const activeSettingsPage = activeWorkspace?.id === 'settings' ? settingsPageForPath(location.pathname) : null;
  const activeDataPageLabel = activeWorkspace?.id === 'data' ? dataPageLabelForPath(location.pathname) : null;
  const fallbackBackTo = isIssueDetail ? `/hq/issues${projectId ? `?project=${projectId}` : ''}`
    : isBimViewer ? `/hq/bim${projectId ? `?project=${projectId}` : ''}`
      : isDataTable ? `/hq/data${projectId ? `?project=${projectId}` : ''}`
        : isProjectOverview ? `/hq/data/tables/projects${projectId ? `?project=${projectId}` : ''}`
          : isOtd ? `/hq/progress${projectId ? `?project=${projectId}` : ''}`
            : (activeTab && activeWorkspace ? `${activeWorkspace.to}${projectId ? `?project=${projectId}` : ''}` : null);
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
    (workspace.id !== 'command' || ['ADMIN', 'CEO', 'PM', 'PMO'].includes(role)) &&
    (workspace.id !== 'decisions' || canReadControl) &&
    (workspace.id !== 'shop' || canReadShop) &&
    (!hide.includes(workspace.id)) &&
    (!workspace.flag || features === null || features?.includes(workspace.flag)) &&
    (workspace.tabs ? workspace.tabs.some((tab) => isPathAvailable(tab.to, tab)) : workspace.routes.some((path) => isPathAvailable(path)))
  ));
  const navTarget = (workspace) => {
    const availableTabs = (workspace.tabs || []).filter((tab) => isPathAvailable(tab.to, tab));
    const remembered = lastTabs[workspace.id];
    const target = availableTabs.some((tab) => tab.to === remembered) ? remembered : availableTabs[0]?.to || workspace.to;
    return projectId ? `${target}?project=${projectId}` : target;
  };
  const workspaceHref = activeWorkspace ? navTarget(activeWorkspace) : (projectId ? `/hq?project=${projectId}` : '/hq');
  const workspaceTabs = (activeWorkspace?.tabs || [])
    .filter((tab) => isPathAvailable(tab.to, tab) && (activeWorkspace.id !== 'shop' || canReadShop))
    .map((tab) => ({
      ...tab,
      label: t(tab.labelKey),
      testId: 'workspace-tab',
      to: projectId ? `${tab.to}?project=${projectId}` : tab.to,
      originalTo: tab.to,
    }));
  return (
    <div className={`shell rail${pinned ? ' sidebar-pinned' : ''}${hovering ? ' sidebar-hovering' : ''}`}>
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

      <aside ref={asideRef} className={`shell-sidebar${drawerOpen ? ' open' : ''}${pinned ? ' expanded' : ''}${hovering ? ' hovering' : ''}`}
        data-expanded={labelsVisible || drawerOpen ? 'true' : 'false'}
        onMouseEnter={openSoon} onMouseLeave={closeSoon}
        onFocus={onAsideFocus} onBlur={onAsideBlur} onKeyDown={onAsideKeyDown}>
        <div className="shell-brand">
          {/* Nút ghim/mở rộng-thu gọn đặt ĐẦU hàng, cố định tọa độ: rail hay
              mở rộng nút vẫn quanh x~16px nên hover bung ra nút không chạy
              khỏi chuột (bấm trượt). Ghim = giữ mở 240px; bỏ ghim = về rail
              64px + hover bung phủ mượt, hết hover tự thu. */}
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
          {/* Logo công ty chưa có — khi rail chỉ hiện nút mở, tránh logo trùng
              chỗ với nút và tạo cảm giác vướng nhau. */}
          <div className="logo">O</div>
          <div className="text">
            <span className="name">O-NEXUS</span>
            <span className="sub">{t('shell.sub_product')}</span>
          </div>
          {/* Close button - chỉ hiện trong drawer mode (mobile) */}
          <button className="drawer-close" onClick={() => setDrawerOpen(false)} aria-label={t('shell.close_menu')}>
            <ICON.close size={16} />
          </button>
        </div>
        <nav className="shell-menu" aria-label={t('workspace.navigation')} onClick={() => setDrawerOpen(false)}>
          <div className="shell-menu-main">
            {visibleWorkspaces.filter((workspace) => !workspace.pinned).map((workspace, idx, arr) => {
              const Icon = workspace.icon;
              const count = workspace.badge ? counts[workspace.badge] : null;
              const badgeHint = workspace.badge === 'alerts' ? t('workspace.badge_alerts') : t('workspace.badge_approvals');
              const badgeTitle = count == null ? t(workspace.labelKey) : `${count} ${t('workspace.badge_items')}. ${badgeHint}`;
              const prevGroup = idx > 0 ? arr[idx - 1].group : null;
              const isGroupStart = idx > 0 && workspace.group && workspace.group !== prevGroup;
              const linkClass = [
                activeWorkspace?.id === workspace.id ? 'active' : null,
                isGroupStart ? 'shell-group-start' : null,
              ].filter(Boolean).join(' ') || undefined;
              return (
                <Link key={workspace.id} to={navTarget(workspace)} className={linkClass}
                  aria-current={activeWorkspace?.id === workspace.id ? 'page' : undefined} data-testid="workspace-nav-item" data-workspace-id={workspace.id}
                  title={badgeTitle} aria-label={count == null ? t(workspace.labelKey) : `${t(workspace.labelKey)}, ${count} ${t('workspace.badge_items')}`}>
                  <span className="workspace-nav-icon"><Icon size={17} />
                    {count != null && count > 0 && <small className="workspace-nav-badge" data-testid="workspace-nav-badge" title={badgeTitle} aria-label={badgeTitle}>{count > 99 ? '99+' : count}</small>}
                  </span>
                  <span className="workspace-nav-label">{t(workspace.labelKey)}</span>
                </Link>
              );
            })}
          </div>
          <div className="shell-menu-pinned">
            {visibleWorkspaces.filter((workspace) => workspace.pinned).map((workspace) => {
              const Icon = workspace.icon;
              return (
                <Link key={workspace.id} to={navTarget(workspace)} className={activeWorkspace?.id === workspace.id ? 'active' : undefined}
                  aria-current={activeWorkspace?.id === workspace.id ? 'page' : undefined} data-testid="workspace-nav-item" data-workspace-id={workspace.id}
                  title={t(workspace.labelKey)} aria-label={t(workspace.labelKey)}>
                  <span className="workspace-nav-icon"><Icon size={17} /></span>
                  <span className="workspace-nav-label">{t(workspace.labelKey)}</span>
                </Link>
              );
            })}
          </div>
        </nav>
        <div className="shell-footer">
          <div className="shell-avatar" aria-hidden="true">{initials}</div>
          <div className="shell-user">
            <div className="shell-user-name">{user.full_name || user.email}</div>
            <div className="shell-user-role">{user.is_ceo ? 'CEO' : user.role}{plan ? ` · ${plan}` : ''}</div>
          </div>
          <button className="shell-logout-btn" onClick={logout} title={t('shell.logout')} aria-label={t('shell.logout')}>
            <ICON.logout size={14} />
          </button>
        </div>
      </aside>
      <div className="shell-main">
        <div className="shell-header">
          <div className="shell-header-nav">
            <BackButton
              fallbackTo={fallbackBackTo}
              compact={false}
              className="shell-back-btn"
              testId="shell-back-button"
            />
            <nav className="workspace-heading" aria-label={t('workspace.breadcrumb')} data-testid="workspace-breadcrumb">
              {isProjectOverview ? (
                <>
                  <Link to={`/hq/data/tables/projects${projectId ? `?project=${projectId}` : ''}`}>{t('nav.projects')}</Link>
                  <ICON.chevron size={13} />
                  <span aria-current="page">{location.pathname.split('/').pop()}</span>
                </>
              ) : (
                <>
                  {!activeTab && !activeSettingsPage && activeWorkspace?.id !== 'data' && (
                    <>
                      <Link to={`/hq/data/tables/projects${projectId ? `?project=${projectId}` : ''}`}>{t('nav.projects')}</Link>
                      <ICON.chevron size={13} />
                    </>
                  )}
                  {(activeTab || activeSettingsPage || activeDataPageLabel || isOtd) && activeWorkspace ? (
                    <Link to={workspaceHref}>{t(activeWorkspace.labelKey)}</Link>
                  ) : (
                    <span>{activeWorkspace ? t(activeWorkspace.labelKey) : t('shell.title')}</span>
                  )}
                  {activeTab && <><ICON.chevron size={13} /><span aria-current="page">{t(activeTab.labelKey)}</span></>}
                  {!activeTab && isOtd && <><ICON.chevron size={13} /><span aria-current="page">{t('nav.progress')}</span></>}
                  {!activeTab && activeSettingsPage && <><ICON.chevron size={13} /><span aria-current="page">{t(activeSettingsPage.labelKey)}</span></>}
                  {!activeTab && activeDataPageLabel && <><ICON.chevron size={13} /><span aria-current="page">{t(activeDataPageLabel)}</span></>}
                </>
              )}
            </nav>
          </div>
          <div className="workspace-project"><ProjectPicker value={projectId} onChange={setProjectId} allowAll={location.pathname === '/hq/assistant'} placeholder={t('opsui.project_context')} /></div>
          <div className="shell-header-right">
            {dataAtStr && <span className="shell-freshness"><span className="dot" />{t('shell.synced')} {dataAtStr}</span>}
            <button
              className="shell-icon-btn shell-lang-btn"
              onClick={toggleLang}
              title={getLang() === 'vi' ? t('shell.to_en') : t('shell.to_vi')}
              aria-label={getLang() === 'vi' ? t('shell.to_en') : t('shell.to_vi')}
            >
              {getLang() === 'vi' ? 'EN' : 'VI'}
            </button>
            <button
              className="shell-icon-btn theme-toggle"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              title={theme === 'dark' ? t('shell.light') : t('shell.dark')}
              aria-label={theme === 'dark' ? t('shell.light') : t('shell.dark')}
            >
              {theme === 'dark' ? <ICON.sun size={15} /> : <ICON.moon size={15} />}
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
