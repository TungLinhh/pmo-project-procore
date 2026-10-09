import { useEffect, useState } from 'react';
import DataState from '../components/DataState.jsx';
import { t, useLang, getLang } from '../i18n/index.js';

export default function SystemOverview() {
  useLang();
  const [state, setState] = useState({ kind: 'loading', data: null });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    fetch('/api/ready', { cache: 'no-store' })
      .then(async (response) => ({ response, body: await response.json() }))
      .then(({ response, body }) => {
        if (live) setState({ kind: 'ready', data: { ...body, httpStatus: response.status, requestId: response.headers.get('X-Request-ID') || body.request_id } });
      })
      .catch((error) => { if (live) setState({ kind: 'error', error: error.message }); });
    return () => { live = false; };
  }, [retry]);

  if (state.kind === 'loading') return <DataState kind="loading" />;
  if (state.kind === 'error') return <DataState kind="error" reason={state.error} retry={() => setRetry((n) => n + 1)} />;
  const { data } = state;
  const degraded = data.status === 'degraded';
  const pending = data.status === 'migration_pending';
  const drift = data.status === 'migration_drift';
  // T47: degraded (200, DB chậm) hiện lý do riêng — không gộp vào "sẵn sàng".
  const statusText = data.status === 'ok' ? t('settings.system_ready')
    : degraded ? (getLang() === 'vi' ? 'Suy giảm nhưng vẫn phục vụ' : 'Degraded but serving')
    : pending ? t('db.pending_title') : drift ? t('db.drift_title') : t('db.unavailable_title');
  const guidance = data.status === 'ok' ? t('settings.system_ready_desc')
    : degraded ? (getLang() === 'vi'
      ? `Cơ sở dữ liệu trả lời chậm (${data.db?.latency_ms ?? '?'} ms, ngưỡng 2000 ms) — vẫn phục vụ, không khởi động lại.`
      : `Database is slow (${data.db?.latency_ms ?? '?'} ms over the 2000 ms budget) — still serving, no restart.`)
    : pending ? t('db.pending_message') : drift ? t('db.drift_message') : !['ok', 'degraded'].includes(data.status) ? (data.guidance || data.db?.error || t('db.unavailable_message')) : t('settings.system_ready_desc');

  return <div className="settings-system-overview" data-testid="settings-system-overview">
    <section className={`gate-banner ${['ok', 'degraded'].includes(data.status) ? 'feedback' : ''}`} role={['ok', 'degraded'].includes(data.status) ? 'status' : 'alert'}>
      <strong>{statusText}</strong><p>{guidance}</p>
      {data.requestId && <small>{t('opsui.request_id')}: {data.requestId}</small>}
    </section>
    {data.db?.latency_ms != null && <section className="section">
      <h2>{t('settings.system_database')}</h2>
      <p>{t('settings.system_db_latency', { n: data.db.latency_ms })}</p>
    </section>}
    {data.migrations && <section className="section">
      <h2>{t('settings.migration_status')}</h2>
      <p>{t('settings.migration_counts', {
        applied: Math.max(0, Number(data.migrations.total || 0) - (data.migrations.pending?.length || 0) - (data.migrations.drift?.length || 0)),
        pending: data.migrations.pending?.length || 0,
        drift: data.migrations.drift?.length || 0,
      })}</p>
      {data.migrations.pending?.length > 0 && <details><summary>{t('settings.pending_migrations')}</summary><ul>{data.migrations.pending.map((name) => <li key={name}><code>{name}</code></li>)}</ul></details>}
      {data.migrations.drift?.length > 0 && <details><summary>{t('settings.migration_drift')}</summary><ul>{data.migrations.drift.map((name) => <li key={name}><code>{name}</code></li>)}</ul></details>}
    </section>}
    <p className="meta">{t('settings.system_readonly')}</p>
  </div>;
}
