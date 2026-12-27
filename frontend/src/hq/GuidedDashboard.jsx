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

  const q = projectId ? `?project=${projectId}` : '';
  const pillarSteps = [
    { key: 'p1', title: t('dash.p1_title'), desc: t('dash.p1_desc'), to: `/hq/submittals${q}` },
    { key: 'p2', title: t('dash.p2_title'), desc: t('dash.p2_desc'), to: `/hq/procurement${q}` },
    { key: 'p3', title: t('dash.p3_title'), desc: t('dash.p3_desc'), to: `/hq/construction${q}` },
    { key: 'p4', title: t('dash.p4_title'), desc: t('dash.p4_desc'), to: `/hq/payment${q}` },
  ];

  return (
    <PageShell
      className="guided-dashboard"
      title={t('nav.control_center')}
      description={t('demo.dashboard_hint')}
      actions={
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {privileged && <Link className="btn" to="/hq/command">{t('dash.btn_command')}</Link>}
          {me.role !== 'ceo' && !me.is_ceo && <Link className="btn btn-secondary" to="/upload">{t('dash.btn_upload')}</Link>}
          <Link className="btn btn-secondary" to={`/hq/plan-change${q}`}>{t('planner.title')}</Link>
        </div>
      }
    >
      {privileged && portfolioRes.data?.rows?.length > 0 && (
        <div className="section dashboard-portfolio-compact" data-testid="dashboard-portfolio-strip">
          <div className="dashboard-portfolio-compact-head">
            <strong>{t('dash.portfolio_title')}</strong>
            {portfolioRes.data.closed != null && (
              <span className="meta">{t('dash.portfolio_closed', { count: portfolioRes.data.closed })}</span>
            )}
          </div>
          <div className="dashboard-portfolio-chips">
            {portfolioRes.data.rows.slice(0, 8).map((row) => {
              const level = ['red', 'yellow', 'green'].includes(row.health?.overall) ? row.health.overall : 'unknown';
              const toneColor = level === 'red' ? 'var(--c-behind)' : level === 'yellow' ? 'var(--c-watch)' : level === 'unknown' ? 'var(--c-text-2)' : 'var(--c-on-track)';
              return (
                <Link key={row.project.id} className="dashboard-portfolio-chip" to={`/hq/projects/${row.project.id}`}>
                  <span>{row.project.code}</span>
                  <strong style={{ color: toneColor }}>{t(`cmd.health_${level}`)}</strong>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      <section className="section dashboard-pillar-chain" data-testid="guided-pillar-map">
        <strong style={{ fontSize: 12 }}>{t('dash.guide_title')}:</strong>
        <div className="dashboard-pillar-chain-steps">
          {pillarSteps.map((step, idx) => (
            <span key={step.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {idx > 0 && <span className="meta" aria-hidden="true">→</span>}
              <Link to={step.to} title={step.desc} className="btn btn-secondary btn-sm" style={{ padding: '2px 8px', fontSize: 11.5, minHeight: 24 }}>
                {step.title}
              </Link>
            </span>
          ))}
        </div>
      </section>
      {error && <DataState kind="error" reason={error.message} requestId={error.requestId} retry={() => setReload((n) => n + 1)} />}
      {!projectId && <DataState kind="empty" reason={t('dash.select_project_detail')}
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
