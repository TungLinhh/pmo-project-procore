// Execute the actual browser API client against controlled responses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../frontend/src/api/index.js', import.meta.url), 'utf8')
  .replace("import { localDay, todayLocal } from '../utils/datetime.js';", "const todayLocal = () => '2026-10-07'; const localDay = (v) => String(v || '').slice(0, 10);")
  .replace("import { t } from '../i18n/index.js';", 'const t = key => key;');
const savedFetch = globalThis.fetch;
const storage = new Map([['pmo_token', 'old'], ['pmo_refresh', 'refresh-old']]);
globalThis.localStorage = { get length() { return storage.size; }, key: index => [...storage.keys()][index] ?? null,
  getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) };
globalThis.window = { addEventListener() {} };
let lock = Promise.resolve();
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (name, fn) => {
  const next = lock.then(fn); lock = next.catch(() => {}); return next;
} } } });
const load = id => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${id}`);
try {
  const first = await load('first'); const second = await load('second');
  let refreshCalls = 0; const bodies = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/auth/refresh')) {
      refreshCalls++; assert.equal(JSON.parse(options.body).refresh_token, 'refresh-old');
      await new Promise(r => setTimeout(r, 20));
      return Response.json({ token: 'new', refresh_token: 'refresh-new' });
    }
    bodies.push(options.body);
    return options.headers.Authorization === 'Bearer new' ? Response.json({ ok: true }) : Response.json({ error: 'expired' }, { status: 401 });
  };
  const body = { value: 42 };
  const results = await Promise.all([first.request('/write', { method: 'POST', body }), first.request('/write', { method: 'POST', body }), second.request('/write', { method: 'POST', body })]);
  assert.equal(refreshCalls, 1, 'simultaneous requests and two tabs rotate only once');
  assert.ok(results.every(r => r.ok)); assert.deepEqual(body, { value: 42 });
  assert.ok(bodies.every(b => b === '{"value":42}'), 'retries preserve serialization');
  storage.set('pmo_token', 'other-tab');
  globalThis.fetch = async (url, options) => { assert.equal(options.headers.Authorization, 'Bearer other-tab'); return new Response('blob'); };
  assert.equal(await (await first.authorizedFetch('/api/download')).text(), 'blob');
  globalThis.fetch = async () => Response.json({ error: 'busy', code: 'AI_RATE_LIMITED', citations: [{ resource_id: 12 }], retry_after_ms: 2000 }, { status: 429, headers: { 'X-Request-ID': 'request-12' } });
  await assert.rejects(first.request('/ai/ask'), e => e.response.citations[0].resource_id === 12 && e.requestId === 'request-12' && e.retryAfterMs === 2000);
  await assert.rejects(first.authorizedFetch('https://external.invalid'), /API URL required/);
  storage.set('pmo_token', 'old'); storage.set('pmo_refresh', 'refresh-old'); refreshCalls = 0;
  const form = new FormData(); form.append('file', new Blob(['file']), 'sample.txt');
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/auth/refresh')) { refreshCalls++; return Response.json({ token: 'new', refresh_token: 'refresh-new' }); }
    assert.equal(options.body, form); assert.equal(options.headers['Content-Type'], undefined);
    return options.headers.Authorization === 'Bearer new' ? Response.json({ ok: true }) : Response.json({}, { status: 401 });
  };
  await first.authorizedFetch('/api/upload/batch', { method: 'POST', body: form }); assert.equal(refreshCalls, 1);
  globalThis.fetch = async () => Response.json([], { headers: { 'X-Total-Count': '100' } });
  assert.equal((await first.requestPage('/rows')).total, 100);
  globalThis.fetch = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer forced-password-token');
    assert.equal(options.authToken, undefined);
    return Response.json({ error: 'expired' }, { status: 401 });
  };
  await assert.rejects(first.request('/me/password', { authToken: 'forced-password-token' }), e => e.status === 401);
  storage.set('pmo_token', 'expired-before-logout');
  storage.set('pmo_refresh', 'refresh-before-logout');
  let finishRefresh, refreshStarted;
  const started = new Promise(resolve => { refreshStarted = resolve; });
  globalThis.fetch = async () => {
    refreshStarted();
    return new Promise(resolve => { finishRefresh = resolve; });
  };
  const lateRefresh = first.auth.refresh();
  await started;
  first.setToken(null); first.setRefreshToken(null); first.setUser(null);
  finishRefresh(Response.json({ token: 'late-access', refresh_token: 'late-refresh' }));
  assert.equal(await lateRefresh, false, 'a response from the ended session is discarded');
  assert.equal(storage.has('pmo_token'), false, 'late refresh cannot log the user back in');
  assert.equal(storage.has('pmo_refresh'), false, 'late refresh cannot restore revoked credentials');
  first.setToken('user-a'); first.setRefreshToken('refresh-a'); first.setUser({ id: 1, tenant_id: 1 });
  let finishOldRequest;
  const accountRequests = [];
  globalThis.fetch = async (url, options) => {
    accountRequests.push(options.headers.Authorization);
    return new Promise(resolve => { finishOldRequest = resolve; });
  };
  const oldWrite = first.request('/write', { method: 'POST', body: { value: 17 } });
  await new Promise(resolve => setImmediate(resolve));
  first.setToken('user-b'); first.setRefreshToken('refresh-b'); first.setUser({ id: 2, tenant_id: 1 });
  finishOldRequest(Response.json({ error: 'expired' }, { status: 401 }));
  globalThis.fetch = async (url, options) => {
    accountRequests.push(options.headers.Authorization);
    return Response.json({ ok: true });
  };
  await assert.rejects(oldWrite, error => error.status === 401,
    'an old user request is not replayed under the new account');
  assert.deepEqual(accountRequests, ['Bearer user-a']);
  const outboxSource = readFileSync(new URL('../../frontend/src/field/outbox.js', import.meta.url), 'utf8')
    .replace("import { authorizedFetch, getUser } from '../api/index.js';", 'const authorizedFetch = globalThis.testAuthorizedFetch; const getUser = globalThis.testGetUser;')
    .replace("import { t } from '../i18n/index.js';", 'const t = k => k;')
    .replace("import { newId } from '../utils/id.js';", 'const newId = () => `c-${Date.now()}-${Math.random().toString(16).slice(2)}`;');
  globalThis.testAuthorizedFetch = first.authorizedFetch;
  globalThis.testGetUser = first.getUser;
  const outbox = await import(`data:text/javascript;base64,${Buffer.from(outboxSource).toString('base64')}`);
  const queueKey = () => `pmo_outbox_v1:${first.getUser().tenant_id}:${first.getUser().id}:`;
  outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'offline work' } });
  globalThis.fetch = async () => Response.json({ error: 'invalid' }, { status: 422 });
  assert.equal((await outbox.flush())[0].retry, false);
  assert.equal(outbox.loadOutbox()[0].status, 'dead');
  for (const key of storage.keys()) if (key.startsWith(queueKey())) storage.delete(key);
  outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'offline work' } });
  globalThis.fetch = async () => Response.json({ error: 'busy' }, { status: 429 });
  assert.equal((await outbox.flush())[0].retry, true);
  assert.equal(outbox.loadOutbox()[0].status, 'queued');
  globalThis.fetch = async () => Response.json({ deduped: true });
  assert.equal((await outbox.flush({ force: true }))[0].ok, true);
  assert.equal(outbox.loadOutbox().length, 0);
  const oldest = outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'first queued entry' } });
  let releaseFirst, firstStarted;
  const sending = new Promise(resolve => { firstStarted = resolve; });
  const sentIds = [];
  globalThis.fetch = async (url, options) => {
    const id = JSON.parse(options.body).client_id;
    sentIds.push(id);
    if (id === oldest.client_id && sentIds.filter(value => value === id).length === 1) {
      firstStarted();
      return new Promise(resolve => { releaseFirst = resolve; });
    }
    return Response.json({ ok: true });
  };
  const draining = outbox.flush();
  await sending;
  const newest = outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'added during flush' } });
  const concurrent = outbox.flush();
  releaseFirst(Response.json({ ok: true }));
  await Promise.all([draining, concurrent]);
  assert.equal(sentIds.filter(id => id === oldest.client_id).length, 1, 'concurrent flushes send an entry only once');
  assert(sentIds.includes(newest.client_id) || outbox.loadOutbox().some(item => item.client_id === newest.client_id),
    'an entry enqueued during a request is sent or remains stored');
  await outbox.flush();
  assert(sentIds.includes(newest.client_id), 'the newer entry eventually reaches the server');
  assert.equal(outbox.loadOutbox().length, 0);
  const originalSet = globalThis.localStorage.setItem;
  const originalError = console.error;
  try {
    globalThis.localStorage.setItem = (key, value) => {
      if (key.startsWith('pmo_outbox_v1:')) throw new Error('Storage quota exceeded');
      originalSet(key, value);
    };
    console.error = () => {};
    assert.throws(() => outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'unsaved work' } }),
      /Storage quota exceeded/, 'enqueue reports failure instead of claiming the entry was stored');
    assert.match(outbox.outboxLastSaveError().message, /Storage quota exceeded/);
    assert.equal(outbox.loadOutbox().length, 0);
  } finally {
    globalThis.localStorage.setItem = originalSet;
    console.error = originalError;
  }
  first.setToken('owner-a'); first.setUser({ id: 31, tenant_id: 7 });
  const ownerAFirst = outbox.enqueue({ client_timestamp: '2026-12-04T00:00:00.001Z', resource_type: 'daily_report', resource_json: { notes: 'account A first' } });
  const ownerASecond = outbox.enqueue({ client_timestamp: '2026-12-04T00:00:00.002Z', resource_type: 'daily_report', resource_json: { notes: 'account A second' } });
  first.setToken('owner-b'); first.setUser({ id: 32, tenant_id: 7 });
  assert.equal(outbox.loadOutbox().length, 0, 'another account cannot see the previous user queue');
  let finishOwnerA, ownerAStarted;
  const ownerSending = new Promise(resolve => { ownerAStarted = resolve; });
  const deliveries = [];
  globalThis.fetch = async (url, options) => {
    const id = JSON.parse(options.body).client_id;
    deliveries.push({ id, authorization: options.headers.Authorization });
    if (id === ownerAFirst.client_id) {
      ownerAStarted();
      return new Promise(resolve => { finishOwnerA = resolve; });
    }
    return Response.json({ ok: true });
  };
  first.setToken('owner-a'); first.setUser({ id: 31, tenant_id: 7 });
  const ownerDraining = outbox.flush();
  await ownerSending;
  first.setToken('owner-b'); first.setUser({ id: 32, tenant_id: 7 });
  const ownerB = outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'account B entry' } });
  const ownerBDraining = outbox.flush();
  finishOwnerA(Response.json({ ok: true }));
  await Promise.all([ownerDraining, ownerBDraining]);
  assert.deepEqual(deliveries, [
    { id: ownerAFirst.client_id, authorization: 'Bearer owner-a' },
    { id: ownerB.client_id, authorization: 'Bearer owner-b' },
  ], 'a response for A updates only A queue; the next A entry never sends as B');
  assert.equal(outbox.loadOutbox().length, 0, 'B queue drains independently');
  first.setToken('owner-a'); first.setUser({ id: 31, tenant_id: 7 });
  assert.deepEqual(outbox.loadOutbox().map(item => item.client_id), [ownerASecond.client_id], 'A work remains stored for A');
  await outbox.flush();
  assert.equal(deliveries.at(-1).authorization, 'Bearer owner-a');
  first.setUser({ id: 31, tenant_id: 8 });
  assert.equal(outbox.loadOutbox().length, 0, 'tenant identity also partitions the queue');
  const legacy = JSON.stringify([{ client_id: 'legacy-unowned', status: 'queued', resource_type: 'daily_report', resource_json: { notes: 'unowned work' } }]);
  storage.set('pmo_outbox_v1', legacy);
  assert.equal(outbox.legacyOutboxCount(), 1);
  const beforeLegacyFlush = deliveries.length;
  await outbox.flush();
  assert.equal(deliveries.length, beforeLegacyFlush, 'unowned legacy entries never send under a newly signed-in account');
  assert.equal(storage.get('pmo_outbox_v1'), legacy, 'legacy entries remain intact for recovery');
  const startup = outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'retained from an earlier offline visit' } });
  navigator.onLine = true;
  outbox.wireAutoFlush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(deliveries.at(-1).id, startup.client_id, 'opening the field shell online drains retained work without waiting for another online event');
  assert.equal(outbox.loadOutbox().length, 0);
  navigator.onLine = false;
  const otherOutbox = await import(`data:text/javascript;base64,${Buffer.from(outboxSource).toString('base64')}#other-tab`);
  const setItem = localStorage.setItem;
  let interleaved = null, interleaving = false;
  localStorage.setItem = (key, value) => {
    if (key.startsWith(queueKey()) && !interleaving) {
      interleaving = true;
      interleaved = otherOutbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'other tab entry' } });
    }
    return setItem(key, value);
  };
  let original;
  try {
    original = outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'first tab entry' } });
  } finally { localStorage.setItem = setItem; }
  assert.deepEqual(new Set(outbox.loadOutbox().map(item => item.client_id)), new Set([original.client_id, interleaved.client_id]),
    'interleaved enqueues from two tabs preserve both entries');
  await Promise.all([outbox.flush(), otherOutbox.flush()]);
  for (const item of [original, interleaved]) assert.equal(deliveries.filter(row => row.id === item.client_id).length, 1,
    'cross-tab flush locking sends each entry only once');
  assert.equal(outbox.loadOutbox().length, 0);
  console.log('PASS — browser transport, single flight, cross-tab refresh, multipart retry, errors, downloads, pagination');
} finally { globalThis.fetch = savedFetch; }
