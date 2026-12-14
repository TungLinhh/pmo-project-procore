import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getUser, request } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { ROLE_HIDE } from '../components/navigation-access.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/DataState.jsx';
import { t, useLang } from '../i18n/index.js';
import AiConfig from './AiConfig.jsx';
import MasterDataList from './MasterDataList.jsx';
import MasterDataEdit from './MasterDataEdit.jsx';
import ChainConfig from './ChainConfig.jsx';
import HealthConfig from './HealthConfig.jsx';
import Ops from './Ops.jsx';
import Security from './Security.jsx';
import DataSecurity from './DataSecurity.jsx';
import Backup from './Backup.jsx';
import AuditLog from './AuditLog.jsx';
import NotificationCenter from '../hq/NotificationCenter.jsx';
import HolidaysPanel from '../components/HolidaysPanel.jsx';
import ManualNorms from '../components/ManualNorms.jsx';
import UsersPermissions from './UsersPermissions.jsx';
import SystemOverview from './SystemOverview.jsx';
import LegalTemplates from './LegalTemplates.jsx';
import { SETTINGS_PAGES, SETTINGS_PRIMARY_PATHS, settingsPageForPath } from './settings-pages.js';

function WorkCalendarSettings() {
  return <>
    <section className="section settings-subsection">
      <HealthConfig />
    </section>
    <section className="section settings-subsection">
      <h2>{t('settings.holidays')}</h2>
      <p className="meta">{t('settings.holidays_desc')}</p>
      <HolidaysPanel />
    </section>
  </>;
}

function ProductivitySettings({ projectId }) {
  return <ManualNorms projectId={projectId} />;
}

const PAGE_COMPONENTS = {
  'ai-models': AiConfig,
  'work-calendar': WorkCalendarSettings,
  productivity: ProductivitySettings,
  'approval-rules': ChainConfig,
  users: UsersPermissions,
  catalogs: MasterDataList,
  'catalogs/edit': MasterDataEdit,
  notifications: NotificationCenter,
  audit: AuditLog,
  system: SystemOverview,
  'system/security': Security,
  'system/backups': Backup,
  'system/operations': Ops,
  'system/privacy': DataSecurity,
  'system/legal-templates': LegalTemplates,
};

function roleCanSee(page, role, hidden) {
  if (page.hideCode && hidden.includes(page.hideCode)) return false;
  if (page.roles && !page.roles.includes(role)) return false;
  return true;
}

export default function Settings() {
  useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const [projectId] = useProjectSelection();
  const [retry, setRetry] = useState(0);
  const { data: features, error: accessError } = useAsyncResource(`${location.pathname}:${retry}`, async () => {
    const response = await request('/me/entitlements');
    return Array.isArray(response.features) ? response.features : [];
  });
  const user = getUser() || {};
  const role = user.is_ceo ? 'CEO' : String(user.role || '').toUpperCase();
  const hidden = ROLE_HIDE[role] || [];
  const currentPage = settingsPageForPath(location.pathname);
  const primaryPages = SETTINGS_PRIMARY_PATHS
    .map((path) => SETTINGS_PAGES.find((page) => page.path === path))
    .filter((page) => page && roleCanSee(page, role, hidden) && (!page.feature || features === null || features.includes(page.feature)));
  const systemPages = SETTINGS_PAGES
    .filter((page) => page.path.startsWith('system/') && roleCanSee(page, role, hidden));
  const landingPath = primaryPages[0]?.path || 'system';

  useEffect(() => {
    if (currentPage) return;
    if (features === null) return;
    if (location.pathname !== '/hq/settings') {
      navigate(`/hq/settings/${landingPath}${location.search}`, { replace: true });
      return;
    }
    const section = new URLSearchParams(location.search).get('section');
    const legacyMap = {
      'ai-config': 'ai-models', 'health-config': 'work-calendar',
      'approval-chains': 'approval-rules', 'master-data': 'catalogs',
      ops: 'system/operations', security: 'system/security',
      'data-security': 'system/privacy', backups: 'system/backups',
      'legal-templates': 'system/legal-templates',
    };
    const target = legacyMap[section] || (SETTINGS_PRIMARY_PATHS.includes(section) ? section : landingPath);
    navigate(`/hq/settings/${target}${location.search.replace(/([?&])section=[^&]*&?/, '$1').replace(/[?&]$/, '')}`, { replace: true });
  }, [currentPage, features, landingPath, location.pathname, location.search, navigate]);

  const targetFor = (path) => {
    const params = new URLSearchParams();
    if (projectId) params.set('project', String(projectId));
    if (path === 'catalogs' || path === 'catalogs/edit') {
      const current = new URLSearchParams(location.search);
      for (const key of ['r', 'id']) if (current.has(key)) params.set(key, current.get(key));
    }
    const query = params.toString();
    return `/hq/settings/${path}${query ? `?${query}` : ''}`;
  };

  if (!currentPage) return accessError
    ? <DataState kind="error" error={accessError} retry={() => setRetry(value => value + 1)} />
    : <DataState kind="loading" />;
  const allowed = roleCanSee(currentPage, role, hidden)
    && (!currentPage.feature || features === null || features.includes(currentPage.feature));
  const Page = PAGE_COMPONENTS[currentPage.path];
  // Form sửa danh mục: tiêu đề H1 phải nêu số bản ghi đang sửa (người dùng
  // phải biết mình đang sửa dòng nào) — nhãn tĩnh của trang không mang id.
  const editId = currentPage.path === 'catalogs/edit' ? new URLSearchParams(location.search).get('id') : null;
  const pageTitle = editId ? t('md.title_edit', { id: editId }) : t(currentPage.titleKey);
  const basePrimary = currentPage.path === 'catalogs/edit' ? 'catalogs'
    : currentPage.path.startsWith('system/') ? 'system' : currentPage.path;
  const isReady = features !== null;
  // T41/B5 mobile: compact selector thay menu 220px trước content. Mọi mục
  // visible (primary + system) đều có trong select — không mất điều hướng.
  const mobileOptions = [...primaryPages, ...systemPages.filter((page) => !primaryPages.some((p) => p.path === page.path))];

  return (
    <div className="settings-layout" data-testid="settings-layout">
      <label className="settings-section-select" data-testid="settings-section-wrap">
        <span>{t('settings.navigation')}</span>
        <select
          data-testid="settings-section-select"
          value={currentPage.path}
          onChange={(event) => navigate(targetFor(event.target.value))}
          aria-label={t('settings.navigation')}
        >
          {mobileOptions.map((page) => (
            <option key={page.path} value={page.path}>{t(page.labelKey)}</option>
          ))}
        </select>
      </label>
      <aside className="settings-menu" aria-label={t('settings.navigation')}>
        <nav className="settings-nav" data-testid="settings-primary-links">
          {primaryPages.map((page) => (
            <NavLink key={page.path} to={targetFor(page.path)} end
              className={basePrimary === page.path ? 'active' : undefined}
              aria-current={basePrimary === page.path ? 'page' : undefined}>
              {t(page.labelKey)}
            </NavLink>
          ))}
        </nav>
        {systemPages.length > 0 && <nav className="settings-subnav" aria-label={t('settings.system_pages')}>
          <span className="settings-subnav-heading">{t('settings.system_pages')}</span>
          {systemPages.map((page) => (
            <NavLink key={page.path} to={targetFor(page.path)} end
              className={currentPage.path === page.path ? 'active' : undefined}
              aria-current={currentPage.path === page.path ? 'page' : undefined}>
              {t(page.labelKey)}
            </NavLink>
          ))}
        </nav>}
        {currentPage.path === 'catalogs/edit' && <Link className="settings-back" to={targetFor('catalogs')}>{t('ux.back_settings')}</Link>}
      </aside>
      <div className="settings-content">
        <PageShell title={pageTitle} description={t(currentPage.descriptionKey)} className="settings-page-shell">
          <div className="settings-page-content">
            {accessError ? <DataState kind="error" error={accessError} retry={() => setRetry((value) => value + 1)} />
              : !isReady ? <DataState kind="loading" />
                : !allowed ? <DataState kind="forbidden" />
                  : Page ? <Page {...(currentPage.path === 'productivity' ? { projectId } : {})} />
                    : <DataState kind="forbidden" />}
          </div>
        </PageShell>
      </div>
    </div>
  );
}
