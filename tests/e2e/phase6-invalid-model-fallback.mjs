import assert from 'node:assert/strict';
import { composeMetricAnswer } from '../../backend/src/lib/ai/metric-qa.js';
import { CHAT_MODEL } from '../../backend/src/lib/ai/model-preference.js';
const bundle = { project: { scope: { project_id: 1 }, metrics: [] }, fingerprint: 'SYNTHETIC', narrative_records: [] };
let calls = 0;
const answer = await composeMetricAnswer({ bundle, intent: 'pillar_status', question: 'Status', locale: 'en', generate: async args => {
  calls++;
  assert(!args.excludeModels?.includes(CHAT_MODEL), 'The sole approved model remains available for repair');
  if (calls === 1) return { text: 'INVALID JSON', provider: 'openrouter', model: CHAT_MODEL };
  assert(JSON.parse(args.user).repair, 'The second attempt explains the validation failure');
  return { text: JSON.stringify(JSON.parse(args.user).deterministic_answer), provider: 'openrouter', model: CHAT_MODEL };
} });
assert.equal(calls, 2);
assert.equal(answer.answer_source, 'model');
assert.equal(answer.model, CHAT_MODEL);
assert.equal(answer.fallback, false);
calls = 0;
const invalid = await composeMetricAnswer({ bundle, intent: 'pillar_status', question: 'Status', generate: async () => {
  calls++;
  return { text: 'INVALID JSON', provider: 'openrouter', model: CHAT_MODEL };
} });
assert.equal(calls, 2, 'Repair is bounded to one attempt');
assert.equal(invalid.answer_source, 'deterministic');
assert.equal(invalid.fallback, true, 'Repeated invalid output is never accepted as model output');
console.log('PASS: same-model repair, validation and bounded deterministic fallback');
