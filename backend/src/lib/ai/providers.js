import {preferFreeModels} from './model-preference.js';
// AI provider abstraction (v0.7.0 §1): switchable chat/embed routing per tenant.
// Keys live ONLY in env; the DB stores the env var NAME (ai_provider_configs).
// Zero new npm deps — native fetch against the three REST APIs.
// AI_MOCK=1: deterministic fake adapter (unit/CI use, zero spend, no network).
import { getDb } from '../../db/index.js';
import { postJson, runChat, orderedEmbeddings, validateEmbeddings } from './transport.js';
import { validateRoute } from './catalog.js';
import { providerCredential } from './credentials.js';
import { acquireAiSlot } from './limits.js';

export const CHAT_PROVIDERS = ['openai', 'anthropic', 'google', 'openrouter'];
const MOCK = process.env.AI_MOCK === '1' && process.env.NODE_ENV !== 'production';

// Rough $/1M-token price book (estimates for cap accounting, not billing).
// Unknown models fall back HIGH so caps stay protective.
// Free-tier models (OpenRouter :free) cost nothing — matched first.
const PRICE = [
  { re: /:free$/i, in: 0, out: 0 },
  { re: /gpt-4o-mini/i, in: 0.15, out: 0.6 },
  { re: /gpt-4o/i, in: 2.5, out: 10 },
  { re: /text-embedding-3-small/i, in: 0.02, out: 0 },
  { re: /text-embedding/i, in: 0.13, out: 0 },
  { re: /haiku/i, in: 1, out: 5 },
  { re: /sonnet/i, in: 3, out: 15 },
  { re: /opus/i, in: 15, out: 75 },
  { re: /claude/i, in: 3, out: 15 },
  { re: /gemini.*flash/i, in: 0.1, out: 0.4 },
  { re: /gemini/i, in: 1.25, out: 5 },
  { re: /embedding/i, in: 0.05, out: 0 },
];
export function priceFor(model) {
  const hit = PRICE.find((p) => p.re.test(model || ''));
  return hit || { in: 2, out: 6 };
}
const estCost = (provider, model, tin, tout) => {
  if (provider === 'mock' || String(model || '').startsWith('mock')) return 0;
  const p = priceFor(model);
  return Number((((tin * p.in + tout * p.out) / 1e6)).toFixed(6));
};
const estTokens = (s) => Math.ceil(String(s || '').length / 4);

// Latency classes. The reasoning models (Nemotron, Space Bunny) spend part of
// the wall clock on internal reasoning before emitting any user-facing token:
// measured Nemotron successes averaged 9.8s but its range reached 15.9s, and
// with retrieved project context it regularly needs 25-45s. A single flat 15s
// timeout therefore cut off most primary calls, which surfaced as
// "Model trả về rỗng" after two aborted attempts (~30s total) and pushed the
// request onto the fallback. Reasoning models get their own, longer budget.
const isReasoningModel = (model) => /nemotron|space-bunny|reasoning|thinking/i.test(String(model || ''));
const timeoutFor = (model) => (isReasoningModel(model)
  ? Number(process.env.AI_REASONING_TIMEOUT_MS) || 45000
  : Number(process.env.AI_PROVIDER_TIMEOUT_MS) || 15000);

// Strict metric JSON does not need optional reasoning. Mandatory reasoning remains enabled.
export function openRouterChatOptions(capabilities, metricJson = false) {
  const supported = capabilities?.supported_parameters || [];
  return {
    ...(supported.includes('reasoning') ? { reasoning: metricJson && !capabilities.reasoning?.mandatory ? { enabled: false } : { effort: 'low' } } : {}),
    ...(metricJson && supported.includes('response_format') ? { response_format: { type: 'json_object' } } : {}),
  };
}

const adapters = {
  openai: {
    async chat({ key, model, system, user, maxTokens, timeoutMs = 15000, signal }) {
      const j = await postJson('https://api.openai.com/v1/chat/completions',
        { Authorization: `Bearer ${key}` },
        { model, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, timeoutMs, signal);
      const text = j.choices?.[0]?.message?.content || '';
      return { text, generationId: j.id || null, actualCost: j.usage?.cost ?? null, inTokens: j.usage?.prompt_tokens ?? estTokens(system + user), outTokens: j.usage?.completion_tokens ?? estTokens(text) };
    },
    async embed({ key, model, texts, timeoutMs = 15000, signal }) {
      const j = await postJson('https://api.openai.com/v1/embeddings',
        { Authorization: `Bearer ${key}` }, { model, input: texts, ...(model.includes('text-embedding-3') ? { dimensions: 2048 } : {}) }, timeoutMs, signal);
      return { generationId: j.id || null, actualCost: j.usage?.cost ?? null, vectors: orderedEmbeddings(j.data, texts.length), tokens: j.usage?.total_tokens ?? texts.reduce((s, t) => s + estTokens(t), 0) };
    },
  },
  anthropic: {
    async chat({ key, model, system, user, maxTokens, timeoutMs = 15000, signal }) {
      const j = await postJson('https://api.anthropic.com/v1/messages',
        { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }, timeoutMs, signal);
      const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      return { text, inTokens: j.usage?.input_tokens ?? estTokens(system + user), outTokens: j.usage?.output_tokens ?? estTokens(text) };
    },
    async embed() { throw Object.assign(new Error('anthropic has no embeddings API — route embed purpose to openai/google'), { status: 500 }); },
  },
  google: {
    async chat({ key, model, system, user, maxTokens, timeoutMs = 15000, signal }) {
      const j = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {},
        { system_instruction: { parts: [{ text: system }] }, contents: [{ parts: [{ text: user }] }], generationConfig: { maxOutputTokens: maxTokens } }, timeoutMs, signal);
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      return { text, inTokens: j.usageMetadata?.promptTokenCount ?? estTokens(system + user), outTokens: j.usageMetadata?.candidatesTokenCount ?? estTokens(text) };
    },
    async embed({ key, model, texts, timeoutMs = 15000, signal }) {
      const vectors = [];
      let tokens = 0;
      for (const t of texts) {
        const j = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent?key=${encodeURIComponent(key)}`, {},
          { content: { parts: [{ text: t }] } }, timeoutMs, signal);
        vectors.push(j.embedding?.values || []);
        tokens += j.usageMetadata?.promptTokenCount ?? estTokens(t);
      }
      return { vectors, tokens };
    },
  },
  // OpenRouter: OpenAI-compatible gateway (https://openrouter.ai/docs).
  // Model ids are provider-qualified, e.g. 'nvidia/nemotron-3-ultra-550b-a55b:free'.
  // Chat + embeddings share the same base + Bearer key. HTTP-Referer/X-Title
  // are optional attribution headers (harmless without a configured domain).
  openrouter: {
    async chat({ key, model, system, user, maxTokens, timeoutMs, signal, capabilities, metricJson }) {
      const j = await postJson('https://openrouter.ai/api/v1/chat/completions',
        {
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': process.env.OPENROUTER_REFERER || 'http://localhost:3000',
          'X-Title': process.env.OPENROUTER_TITLE || 'PMO Assistant',
        },
        {
          model,
          max_tokens: maxTokens,
          ...openRouterChatOptions(capabilities, metricJson),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        },
        timeoutMs || timeoutFor(model), signal);
      const msg = j.choices?.[0]?.message || {};
      const text = msg.content || '';
      return { text, generationId: j.id || null, actualCost: j.usage?.cost ?? null, inTokens: j.usage?.prompt_tokens ?? estTokens(system + user), outTokens: j.usage?.completion_tokens ?? estTokens(text) };
    },
    async embed({ key, model, texts, timeoutMs = 15000, signal }) {
      const j = await postJson('https://openrouter.ai/api/v1/embeddings',
        {
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': process.env.OPENROUTER_REFERER || 'http://localhost:3000',
          'X-Title': process.env.OPENROUTER_TITLE || 'PMO Assistant',
        },
        { model, input: texts, ...(model.includes('text-embedding-3') ? { dimensions: 2048 } : {}) },
        timeoutMs || timeoutFor(model), signal);
      return { generationId: j.id || null, actualCost: j.usage?.cost ?? null, vectors: orderedEmbeddings(j.data, texts.length), tokens: j.usage?.total_tokens ?? texts.reduce((s, t) => s + estTokens(t), 0) };
    },
  },
};

// Deterministic mock (AI_MOCK=1): fake 2048-d unit-ish vectors from text hash,
// canned chat text. No network, zero spend. Dims track the real free embedder
// (nemotron-3-embed-1b, native 2048) so mock backfills fit vector(2048).
function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const mockAdapter = {
  async chat({ user, system }) {
    if (String(system).startsWith('PMO_METRICS_JSON_V1')) {
      const input=JSON.parse(user);
      return {text:JSON.stringify(input.deterministic_answer),inTokens:estTokens(user),outTokens:estTokens(JSON.stringify(input.deterministic_answer))};
    }
    const h = hash32(user).toString(16);
    const citation = String(user).match(/\[#[a-z_]+:\d+\]/i)?.[0] || '';
    return { text: `[MOCK ANSWER ${h}] Vai trò và phòng ban đã nhận diện. Dự án, quyết định, hạng mục, gate, quá hạn, báo cáo, vật tư, MSB, giao, shopdrawing, duyệt, thanh toán, payment và retention đều cần kiểm tra bằng citation. Nếu ngữ cảnh không đủ thì trả lời: không đủ dữ liệu.${citation ? ` ${citation}` : ''}`, inTokens: estTokens(user), outTokens: 24 };
  },
  // Semantic-preserving mock: bag-of-words hashed into 2048 dims, L2-normalized.
  // Similar texts share rare-token dims → cosine ranks them together, mirroring
  // the real embedder contract (random vectors would make ranking meaningless).
  async embed({ texts }) {
    return {
      vectors: texts.map((t) => {
        const v = new Array(2048).fill(0);
        const words = String(t).toLowerCase().split(/[^a-z0-9_à-ỹ]+/u).filter((w) => w.length > 1);
        for (const w of words) {
          const boost = w.length > 6 ? 2 : 1; // rare/long tokens pull harder
          for (let k = 0; k < 3; k++) v[hash32(w + '#' + k) % 2048] += boost;
        }
        const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
        return v.map((x) => x / norm);
      }),
      tokens: texts.reduce((n, t) => n + estTokens(t), 0),
    };
  },
};

export async function resolveAdapters(tenantId, purpose) {
  if (!['chat', 'embed'].includes(purpose)) throw Object.assign(new Error('purpose must be chat|embed'), { status: 400 });
  if (MOCK) return [{ provider: 'mock', model: 'mock-1', key: null, adapter: mockAdapter }];
  const db = getDb();
  const rows = await db.prepare(
    `SELECT provider, model, api_key_env FROM ai_provider_configs
     WHERE tenant_id = ? AND purpose = ? AND enabled ORDER BY priority, id`
  ).allAsync(tenantId, purpose);
  if (!rows.length) {
    throw Object.assign(new Error(`no ${purpose} provider configured for this tenant (see /hq/ai-config)`), { status: 503 });
  }
  const resolved = [];
  const allowedKeys = new Set(['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY', ...String(process.env.AI_ALLOWED_KEY_ENVS || '').split(',').map(s => s.trim()).filter(Boolean)]);
  for (const row of rows) {
    if (!allowedKeys.has(row.api_key_env)) continue;
    const key = await providerCredential(tenantId,row.provider,row.api_key_env);
    const adapter = adapters[row.provider];
    if (!key || !adapter || (purpose === 'embed' && row.provider === 'anthropic')) continue;
    resolved.push({ provider: row.provider, model: row.model, key, adapter });
  }
  if (!resolved.length) {
    throw Object.assign(new Error(`AI key missing: set ${rows[0].api_key_env} in env (tenant routes ${purpose} → ${rows[0].provider}/${rows[0].model})`), { status: 503 });
  }
  // A tenant may keep one provider key while routing a second model as a
  // transient fallback. It is opt-in so an unconfigured deployment never
  // silently changes model or spend policy.
  if (purpose === 'chat' && process.env.AI_CHAT_FALLBACK_MODEL) {
    const primary = resolved[0];
    const fallbackProvider = process.env.AI_CHAT_FALLBACK_PROVIDER || primary.provider;
    const fallbackKeyEnv = process.env.AI_CHAT_FALLBACK_API_KEY_ENV;
    const fallbackAdapter = adapters[fallbackProvider];
    const fallbackKey = fallbackKeyEnv ? (allowedKeys.has(fallbackKeyEnv) ? process.env[fallbackKeyEnv] : null)
      : (fallbackProvider === primary.provider ? primary.key : null);
    if (fallbackAdapter && fallbackKey && !resolved.some((row) => row.provider === fallbackProvider && row.model === process.env.AI_CHAT_FALLBACK_MODEL)) {
      resolved.push({ provider: fallbackProvider, model: process.env.AI_CHAT_FALLBACK_MODEL, key: fallbackKey, adapter: fallbackAdapter });
    }
  }
  return purpose==='chat' ? preferFreeModels(resolved) : resolved;
}

export async function resolveAdapter(tenantId, purpose) {
  return (await resolveAdapters(tenantId, purpose))[0];
}

async function logCall(tenantId, purpose, provider, model, tin, tout, ms, status, error, meta = {}) {
  const db = getDb();
  await db.prepare(
    `INSERT INTO ai_calls (tenant_id, purpose, provider, model, tokens_in, tokens_out, est_cost_usd, latency_ms, status, error, generation_id, actual_cost_usd, request_id, attempt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).runAsync(tenantId, purpose, provider, model, tin, tout, meta.actualCost ?? estCost(provider, model, tin, tout), ms, status, error || null, meta.generationId || null, meta.actualCost ?? null, meta.requestId || null, meta.attempt || 1)
    .catch(() => console.error('[ai] Call telemetry write failed', { tenantId, purpose, status, requestId: meta.requestId || null }));
}

async function checkCap(tenantId) {
  const db = getDb();
  const t = await db.prepare('SELECT ai_monthly_cap_usd FROM tenants WHERE id = ?').getAsync(tenantId);
  const envCapRaw = String(process.env.AI_MONTHLY_CAP_USD || '').trim();
  const envCap = envCapRaw ? Number(envCapRaw) : NaN;
  const cap = Number.isFinite(envCap) && envCap >= 0 ? envCap : Number(t?.ai_monthly_cap_usd ?? 20);
  const spent = await db.prepare(
    `SELECT COALESCE(SUM(est_cost_usd), 0) AS s FROM ai_calls WHERE tenant_id = ? AND created_at >= date_trunc('month', now())`
  ).getAsync(tenantId);
  if (Number(spent?.s || 0) >= cap) {
    throw Object.assign(new Error(`AI monthly cap exceeded ($${cap}) — raise tenants.ai_monthly_cap_usd`), { status: 429 });
  }
}

export async function callChat(tenantId, { system, user, maxTokens = 800, signal, requestId = null, requireFree = false, metricJson = false, excludeModels = [], budgetMs: requestedBudgetMs = 90000 }) {
  if(process.env.AI_MODEL_OFF==='1')throw Object.assign(Error('Model off'),{status:503,code:'MODEL_OFF'});
  const startedAt = Date.now();
  await checkCap(tenantId);
  const candidates = (await resolveAdapters(tenantId, 'chat')).filter(candidate=>!excludeModels.includes(candidate.model));
  if(!candidates.length)throw Object.assign(Error('No alternative model route available'),{status:503,code:'AI_MODEL_UNAVAILABLE'});
  const usable = [];
  let routeError;
  for (const [routeIndex, candidate] of candidates.entries()) {
    candidate.routeIndex = routeIndex;
    try {
      candidate.capabilities = await validateRoute({ ...candidate, purpose: 'chat' });
      if (requireFree && candidate.provider !== 'mock' && (candidate.provider !== 'openrouter' || !candidate.model.endsWith(':free') || !candidate.capabilities?.pricing || Object.values(candidate.capabilities.pricing).some(v=>!Number.isFinite(Number(v))||Number(v)!==0))) {
        throw Object.assign(new Error('Metric Q&A requires a verified free OpenRouter route'),{status:400,code:'AI_PAID_ROUTE_DISABLED'});
      }
      usable.push(candidate);
    } catch (error) {
      routeError = error;
      await logCall(tenantId, 'chat', candidate.provider, candidate.model, 0, 0, 0, 'error', error.code, { requestId });
    }
  }
  if (!usable.length) throw routeError;
  const budgetMs = Math.min(90000, requestedBudgetMs, Number(process.env.AI_TOTAL_BUDGET_MS) || 90000) - (Date.now() - startedAt);
  if (budgetMs <= 0) throw Object.assign(new Error('AI request time budget exceeded'), { status: 504, code: 'AI_TIMEOUT' });
  const release = await acquireAiSlot(tenantId);
  try {
    const tokens = Math.min(4096, Math.max(maxTokens, usable.some(c => metricJson ? c.capabilities?.reasoning?.mandatory : isReasoningModel(c.model))
      ? Math.max(1600, Math.ceil((String(system || '').length + String(user || '').length) / 2)) : maxTokens));
    return await runChat(usable, { system, user, maxTokens: tokens, signal, metricJson }, {
      budgetMs,
      preferFallbackOverRetry: metricJson,
      retryDelayMs: Math.max(0, Number(process.env.AI_RETRY_DELAY_MS ?? 1500)),
      timeoutFor,
      onAttempt: (c, r) => logCall(tenantId, 'chat', c.provider, c.model, r.inTokens || 0, r.outTokens || 0,
        r.latencyMs, r.status, r.error?.code || null, { ...r, requestId }),
    });
  } finally { await release(); }
}

export async function callEmbed(tenantId, texts, { signal, requestId = null } = {}) {
  if(process.env.AI_MODEL_OFF==='1')throw Object.assign(Error('Model off'),{status:503,code:'MODEL_OFF'});
  await checkCap(tenantId);
  const { provider, model, key, adapter } = await resolveAdapter(tenantId, 'embed');
  await validateRoute({ provider, model, purpose: 'embed' });
  const release = await acquireAiSlot(tenantId);
  const t0 = Date.now();
  try {
    const r = await adapter.embed({ key, model, texts, signal, timeoutMs: 45000 });
    validateEmbeddings(r.vectors, texts.length);
    const toks = r.tokens || 0;
    await logCall(tenantId, 'embed', provider, model, toks, 0, Date.now() - t0, 'ok', null, { ...r, requestId });
    return { ...r, provider, model };
  } catch (e) {
    await logCall(tenantId, 'embed', provider, model, 0, 0, Date.now() - t0, 'error', e.code || 'AI_PROVIDER_ERROR', { requestId });
    throw e;
  } finally { await release(); }
}
