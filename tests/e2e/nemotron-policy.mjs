import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { scratch } from './support/scratch.mjs';
import { CHAT_MODEL, EMBED_MODEL, PREFERRED_FREE_MODELS, preferFreeModels, isAllowedRoute } from '../../backend/src/lib/ai/model-preference.js';

// Hợp nhất từ phase6-model-preference.mjs: danh sách ưu tiên cố định, không
// tự sinh route từ key, và provider mock vẫn đi qua nguyên vẹn.
assert.deepEqual(PREFERRED_FREE_MODELS, [CHAT_MODEL]);
assert.deepEqual(preferFreeModels([{ provider: 'openrouter', model: 'foreign:free' }]), [], 'chỉ có key thì không được tự sinh route');
assert.equal(preferFreeModels([{ provider: 'mock', model: 'mock' }])[0].model, 'mock');

assert.deepEqual(preferFreeModels([
  { provider: 'openrouter', model: 'dots-studio/dots-3-note-preview:free' },
  { provider: 'openrouter', model: CHAT_MODEL },
  { provider: 'openai', model: 'foreign' },
]).map(r => r.model), [CHAT_MODEL]);
assert.equal(isAllowedRoute({ purpose: 'chat', provider: 'openrouter', model: CHAT_MODEL }), true);
assert.equal(isAllowedRoute({ purpose: 'embed', provider: 'openrouter', model: CHAT_MODEL }), false);
assert.equal(isAllowedRoute({ purpose: 'embed', provider: 'openrouter', model: EMBED_MODEL }), true);
const s = await scratch({ port: 3691, prefix: 'nemotron_policy' });
try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const login = await (await fetch(`${s.base}/api/auth/login`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) })).json();
  assert.ok(login.token);
  const initial = await (await fetch(`${s.base}/api/ai/config`, { headers: { Authorization: `Bearer ${login.token}` } })).json();
  assert.deepEqual(initial.effective_order, [], 'Fresh setup never invents an enabled model route');
  const tenant = (await s.db.query('SELECT code FROM tenants WHERE id=$1', [login.user.tenant_id])).rows[0].code;
  await s.db.query(`INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env)
    VALUES($1,'chat','openrouter','dots-studio/dots-3-note-preview:free','OPENROUTER_API_KEY')`, [login.user.tenant_id]);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, ['scripts/configure-nemotron.mjs', `--tenant=${tenant}`, ...args], { env: s.env, encoding: 'utf8' }));
  assert.equal(run().tenants[0].applied, false);
  assert.equal(run('--write').tenants[0].applied, true);
  assert.equal(run('--write').tenants[0].changed, false);
  const rows = (await s.db.query('SELECT purpose,model FROM ai_provider_configs WHERE tenant_id=$1 AND enabled ORDER BY purpose', [login.user.tenant_id])).rows;
  assert.deepEqual(rows, [{ purpose: 'chat', model: CHAT_MODEL }, { purpose: 'embed', model: EMBED_MODEL }]);
  const count = (await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE resource_type='ai_config' AND note='User-requested Nemotron-only configuration'")).rows[0].n;
  assert.equal(count, 1, 'idempotent reruns do not duplicate audit events');
  const headers = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };
  const config = await (await fetch(`${s.base}/api/ai/config`, { headers })).json();
  assert.deepEqual(config.effective_order, [CHAT_MODEL]);
  assert.deepEqual(config.preferred_free_models, [CHAT_MODEL]);
  assert(config.legacy_routes.some(row => row.model.includes('dots-3')));
  const forbidden = await fetch(`${s.base}/api/ai/config`, { method: 'PUT', headers, body: JSON.stringify({ configs: [
    { purpose: 'chat', provider: 'openrouter', model: 'dots-studio/dots-3-note-preview:free' },
    { purpose: 'embed', provider: 'openrouter', model: EMBED_MODEL },
  ] }) });
  assert.equal(forbidden.status, 400);
  assert.equal((await forbidden.json()).code, 'AI_MODEL_NOT_ALLOWED');
  console.log('PASS Nemotron-only policy, legacy exclusion, explicit configuration and idempotent audit');
} finally { await s.close(); }
