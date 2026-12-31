import { useRef, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { request, requestPage, getUser, authorizedFetch } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, useLang } from '../i18n/index.js';
import PageShell from '../components/PageShell.jsx';
import PageState from '../components/PageState.jsx';
import UploadWizard from '../components/UploadWizard.jsx';
import ProjectHistory from '../components/ProjectHistory.jsx';
import { workflowBadge } from '../utils/status-tone.js';
import { formatApiNumber } from '../utils/datetime.js';
import { newId } from '../utils/id.js';

function draftStatusLabel(status) {
  if (!status) return '—';
  const key = `planner.draft_state.${status}`;
  const translated = t(key);
  return translated === key ? status : translated;
}

export default function DataReadiness() {
  const [projectId] = useProjectSelection();
  return <ProjectDataReadiness key={projectId || 'none'} projectId={projectId} />;
}

function ProjectDataReadiness({ projectId }) {
  useLang();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [csv, setCsv] = useState('activity_code,department\n');
  const [draft, setDraft] = useState(null);
  const [offset, setOffset] = useState(0);
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const lastAct = useRef(null);
  const base = `/projects/${projectId}/data-readiness`;
  const user = getUser();
  const mayApprove = user?.role === 'admin' || (user?.role === 'pmo' && user?.is_ceo);

  const list = useAsyncResource(projectId || null, async () => (await requestPage(`${base}?limit=25`)).rows, []);
  const drafts = list.data;
  const setDrafts = list.setData;
  const detail = useAsyncResource(
    draft ? `${base}:${draft.id}:${offset}` : null,
    () => requestPage(`${base}/${draft.id}/rows?limit=25&offset=${offset}`),
    { rows: [], total: 0 },
  );
  const rows = detail.data.rows;
  const total = detail.data.total || 0;

  // T39: lỗi giữ mã yêu cầu + thử lại hành động vừa rồi (kể cả 503).
  async function act(fn) {
    setBusy(true);
    setError(null);
    lastAct.current = fn;
    try {
      await fn();
      setDrafts((await requestPage(`${base}?limit=25`)).rows);
    } catch (e) {
      setError({ message: e.message, requestId: e.requestId || e.status });
    } finally {
      setBusy(false);
    }
  }

  async function download(path = '/template', filename = 'department-mapping.csv') {
    const text = await (await authorizedFetch(`/api${base}${path}`)).text();
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const readError = list.error || detail.error;
  if (!projectId) {
    return (
      <PageShell title={t('readiness.title')} description={t('readiness.instructions')}>
        <PageState kind="empty" reason={t('planner.select_project')} />
      </PageShell>
    );
  }

  return (
    <div data-testid="data-readiness-screen">
      <PageShell
        title={t('readiness.title')}
        description={t('readiness.instructions')}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" onClick={() => act(() => download())}>
              {t('readiness.template')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="quality-export"
              onClick={() => act(() => download('/gaps', 'data-quality-gaps.csv'))}
            >
              {t('readiness.export')}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setUploadOpen(true)}>
              {t('readiness.import')}
            </button>
          </div>
        }
      >
        {(error || readError) && (
          <p role="alert" className="gate-error" data-testid="readiness-error" style={{ padding: 12, borderRadius: 6, marginBottom: 14 }}>
            {(error || readError).message}
            {(error || readError).requestId ? ` [${(error || readError).requestId}]` : ''}{' '}
            <button
              type="button"
              className="btn-text"
              onClick={() => (lastAct.current ? act(lastAct.current) : (list.reload(), detail.reload()))}
            >
              {t('readiness.retry')}
            </button>
          </p>
        )}

        <UploadWizard open={uploadOpen} onClose={() => setUploadOpen(false)} defaultProjectId={projectId} />

        <section className="section" style={{ marginBottom: 16 }}>
          <p className="meta" style={{ marginBottom: 12 }}>{t('readiness.quality_hint')}</p>
          <div style={{ display: 'grid', gap: 10 }}>
            <label style={{ display: 'grid', gap: 6 }}>
              <span style={{ fontWeight: 600 }}>{t('readiness.csv')}</span>
              <textarea
                className="input"
                data-testid="mapping-csv"
                rows={8}
                value={csv}
                onChange={(e) => setCsv(e.target.value)}
                style={{ fontFamily: 'monospace', width: '100%' }}
              />
            </label>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="file"
                accept=".csv,text/csv"
                aria-label={t('readiness.csv')}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    if (file.size > 1024 * 1024) setError({ message: t('readiness.too_large'), requestId: null });
                    else file.text().then(setCsv).catch((err) => setError({ message: err.message, requestId: err.requestId || null }));
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                data-testid="mapping-preview"
                disabled={busy}
                onClick={() => act(async () => {
                  setOffset(0);
                  setDraft(await request(base, {
                    method: 'POST',
                    headers: { 'Idempotency-Key': newId() },
                    body: JSON.stringify({ csv }),
                  }));
                })}
              >
                {t('readiness.preview')}
              </button>
            </div>
          </div>
        </section>

        {draft && (
          <section className="section" style={{ marginBottom: 16 }}>
            <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h2 style={{ margin: 0 }}>
                {t('planner.draft')} #{draft.id} ·{' '}
                <span className={workflowBadge(draft.status)}>{draftStatusLabel(draft.status)}</span>
              </h2>
              <span className="meta">
                {t('readiness.errors')}: <strong>{formatApiNumber(draft.error_count)}</strong>
              </span>
            </div>
            <div className="data-table-body table-wrap" style={{ marginTop: 10 }}>
              <table data-testid="mapping-rows">
                <thead>
                  <tr>
                    <th scope="col">{t('readiness.activity')}</th>
                    <th scope="col">{t('readiness.department')}</th>
                    <th scope="col">{t('readiness.errors')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.row}>
                      <td><code>{r.activity_code || r.record_id}</code></td>
                      <td>{r.department || r.quantity || r.weight || r.duration}</td>
                      <td>{r.errors.join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="toolbar" style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>
                {t('history.previous')}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={offset + 25 >= total} onClick={() => setOffset(offset + 25)}>
                {t('history.next')}
              </button>
            </div>
            {mayApprove && draft.status === 'DRAFT' && (
              <div style={{ display: 'grid', gap: 8, marginTop: 12, maxWidth: 560 }}>
                <label style={{ display: 'grid', gap: 4 }}>
                  <span>{t('planner.approval_reason')}</span>
                  <textarea className="input" value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-testid="mapping-approve"
                    disabled={busy || draft.error_count > 0}
                    title={draft.error_count > 0 ? t('readiness.reason_errors') : undefined}
                    onClick={() => act(async () => setDraft(await request(`${base}/${draft.id}/approve`, { method: 'POST', body: { reason } })))}
                  >
                    {t('planner.approve')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => act(async () => setDraft(await request(`${base}/${draft.id}/reject`, { method: 'POST', body: { reason } })))}
                  >
                    {t('planner.reject')}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        <section className="section" style={{ marginBottom: 16 }}>
          <h2>{t('readiness.recent')}</h2>
          {drafts.length === 0 ? (
            <p className="meta">{t('g.no_data')}</p>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {drafts.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  className="btn btn-secondary btn-sm"
                  onClick={() => { setOffset(0); setDraft(d); }}
                >
                  #{d.id} · {draftStatusLabel(d.status)} · {formatApiNumber(d.row_count)}
                </button>
              ))}
            </div>
          )}
        </section>

        <ProjectHistory projectId={projectId} />
      </PageShell>
    </div>
  );
}
