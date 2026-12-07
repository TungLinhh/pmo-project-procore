// Provider contract tests: no inference, database writes, or paid calls.
import assert from 'node:assert/strict';
import { postJson, runChat, validateEmbeddings, orderedEmbeddings, aiError } from '../../backend/src/lib/ai/transport.js';
import { validateRoute } from '../../backend/src/lib/ai/catalog.js';
import { CHAT_MODEL } from '../../backend/src/lib/ai/model-preference.js';
process.env.AI_MOCK = '0';
const original = globalThis.fetch;
let calls = 0;
try {
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ error: { code: 503, message: 'overloaded' } }), { status: 200 }); };
  await assert.rejects(postJson('https://provider.invalid', {}, {}), e => e.status === 503 && e.retryable);
  assert.equal(calls, 1, 'transport never retries internally');
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'daily quota exhausted' } }), { status: 429, headers: { 'Retry-After': '30' } });
  await assert.rejects(postJson('https://provider.invalid', {}, {}), e => e.code === 'AI_QUOTA_EXHAUSTED' && !e.retryable && e.retryAfterMs === 30000);
  globalThis.fetch = async () => new Response('not JSON', { status: 200 });
  await assert.rejects(postJson('https://provider.invalid', {}, {}), e => e.code === 'AI_INVALID_RESPONSE');
  const attempts = [];
  const candidate = (model, chat) => ({ model, provider: 'openrouter', adapter: { chat } });
  calls = 0;
  const result = await runChat([
    candidate('primary', async () => { calls++; throw aiError('busy', 503, 'AI_PROVIDER_ERROR', { retryable: true }); }),
    candidate('fallback', async () => { calls++; return { text: 'answer' }; }),
  ], { system: 's', user: 'u' }, { retryDelayMs: 0, onAttempt: async (c, a) => attempts.push(a) });
  assert.equal(calls, 3); assert.equal(result.fallback, true); assert.equal(result.attempts, 3); assert.equal(attempts.length, 3);
  calls = 0;
  await assert.rejects(runChat([candidate('daily', async () => { calls++; throw aiError('quota', 429, 'AI_QUOTA_EXHAUSTED'); }),
    candidate('fallback', async () => { calls++; return { text: 'bad' }; })], { user: 'u' }), e => e.code === 'AI_QUOTA_EXHAUSTED');
  assert.equal(calls, 1, 'daily quotas never trigger fallback');
  calls = 0;
  const empty = await runChat([candidate('empty', async () => { calls++; return { text: calls === 1 ? '' : 'valid', inTokens: 12, outTokens: 30 }; })],
    { user: 'u' }, { retryDelayMs: 0 });
  assert.equal(empty.attempts, 2);
  await assert.rejects(runChat([candidate('slow', async ({ timeoutMs }) => { assert.ok(timeoutMs <= 20); throw aiError('wait', 429, 'AI_RATE_LIMITED', { retryable: true, retryAfterMs: 100 }); })],
    { user: 'u' }, { budgetMs: 20 }), e => e.code === 'AI_RATE_LIMITED');
  const aborted = new AbortController(); aborted.abort();
  const truncatedAttempts = [];
  const truncated = await runChat([
    candidate('truncated', async () => ({ text: '{"claims":[]}', finishReason: 'length', outTokens: 1600 })),
    candidate('complete', async () => ({ text: '{"claims":[]}', finishReason: 'stop' })),
  ], { user: 'u', metricJson: true }, { retryDelayMs: 0, onAttempt: (route, outcome) => truncatedAttempts.push({ model: route.model, status: outcome.status, code: outcome.error?.code }) });
  assert.equal(truncated.model, 'complete', 'token-limited output must never count as a completed model answer');
  assert.deepEqual(truncatedAttempts[0], { model: 'truncated', status: 'error', code: 'AI_OUTPUT_TRUNCATED' });
  await assert.rejects(runChat([candidate('cancel', async () => ({ text: 'bad' }))], { signal: aborted.signal }), e => e.code === 'AI_CANCELLED');
  globalThis.fetch = async (url, opts) => ({ ok: true, status: 200, headers: new Headers(),
    json: () => new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new DOMException('Body aborted', 'AbortError')), { once: true });
    }) });
  const keepAlive = setTimeout(() => {}, 100);
  try { await assert.rejects(postJson('https://provider.invalid', {}, {}, 10), e => e.code === 'AI_TIMEOUT'); }
  finally { clearTimeout(keepAlive); }
  const vector = new Array(2048).fill(0.1);
  validateEmbeddings([vector], 1);
  for (const invalid of [[], [vector, vector], [[1]], [null], [vector.map((v, i) => i ? v : NaN)], [vector.map((v, i) => i ? v : '1')]]) {
    assert.throws(() => validateEmbeddings(invalid, 1), e => e.code === 'AI_INVALID_EMBEDDING');
  }
  assert.deepEqual(orderedEmbeddings([{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }], 2), [[1], [2]]);
  assert.throws(() => orderedEmbeddings([{ index: 0 }, { index: 0 }], 2));
  await assert.rejects(validateRoute({ purpose: 'chat', provider: 'openrouter', model: 'paid' }), e => e.code === 'AI_MODEL_NOT_ALLOWED');
  await assert.rejects(validateRoute({ purpose: 'chat', provider: 'openai', model: 'anything:free' }), e => e.code === 'AI_MODEL_NOT_ALLOWED');
  for (const [name, models, code] of [
    ['priced', [{ id: CHAT_MODEL, pricing: { prompt: '0', completion: '0.01' } }], 'AI_PAID_ROUTE_DISABLED'],
    ['unverified', [{ id: CHAT_MODEL, pricing: {} }], 'AI_PAID_ROUTE_DISABLED'],
    ['missing', [], 'AI_MODEL_UNAVAILABLE'],
    ['valid', [{ id: CHAT_MODEL, pricing: { prompt: '0', completion: '0' } }], null],
  ]) {
    globalThis.fetch = async () => new Response(JSON.stringify({ data: models }));
    const { validateRoute: validate } = await import(`../../backend/src/lib/ai/catalog.js?pricing=${name}`);
    const route = { purpose: 'chat', provider: 'openrouter', model: CHAT_MODEL };
    if (code) await assert.rejects(validate(route), error => error.code === code);
    else assert.equal((await validate(route)).id, CHAT_MODEL);
  }
  console.log('PASS — AI transport, attempt limits, cancellation, quotas, free-only policy, embedding contracts');
} finally { globalThis.fetch = original; }
