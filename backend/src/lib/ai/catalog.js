import { aiError } from './transport.js';
import { isAllowedRoute } from './model-preference.js';
const cache = new Map();
export const isMock = () => process.env.AI_MOCK === '1' && process.env.NODE_ENV !== 'production';
export const freeOnly = () => process.env.AI_FREE_ONLY !== '0';

export async function modelCatalog(purpose) {
  const hit = cache.get(purpose);
  if (hit && Date.now() - hit.at < 300000) return hit.rows;
  try {
    const r = await fetch(`https://openrouter.ai/api/v1/${purpose === 'embed' ? 'embeddings/models' : 'models'}`, { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    if (!r.ok || !Array.isArray(j.data)) throw new Error('invalid catalog');
    cache.set(purpose, { at: Date.now(), rows: j.data });
    return j.data;
  } catch {
    throw aiError('OpenRouter model catalog unavailable; route cannot be verified', 503, 'AI_CATALOG_UNAVAILABLE');
  }
}

export async function validateRoute(route) {
  if (isMock() && route.provider === 'mock') return null;
  if (!isAllowedRoute(route)) throw aiError('Only the configured Nemotron chat and embedding models are allowed', 400, 'AI_MODEL_NOT_ALLOWED');
  if (isMock()) return null;
  if (freeOnly() && (route.provider !== 'openrouter' || !route.model.endsWith(':free'))) {
    throw aiError('This deployment only allows free OpenRouter models', 400, 'AI_PAID_ROUTE_DISABLED');
  }
  if (route.provider !== 'openrouter') return null;
  const model = (await modelCatalog(route.purpose)).find(m => m.id === route.model);
  if (!model) throw aiError('Configured OpenRouter model is unavailable', 422, 'AI_MODEL_UNAVAILABLE');
  if (!model.pricing || !Object.hasOwn(model.pricing, 'prompt') ||
    Object.values(model.pricing).some(value => !Number.isFinite(Number(value)) || Number(value) !== 0)) {
    throw aiError('OpenRouter model has unverified or nonzero pricing', 400, 'AI_PAID_ROUTE_DISABLED');
  }
  return model;
}
