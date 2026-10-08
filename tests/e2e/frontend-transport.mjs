// Execute the actual browser API client against controlled responses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../frontend/src/api/index.js', import.meta.url), 'utf8')
  .replace("import { todayLocal } from '../utils/datetime.js';", "const todayLocal = () => '2026-10-07';")
  .replace("import { t } from '../i18n/index.js';", 'const t = key => key;');
const savedFetch = globalThis.fetch;
const storage = new Map([['pmo_token', 'old'], ['pmo_refresh', 'refresh-old']]);
globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) };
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
  const outboxSource = readFileSync(new URL('../../frontend/src/field/outbox.js', import.meta.url), 'utf8')
    .replace("import { authorizedFetch } from '../api/index.js';", 'const authorizedFetch = globalThis.testAuthorizedFetch;')
    .replace("import { t } from '../i18n/index.js';", 'const t = k => k;');
  globalThis.testAuthorizedFetch = first.authorizedFetch;
  const outbox = await import(`data:text/javascript;base64,${Buffer.from(outboxSource).toString('base64')}`);
  outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'offline work' } });
  globalThis.fetch = async () => Response.json({ error: 'invalid' }, { status: 422 });
  assert.equal((await outbox.flush())[0].retry, false);
  assert.equal(outbox.loadOutbox()[0].status, 'dead');
  storage.delete('pmo_outbox_v1');
  outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes: 'offline work' } });
  globalThis.fetch = async () => Response.json({ error: 'busy' }, { status: 429 });
  assert.equal((await outbox.flush())[0].retry, true);
  assert.equal(outbox.loadOutbox()[0].status, 'queued');
  globalThis.fetch = async () => Response.json({ deduped: true });
  assert.equal((await outbox.flush())[0].ok, true);
  assert.equal(outbox.loadOutbox().length, 0);
  console.log('PASS — browser transport, single flight, cross-tab refresh, multipart retry, errors, downloads, pagination');
} finally { globalThis.fetch = savedFetch; }
