import { t, useLang } from '../i18n/index.js';
export function DataState({ kind = 'empty', reason, retry, requestId, error, action }) {
  useLang();
  const status = error?.status;
  const state = status === 403 ? 'forbidden' : status === 404 ? 'not-found' : error ? 'error' : kind;
  const title = state === 'forbidden' ? 'access.denied' : state === 'not-found' ? 'access.unavailable' : state === 'loading' ? 'g.loading' : state === 'error' ? 'opsui.load_failed' : 'g.no_data';
  const explanation = state === 'forbidden' ? t('access.denied_reason') : state === 'not-found' ? t('access.unavailable_reason') : error ? ([400,409,422].includes(status) ? error.message : t('access.load_failed_reason')) : reason;
  const allowRetry = !['forbidden', 'not-found'].includes(state);
  return <div className="operation-state" role={state === 'error' || state === 'forbidden' ? 'alert' : 'status'} data-testid="page-state" data-state={state}>
    <strong>{t(title)}</strong>{explanation && <p>{explanation}</p>}
    {(requestId || error?.requestId) && <small>{t('opsui.request_id')}: {requestId || error.requestId}</small>}
    {action}
    {retry && allowRetry && <button className="btn btn-secondary" onClick={retry}>{t('opsui.retry')}</button>}
  </div>;
}
export default DataState;
