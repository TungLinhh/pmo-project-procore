// Explicit operator policy. Never synthesize another model from a configured key.
export const CHAT_MODEL = 'nvidia/nemotron-3.5-lightning:free';
export const EMBED_MODEL = 'nvidia/nemotron-3.5-embed-1b:free';
export const PREFERRED_FREE_MODELS = Object.freeze([CHAT_MODEL]);
export function allowedModel(purpose) {
  return purpose === 'chat' ? CHAT_MODEL : purpose === 'embed' ? EMBED_MODEL : null;
}
export function isAllowedRoute(route) {
  return route.provider === 'openrouter' && route.model === allowedModel(route.purpose);
}
export function preferFreeModels(rows) {
  return rows.filter(row => row.provider === 'mock' || row.provider === 'openrouter' && row.model === CHAT_MODEL);
}
