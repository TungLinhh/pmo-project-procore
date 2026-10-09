import { useEffect, useState, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { request } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, useLang } from '../i18n/index.js';
import MetricsPanel from '../components/MetricsPanel.jsx';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/DataState.jsx';

const Legacy = lazy(() => import('./ControlCenter.jsx'));

export default function GuidedDashboard() {
  useLang();
  const [projectId] = useProjectSelection();
  const [project, setProject] = useState(null);
  const [error, setError] = useState('');
  const [legacy, setLegacy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setProject(null);
    setError('');
    if (!projectId) return () => { live = false; };
    request('/projects')
      .then((projects) => {
        if (live) setProject(projects.find((item) => item.id === Number(projectId)) || null);
      })
      .catch((failure) => { if (live) setError(failure); });
    return () => { live = false; };
  }, [projectId, reload]);

  return (
    <PageShell
      className="guided-dashboard"
      title={t('nav.control_center')}
      description={t('demo.dashboard_hint')}
      actions={<Link className="btn btn-secondary" to={`/hq/plan-change?project=${projectId}`}>{t('planner.title')}</Link>}
    >
      {error && <DataState kind="error" reason={error.message} requestId={error.requestId} retry={() => setReload((n) => n + 1)} />}
      {!projectId && <DataState kind="empty" reason={t('planner.select_project')} />}
      {projectId && <MetricsPanel projectId={projectId} project={project} reloadKey={reload} onRefresh={() => setReload((n) => n + 1)} />}
      <details data-testid="legacy-dashboard-reports" onToggle={(event) => { if (event.target === event.currentTarget) setLegacy(event.currentTarget.open); }}>
        <summary>{t('demo.legacy_reports')}</summary>
        {legacy && <Suspense fallback={<DataState kind="loading" />}><Legacy /></Suspense>}
      </details>
    </PageShell>
  );
}
