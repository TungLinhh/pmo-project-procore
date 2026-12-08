// DEPRECATED (S1-4): the field app is online-only and no production code calls
// `enqueue()` any more. Nothing on the device is promised to survive a lost
// connection, and the UI no longer claims an offline save. This module is kept
// only to read/drain entries that older builds left in localStorage (see
// tests/e2e/frontend-transport.mjs); do not add new call sites.
//
// Field offline outbox (Wave 2 B2): localStorage queue + background flush.
import { authorizedFetch, getUser } from '../api/index.js';
import { t } from '../i18n/index.js';
import { newId } from '../utils/id.js';
// The server validates queued edits. Network/401/429/5xx errors keep them queued;
// other 4xx errors mark entries dead for review.
// Photos are NOT queued here (online-only with retry — localStorage fits text).
const KEY = 'pmo_outbox_v1';
const DEVKEY = 'pmo_device_id';
// Một lỗi tạm thời không được biến thành mất dữ liệu: entry còn được thử lại
// tới ngưỡng này (có backoff) rồi mới DEAD, và DEAD vẫn có đường sống lại.
const MAX_ATTEMPTS = 5;
const BACKOFF_BASE_MS = 2000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;
const storageKey = () => {
  const user = getUser();
  return user?.id != null && user?.tenant_id != null ? `${KEY}:${user.tenant_id}:${user.id}:` : null;
};

function uid() {
  return newId();
}

const backoffMs = (attempts) => Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
const isDue = (item, now = Date.now()) => !item.next_attempt_at || Date.parse(item.next_attempt_at) <= now;

export function deviceId() {
  let id = null;
  try {
    id = localStorage.getItem(DEVKEY);
    if (!id) { id = uid(); localStorage.setItem(DEVKEY, id); }
  } catch { id = 'unknown-device'; }
  return id;
}

function readQueue(key) {
  if (!key) return [];
  const items = [];
  const broken = [];
  for (let index = 0; index < localStorage.length; index++) {
    const itemKey = localStorage.key(index);
    if (!itemKey?.startsWith(key)) continue;
    try {
      const item = JSON.parse(localStorage.getItem(itemKey));
      if (item) items.push(item);
      else broken.push({ itemKey, reason: 'empty entry' });
    } catch (e) {
      // Một entry hỏng không được kéo cả hàng đợi xuống: bỏ đúng key đó,
      // giữ các entry tốt, và để lại dấu vết thay vì im lặng.
      broken.push({ itemKey, reason: e.message });
    }
  }
  for (const { itemKey, reason } of broken) {
    console.error(t('obbox.corrupt_item'), itemKey, reason);
    try { localStorage.removeItem(itemKey); } catch { /* quota/denied: entry stays for the next read */ }
  }
  return items.sort((a, b) => String(a.client_timestamp).localeCompare(String(b.client_timestamp))
    || a.client_id.localeCompare(b.client_id));
}

export const loadOutbox = () => readQueue(storageKey());
// Old entries have no author metadata. Retain them for recovery without
// assigning ownership to whichever account happens to sign in next.
export function legacyOutboxCount() {
  try {
    const items = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(items) ? items.length : 0;
  } catch { return 0; }
}

// Swallowing a localStorage quota error loses the queue with no trace: the
// in-memory copy dies with this function and /field/sync then reports "all
// synced" while the entries are gone. Surface it instead.
let lastSaveError = null;
function persist(change) {
  try {
    change();
    lastSaveError = null;
  } catch (e) {
    lastSaveError = e;
    console.error(t('obbox.save_failed'), e);
    throw e;
  }
  try { window.dispatchEvent(new Event('pmo:outbox')); } catch { /* non-browser */ }
}

function saveItem(item, key = storageKey()) {
  persist(() => {
    if (!key) throw new Error(t('toast.action_incomplete'));
    // Each entry owns its key. Two tabs can enqueue independently without
    // replacing a shared array or waiting for a network request to finish.
    localStorage.setItem(`${key}${item.client_id}`, JSON.stringify(item));
  });
}

const removeItem = (item, key) => persist(() => localStorage.removeItem(`${key}${item.client_id}`));

export const outboxLastSaveError = () => lastSaveError;

// enqueue(entry {resource_type, server_record_id, resource_json}):
// stores + tries an immediate flush when online. Returns the stored item.
//
// Authentication and refresh use the shared transport; 401 stays queued.
export function enqueue(entry) {
  const item = {
    client_id: uid(),
    device_id: deviceId(),
    client_timestamp: new Date().toISOString(),
    status: 'queued', // queued | sending | dead
    attempts: 0,
    last_error: null,
    ...entry,
  };
  saveItem(item);
  if (navigator.onLine) flush().catch(() => {});
  return item;
}

// flush(): push every queued item to /api/sync/enqueue.
// 2xx → dropped from outbox (server owns it now). 429/5xx/network/408/425/401
// → stays queued with exponential backoff; only after MAX_ATTEMPTS does it go
// dead. Other 4xx → dead immediately (the server rejects the shape; retry is
// futile) but `retryDead()` can still put it back for review.
async function drain(key, { force = false } = {}) {
  const results = [];
  for (;;) {
    if (storageKey() !== key) break;
    const it = readQueue(key).find((i) => (i.status === 'queued' || i.status === 'sending') && (force || isDue(i)));
    if (!it) break;
    it.status = 'sending';
    it.attempts = Number(it.attempts || 0) + 1;
    it.next_attempt_at = null;
    saveItem(it, key);
    try {
      const r = await authorizedFetch('/api/sync/enqueue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: it.client_id,
          resource_type: it.resource_type,
          server_record_id: it.server_record_id ?? null,
          resource_json: it.resource_json,
          client_timestamp: it.client_timestamp,
          device_id: it.device_id,
        }),
      });
      const body = await r.json().catch(() => ({}));
      removeItem(it, key);
      results.push({ client_id: it.client_id, ok: true, deduped: !!body.deduped });
    } catch (e) {
      const transient = !e.status || e.status === 401 || e.status === 408 || e.status === 425 || e.status === 429 || e.status >= 500;
      const retry = transient && it.attempts < MAX_ATTEMPTS;
      it.status = retry ? 'queued' : 'dead';
      it.last_error = String(e.message || e).slice(0, 120);
      it.dead_kind = retry ? null : (transient ? 'attempts' : 'validation');
      if (retry) it.next_attempt_at = new Date(Date.now() + backoffMs(it.attempts)).toISOString();
      saveItem(it, key);
      results.push({ client_id: it.client_id, ok: false, retry, attempts: it.attempts, status: it.status });
      if (retry) break; // wait for the backoff timer / next online event
    }
  }
  return results;
}

// Dead entries are not a graveyard: the user (or the next online event) can
// revive them. Reset attempts too, otherwise a revived entry dies on the next
// failure without a fresh budget.
export function retryDead() {
  const key = storageKey();
  if (!key) return 0;
  let revived = 0;
  for (const item of readQueue(key)) {
    if (item.status !== 'dead') continue;
    saveItem({ ...item, status: 'queued', attempts: 0, last_error: null, dead_kind: null, next_attempt_at: null }, key);
    revived++;
  }
  if (revived && globalThis.navigator?.onLine) flush({ force: true }).catch(() => {});
  return revived;
}

let retryTimer = null;
function scheduleRetry(key) {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  const waiting = readQueue(key).filter((i) => i.status === 'queued' && i.next_attempt_at);
  if (!waiting.length) return;
  const earliest = Math.min(...waiting.map((i) => Date.parse(i.next_attempt_at)));
  retryTimer = setTimeout(() => { retryTimer = null; flush().catch(() => {}); }, Math.max(0, earliest - Date.now()));
  retryTimer.unref?.(); // Node tests must not hang on a pending backoff timer
}

const flushing = new Map();
export function flush(options = {}) {
  const key = storageKey();
  if (!key) return Promise.resolve([]);
  if (flushing.has(key)) return flushing.get(key);
  const run = globalThis.navigator?.locks
    ? navigator.locks.request(`pmo-outbox-flush:${key}`, () => drain(key, options)) : drain(key, options);
  const pending = run.finally(() => { flushing.delete(key); scheduleRetry(key); });
  flushing.set(key, pending);
  return pending;
}

export function clearDead() {
  const key = storageKey();
  for (const item of readQueue(key).filter((i) => i.status === 'dead')) removeItem(item, key);
}

// Auto-flush on reconnect (registered once by field shells). Coming back
// online also revives dead entries: a death caused by a flaky connection must
// not outlive the connection.
let wired = false;
export function wireAutoFlush() {
  if (!wired) {
    wired = true;
    window.addEventListener('online', () => { retryDead(); flush({ force: true }).catch(() => {}); });
  }
  if (navigator.onLine) flush().catch(() => {});
}
