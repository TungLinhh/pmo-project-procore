// Toast/Snackbar - góc dưới trái, 2 loại success/error, tự ẩn 3s, click tắt sớm
// Dùng: import { toast } from '../components/Toast.jsx'
//       toast.success('Saved'); toast.error('Failed: ' + e.message)
import { useEffect, useState, useCallback, useRef } from 'react';
import { subscribeToasts } from './toast.js';
import { t } from '../i18n/index.js';

function ToastItem({ item, onClose }) {
  const [exiting, setExiting] = useState(false);
  // P2-11: stacked timeouts — every click/exit scheduled its own orphan
  // setTimeout(onClose). All timers live in one ref, cleared on unmount, and
  // scheduleClose() is idempotent so rapid clicks can't queue duplicate closes.
  const timers = useRef([]);
  const closed = useRef(false);
  const scheduleClose = useCallback((delay) => {
    if (closed.current) return;
    closed.current = true;
    setExiting(true);
    timers.current.push(setTimeout(() => onClose(item.id), delay));
  }, [item.id, onClose]);
  useEffect(() => {
    timers.current.push(setTimeout(() => scheduleClose(200), 3000));
    const stash = timers.current;
    return () => stash.forEach(clearTimeout);
  }, [scheduleClose]);

  const colors = {
    success: { bg: 'var(--c-solid-ok)', icon: '✓' },
    error: { bg: 'var(--c-solid-alert)', icon: '✕' },
    info: { bg: 'var(--c-solid-info)', icon: 'ⓘ' },
  };
  const c = colors[item.type] || colors.info;

  return (
    <div
      data-testid="toast"
      data-toast-type={item.type}
      className={`toast toast-${item.type} ${exiting ? 'toast-exit' : ''}`}
      role={item.type === 'error' ? 'alert' : 'status'}
      tabIndex={0}
      onClick={() => scheduleClose(200)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          scheduleClose(200);
        } else if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
          e.preventDefault();
          scheduleClose(200);
        }
      }}
    >
      <span className="toast-icon" style={{ background: c.bg }}>{c.icon}</span>
      <span className="toast-msg">{item.message}</span>
      <button className="toast-close" onClick={(e) => { e.stopPropagation(); scheduleClose(200); }} aria-label={t('g.close')}>×</button>
    </div>
  );
}

export default function ToastContainer() {
  const [items, setItems] = useState([]);
  const onClose = useCallback((id) => setItems(arr => arr.filter(x => x.id !== id)), []);
  useEffect(() => {
    const fn = (t) => setItems(arr => [...arr, t]);
    return subscribeToasts(fn);
  }, []);
  if (items.length === 0) return null;
  return (
    <div className="toast-container">
      {items.map(it => <ToastItem key={it.id} item={it} onClose={onClose} />)}
    </div>
  );
}
