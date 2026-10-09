import { useEffect, useState } from 'react';
import { t, useLang } from '../i18n/index.js';
import EntitySafeText from './EntitySafeText.jsx';

export default function DatabaseReadinessNotice() {
  useLang();
  const [status, setStatus] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    fetch('/api/ready', { cache: 'no-store' })
      .then(async (response) => ({ response, body: await response.json() }))
      .then(({ response, body }) => {
        if (!active) return;
        setStatus({ ...body, requestId: response.headers.get('X-Request-ID') || body.request_id });
      })
      .catch(() => { if (active) setStatus({ status: 'unavailable' }); });
    return () => { active = false; };
  }, [retry]);

  if (!status || ['ok', 'degraded'].includes(status.status)) return null;
  const pending = status.status === 'migration_pending';
  const drift = status.status === 'migration_drift';
  const title = pending ? t('db.pending_title') : drift ? t('db.drift_title') : t('db.unavailable_title');
  const message = pending ? t('db.pending_message') : drift ? t('db.drift_message') : t('db.unavailable_message');
  return (
    <section className="workspace-access-error db-readiness-notice" role="alert" data-testid="db-migration-notice">
      <strong>{title}</strong>
      <p>{message}</p>
      {status.migrations?.pending?.length > 0 && <details><summary>{t('db.pending_details')}</summary><ul>{status.migrations.pending.map((name) => <li key={name}><EntitySafeText>{name}</EntitySafeText></li>)}</ul></details>}
      {status.requestId && <small>{t('opsui.request_id')}: {status.requestId}</small>}
      <button className="btn-text" onClick={() => setRetry((n) => n + 1)}>{t('opsui.retry')}</button>
    </section>
  );
}
