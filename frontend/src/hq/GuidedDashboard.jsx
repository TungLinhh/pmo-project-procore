import { useEffect, useState, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { request } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, useLang } from '../i18n/index.js';
import MetricsPanel from '../components/MetricsPanel.jsx';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/DataState.jsx';
import { formatApiDay } from '../utils/datetime.js';

const Legacy = lazy(() => import('./ControlCenter.jsx'));

export default function GuidedDashboard() {
  useLang();
  const [projectId] = useProjectSelection();
  const [project, setProject] = useState(null);
  const [error, setError] = useState('');
  const [legacy, setLegacy] = useState(false);

  useEffect(() => {
    let live = true;
    setProject(null);
    setError('');
    request('/projects')
      .then((projects) => {
        if (live) setProject(projects.find((item) => item.id === Number(projectId)) || null);
      })
      .catch((failure) => { if (live) setError(failure.message); });
    return () => { live = false; };
  }, [projectId]);

  return (
    <PageShell
      className="guided-dashboard"
      title={t('nav.control_center')}
      description={t('demo.dashboard_hint')}
      actions={<Link className="btn btn-secondary" to={`/hq/plan-change?project=${projectId}`}>{t('planner.title')}</Link>}
    >
      {error && <DataState kind="error" reason={error} />}
      {project && <section className="section" data-testid="project-lifecycle">
        <strong>{project.code}</strong> <span className="badge">{project.lifecycle_state || t('g.no_data')}</span>
        <p className="meta">{t('demo.official_finish')}: {project.end_date ? formatApiDay(project.end_date) : t('g.no_data')} · {t('demo.forecast')}: {t('g.no_data')} · {t('demo.forecast_reason')}</p>
      </section>}
      {!projectId && <DataState kind="empty" reason={t('planner.select_project')} />}
      <MetricsPanel projectId={projectId} />
      <details onToggle={(event) => { if (event.target === event.currentTarget) setLegacy(event.currentTarget.open); }}>
        <summary>{t('demo.legacy_reports')}</summary>
        {legacy && <Suspense fallback={<DataState kind="loading" />}><Legacy /></Suspense>}
      </details>
    </PageShell>
  );
}
