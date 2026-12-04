// One network attempt. Retry ownership belongs to runChat, never the adapter.
export const aiError = (message, status, code, extra = {}) => Object.assign(new Error(message), { status, code, ...extra });

export async function postJson(url, headers, body, timeoutMs = 15000, signal) {
  try {
    const deadline = AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs)));
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body), signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    });
    let j;
    try { j = await r.json(); }
    catch (error) {
      if (deadline.aborted || signal?.aborted) throw error;
      j = null;
    }
    if (!r.ok || j?.error) {
      const error = j?.error;
      const message = typeof error === 'string' ? error : error?.message || `provider HTTP ${r.status}`;
      const raw = Number(error?.code);
      const status = !r.ok ? r.status : Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : 502;
      const daily = /free-models-per-day|daily|per.day|credits|balance|quota exhausted/i.test(message);
      const retryHeader = r.headers.get('Retry-After');
      const retryMs = retryHeader == null ? 0 : Number.isFinite(Number(retryHeader))
        ? Math.max(0, Number(retryHeader) * 1000) : Math.max(0, Date.parse(retryHeader) - Date.now()) || 0;
      throw aiError(message, status, daily ? 'AI_QUOTA_EXHAUSTED' : status === 429 ? 'AI_RATE_LIMITED' : 'AI_PROVIDER_ERROR', {
        retryable: !daily && (status === 429 || status >= 500), retryAfterMs: retryMs,
      });
    }
    if (!j || typeof j !== 'object') throw aiError('Invalid provider response', 502, 'AI_INVALID_RESPONSE', { retryable: true });
    return j;
  } catch (e) {
    if (e.status) throw e;
    if (signal?.aborted) throw signal.reason?.name === 'TimeoutError' ? aiError('AI request budget exhausted', 504, 'AI_TIMEOUT') : aiError('AI request cancelled', 499, 'AI_CANCELLED');
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw aiError('AI provider timed out', 504, 'AI_TIMEOUT', { retryable: true });
    throw aiError('AI provider connection failed', 502, 'AI_NETWORK_ERROR', { retryable: true });
  }
}

export async function runChat(candidates, { system, user, maxTokens = 800, signal, metricJson = false }, {
  budgetMs = 90000, retryDelayMs = 1500, onAttempt = async () => {}, timeoutFor = () => 45000, preferFallbackOverRetry = false,
} = {}) {
  const deadline = Date.now() + Math.min(90000, Math.max(1, budgetMs));
  let lastError;
  let attempts = 0;
  for (let index = 0; index < candidates.length && attempts < 3; index++) {
    const candidate = candidates[index];
    // Reserve an attempt for the next configured fallback.
    const allowed = preferFallbackOverRetry ? 1 : index < candidates.length - 1 ? 2 : 3 - attempts;
    for (let retry = 0; retry < allowed && attempts < 3; retry++) {
      const remaining = deadline - Date.now();
      if (signal?.aborted) throw signal.reason?.name === 'TimeoutError' ? aiError('AI request budget exhausted', 504, 'AI_TIMEOUT') : aiError('AI request cancelled', 499, 'AI_CANCELLED');
      if (remaining <= 0) throw aiError('AI request budget exhausted', 504, 'AI_TIMEOUT');
      const start = Date.now();
      attempts++;
      let result;
      try {
        result = await candidate.adapter.chat({ ...candidate, system, user, metricJson,
          maxTokens: Math.min(4096, maxTokens * (retry + 1)),
          timeoutMs: Math.min(timeoutFor(candidate.model), index < candidates.length - 1 ? Math.floor(preferFallbackOverRetry ? remaining*0.7 : remaining / (4 - attempts)) : remaining), signal,
        });
        if (['length', 'max_tokens', 'MAX_TOKENS'].includes(result.finishReason)) {
          throw aiError('Model output reached its token limit', 502, 'AI_OUTPUT_TRUNCATED');
        }
        if (typeof result.text !== 'string' || !result.text.trim()) {
          throw aiError('Model returned an empty completion', 502, 'AI_EMPTY_COMPLETION', { retryable: true });
        }
        await onAttempt(candidate, { ...result, status: 'ok', attempt: attempts, latencyMs: Date.now() - start });
        return { ...result, provider: candidate.provider, model: candidate.model,
          route_status: (candidate.routeIndex ?? index) === 0 ? 'primary' : 'fallback', fallback: (candidate.routeIndex ?? index) > 0, attempts };
      } catch (error) {
        lastError = error;
        await onAttempt(candidate, { ...result, status: 'error', error, attempt: attempts, latencyMs: Date.now() - start });
        if (error.code === 'AI_QUOTA_EXHAUSTED' || error.code === 'AI_CANCELLED') throw error;
        if (!error.retryable) break;
        if (attempts >= 3) break;
        const switching = retry + 1 >= allowed;
        if (switching && !error.retryAfterMs) break;
        const delay = Math.max(error.retryAfterMs || 0, retryDelayMs * (retry + 1));
        if (delay >= deadline - Date.now()) throw error;
        if (delay > 0) await new Promise((resolve, reject) => {
          const finish = () => { signal?.removeEventListener('abort', abort); resolve(); };
          const timer = setTimeout(finish, delay);
          const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(signal.reason?.name === 'TimeoutError' ? aiError('AI request budget exhausted', 504, 'AI_TIMEOUT') : aiError('AI request cancelled', 499, 'AI_CANCELLED')); };
          signal?.addEventListener('abort', abort, { once: true });
          if (signal?.aborted) abort();
        });
        if (switching) break;
      }
    }
  }
  throw lastError || aiError('No chat provider completed the request', 503, 'AI_UNAVAILABLE');
}

export function orderedEmbeddings(data, count) {
  if (!Array.isArray(data) || data.length !== count) throw aiError('Embedding count does not match inputs', 422, 'AI_INVALID_EMBEDDING');
  const ordered = [...data].sort((a, b) => a.index - b.index);
  if (ordered.some((row, i) => row.index !== i)) throw aiError('Invalid embedding indexes', 422, 'AI_INVALID_EMBEDDING');
  return ordered.map(row => row.embedding);
}

export function validateEmbeddings(vectors, count) {
  if (!Array.isArray(vectors) || vectors.length !== count || vectors.some(v =>
    !Array.isArray(v) || v.length !== 2048 || v.some(n => typeof n !== 'number' || !Number.isFinite(n))
  )) throw aiError('Embedding inputs require one finite 2048-dimensional vector each', 422, 'AI_INVALID_EMBEDDING');
}
