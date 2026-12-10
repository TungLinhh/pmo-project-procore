import { useState, lazy, Suspense } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { Link } from 'react-router-dom';
import { request, dashboard, getUser } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, useLang } from '../i18n/index.js';
import MetricsPanel from '../components/MetricsPanel.jsx';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/DataState.jsx';

const Legacy = lazy(() => import('./ControlCenter.jsx'));

export default function GuidedDashboard() {
  useLang();
  const [projectId] = useProjectSelection();
  const [legacy, setLegacy] = useState(false);
  const [reload, setReload] = useState(0);

  const { data: project, error } = useAsyncResource(projectId ? `${projectId}:${reload}` : null,
    async () => (await request('/projects')).find((item) => item.id === Number(projectId)) || null);

  // Portfolio strip cho admin/CEO: landing phải trả lời "dự án nào chậm nhất"
  // ngay, không bắt đi Settings/Ops. Chỉ tải khi privileged.
  const me = getUser() || {};
  const privileged = me.role === 'admin' || me.is_ceo;
  const portfolioRes = useAsyncResource(privileged ? `portfolio:${reload}` : null, async () => {
    const [rows, summary] = await Promise.all([
      dashboard.portfolio(true).catch(() => []),
      dashboard.summary().catch(() => null),
    ]);
    const order = { red: 0, yellow: 1, unknown: 2, green: 3 };
    const sorted = [...(Array.isArray(rows) ? rows : [])].sort(
      (a, b) => (order[a.health?.overall] ?? 2) - (order[b.health?.overall] ?? 2),
    );
    return { rows: sorted, closed: summary?.projects_closed ?? null };
  }, { rows: [], closed: null });

  return (
    <PageShell
      className="guided-dashboard"
      title={t('nav.control_center')}
      description={t('demo.dashboard_hint')}
      actions={<Link className="btn btn-secondary" to={`/hq/plan-change?project=${projectId}`}>{t('planner.title')}</Link>}
    >
      {privileged && portfolioRes.data?.rows?.length > 0 && (
        <div className="section" data-testid="dashboard-portfolio-strip">
          <div className="section-title">
            <span>{t('dash.portfolio_title')}</span>
            {portfolioRes.data.closed != null && (
              <span className="meta">{t('dash.portfolio_closed', { count: portfolioRes.data.closed })}</span>
            )}
          </div>
          <div className="stat-strip">
            {portfolioRes.data.rows.slice(0, 8).map((row) => (
              <Link key={row.project.id} className="stat" to={`/hq/projects/${row.project.id}`}>
                <div className="label">{row.project.code}</div>
                <div className="value" style={{ color: row.health?.overall === 'red' ? 'var(--c-behind)' : row.health?.overall === 'yellow' ? 'var(--c-watch)' : row.health?.overall === 'unknown' ? 'var(--c-text-2)' : 'var(--c-on-track)' }}>
                  {row.health?.overall || 'unknown'}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
      {error && <DataState kind="error" reason={error.message} requestId={error.requestId} retry={() => setReload((n) => n + 1)} />}
      {!projectId && <DataState kind="empty" reason={t('planner.select_project')}
        action={<Link className="btn btn-primary" to="/hq/data">{t('dash.empty_cta')}</Link>} />}
      {projectId && <MetricsPanel projectId={projectId} project={project} reloadKey={reload} onRefresh={() => setReload((n) => n + 1)}>
      <details data-testid="legacy-dashboard-reports" onToggle={(event) => { if (event.target === event.currentTarget) setLegacy(event.currentTarget.open); }}>
        <summary>{t('demo.legacy_reports')}</summary>
        {legacy && <Suspense fallback={<DataState kind="loading" />}><Legacy /></Suspense>}
      </details>
      </MetricsPanel>}
    </PageShell>
  );
}
