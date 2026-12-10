import { t } from '../i18n/index.js';

const listeners = new Set();
let counter = 0;
const emit = (item) => listeners.forEach((listener) => listener(item));

export const toast = {
  success: (message) => emit({ id: ++counter, type: 'success', message }),
  error: (message) => emit({ id: ++counter, type: 'error', message }),
  info: (message) => emit({ id: ++counter, type: 'info', message }),
};

export function subscribeToasts(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const recentlyShown = new Map();
const DEDUPE_WINDOW_MS = 30000;

export function reportUnhandled(message) {
  const now = Date.now();
  for (const [seen, at] of recentlyShown) {
    if (now - at >= DEDUPE_WINDOW_MS) recentlyShown.delete(seen);
  }
  const last = recentlyShown.get(message) || 0;
  if (now - last < DEDUPE_WINDOW_MS) return;
  recentlyShown.set(message, now);
  toast.error(message);
}

if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const raw = reason?.response?.error || reason?.message || '';
    const text = /Failed to fetch|NetworkError|Load failed|ERR_CONNECTION/i.test(raw)
      ? t('toast.offline_title')
      : raw ? String(raw) : t('toast.action_incomplete');
    reportUnhandled(text.slice(0, 160));
  });
}
