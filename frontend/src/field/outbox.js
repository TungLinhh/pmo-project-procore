// DEPRECATED (S1-4): the field app is online-only and no production code calls
// `enqueue()` any more. Nothing on the device is promised to survive a lost
// connection, and the UI no longer claims an offline save. This module is kept
// only to read/drain entries that older builds left in localStorage (see
// tests/e2e/frontend-transport.mjs); do not add new call sites.
//
// Field offline outbox (Wave 2 B2): localStorage queue + background flush.
import { authorizedFetch, getUser } from '../api/index.js';
import { t } from '../i18n/index.js';
// The server validates queued edits. Network/401/429/5xx errors keep them queued;
// other 4xx errors mark entries dead for review.
// Photos are NOT queued here (online-only with retry — localStorage fits text).
const KEY = 'pmo_outbox_v1';
const DEVKEY = 'pmo_device_id';
const storageKey = () => {
  const user = getUser();
  return user?.id != null && user?.tenant_id != null ? `${KEY}:${user.tenant_id}:${user.id}:` : null;
};

function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(16).slice(2)}`);
}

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
  try {
    const items = [];
    for (let index = 0; index < localStorage.length; index++) {
      const itemKey = localStorage.key(index);
      if (!itemKey?.startsWith(key)) continue;
      const item = JSON.parse(localStorage.getItem(itemKey));
      if (item) items.push(item);
    }
    return items.sort((a, b) => String(a.client_timestamp).localeCompare(String(b.client_timestamp))
      || a.client_id.localeCompare(b.client_id));
  } catch { return []; }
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
// 2xx → dropped from outbox (server owns it now). 429/5xx/network → stays queued
// and record the attempt. Other 4xx → dead (shape the server rejects; retry is futile).
async function drain(key) {
  const results = [];
  for (;;) {
    if (storageKey() !== key) break;
    const it = readQueue(key).find((i) => i.status === 'queued' || i.status === 'sending');
    if (!it) break;
    it.status = 'sending';
    it.attempts += 1;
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
      const retry = !e.status || e.status === 401 || e.status === 429 || e.status >= 500;
      it.status = retry ? 'queued' : 'dead';
      it.last_error = String(e.message || e).slice(0, 120);
      saveItem(it, key);
      results.push({ client_id: it.client_id, ok: false, retry });
      if (retry) break; // offline: stop draining, wait for the next online event
    }
  }
  return results;
}

const flushing = new Map();
export function flush() {
  const key = storageKey();
  if (!key) return Promise.resolve([]);
  if (flushing.has(key)) return flushing.get(key);
  const run = globalThis.navigator?.locks
    ? navigator.locks.request(`pmo-outbox-flush:${key}`, () => drain(key)) : drain(key);
  const pending = run.finally(() => { flushing.delete(key); });
  flushing.set(key, pending);
  return pending;
}

export function clearDead() {
  const key = storageKey();
  for (const item of readQueue(key).filter((i) => i.status === 'dead')) removeItem(item, key);
}

// Auto-flush on reconnect (registered once by field shells).
let wired = false;
export function wireAutoFlush() {
  if (!wired) {
    wired = true;
    window.addEventListener('online', () => flush().catch(() => {}));
  }
  if (navigator.onLine) flush().catch(() => {});
}
