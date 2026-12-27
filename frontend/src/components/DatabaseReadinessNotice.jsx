import { useEffect, useState } from 'react';
import { t, useLang } from '../i18n/index.js';
import { formatApiTime } from '../utils/datetime.js';
import EntitySafeText from './EntitySafeText.jsx';

// Trạng thái /api/ready mà banner không cần hiện. Mọi trạng thái khác
// (migration_pending, migration_drift, unavailable) đều là việc người dùng thấy.
const HIDDEN = ['ok', 'degraded'];
const RECHECK_MS = 60_000;

export default function DatabaseReadinessNotice() {
  useLang();
  const [status, setStatus] = useState(null);
  const [checkedAt, setCheckedAt] = useState(null);
  const [retry, setRetry] = useState(0);

  // Một nguồn kiểm tra duy nhất: mọi sự kiện (mount, focus, quay lại tab, nút Thử
  // lại, hẹn 60s) chỉ tăng `retry`, effect này đọc lại /api/ready. Lượt cũ có thể
  // về sau lượt mới (hoặc sau unmount) nên chỉ lượt mới nhất được ghi state.
  useEffect(() => {
    let active = true;
    fetch('/api/ready', { cache: 'no-store' })
      .then(async (response) => ({ response, body: await response.json() }))
      .then(({ response, body }) => {
        if (!active) return;
        setStatus({ ...body, requestId: response.headers.get('X-Request-ID') || body.request_id });
        setCheckedAt(new Date());
      })
      .catch(() => {
        if (!active) return;
        setStatus({ status: 'unavailable' });
        setCheckedAt(new Date());
      });
    return () => { active = false; };
  }, [retry]);

  // Một tab đã mở không được đứng yên với danh sách migration cũ: quản trị viên
  // migrate ở cửa sổ khác, người dùng quay lại tab này là phải thấy trạng thái mới.
  useEffect(() => {
    const recheck = () => setRetry((n) => n + 1);
    const onVisibility = () => { if (document.visibilityState === 'visible') recheck(); };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const visible = !!status && !HIDDEN.includes(status.status);
  // Khi banner đang hiện, tự kiểm lại mỗi phút để nó biến mất mà không cần F5.
  useEffect(() => {
    if (!visible) return undefined;
    const id = setInterval(() => setRetry((n) => n + 1), RECHECK_MS);
    return () => clearInterval(id);
  }, [visible]);

  if (!visible) return null;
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
      {checkedAt && <small data-testid="db-last-checked"> {t('db.last_checked', { time: formatApiTime(checkedAt) })}</small>}
      <button className="btn-text" onClick={() => setRetry((n) => n + 1)}>{t('opsui.retry')}</button>
    </section>
  );
}
