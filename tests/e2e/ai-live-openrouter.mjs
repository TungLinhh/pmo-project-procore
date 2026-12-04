// Opt-in real provider acceptance. Business data is a synthetic, self-cleaning fixture.
// Run only on a scratch database with AI_MOCK=0 and a matching live BASE_URL.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolveTestTarget } from '../tools/test-target.mjs';
import { getDb, closeDb } from '../../backend/src/db/index.js';
import { callEmbed, callChat } from '../../backend/src/lib/ai/providers.js';
assert.notEqual(process.env.AI_MOCK, '1');
assert.ok(process.env.OPENROUTER_API_KEY, 'backend key must be configured');
resolveTestTarget(process.env);
const base = process.env.BASE_URL || 'http://127.0.0.1:3302';
const db = getDb(); let issueId; let tenantId; let fallbackTenant;
const tag = `AI-LIVE-${Date.now()}`;
try {
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) }).then(r => r.json());
  assert.ok(login.token);
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}` };
  const config = await fetch(base + '/api/ai/config', { headers }).then(r => r.json());
  assert.equal(config.mock, false); assert.equal(config.free_only, true);
  const project = process.env.AI_LIVE_PROJECT_ID ? await db.prepare('SELECT id,tenant_id FROM projects WHERE id=?').getAsync(Number(process.env.AI_LIVE_PROJECT_ID)) : await db.prepare("SELECT id, tenant_id FROM projects WHERE code = 'TEST-PROJECT'").getAsync();
  tenantId = project.tenant_id;
  const title = `${tag} van xả tầng 5 rò rỉ`;
  const body = `${tag}: van xả tầng 5 rò rỉ. Cần TVGS kiểm tra trước khi đổ bê tông. Đây là dữ liệu thử tổng hợp.`;
  const row = await db.prepare("INSERT INTO issues (tenant_id, project_id, title, body, severity, status) VALUES (?, ?, ?, ?, 'HIGH', 'OPEN') RETURNING id")
    .getAsync(tenantId, project.id, title, body);
  issueId = row.id;
  const text = `[HIGH] ${title}: ${body}`;
  const embed = await callEmbed(tenantId, [text], { requestId: tag });
  assert.equal(embed.provider, 'openrouter'); assert.match(embed.model, /:free$/); assert.equal(embed.vectors[0].length, 2048);
  await db.prepare(`INSERT INTO ai_embeddings (tenant_id, project_id, resource_type, resource_id, chunk_text, embedding, embed_model)
    VALUES (?, ?, 'issue', ?, ?, ?::vector, ?)`).runAsync(tenantId, project.id, issueId, text, `[${embed.vectors[0].join(',')}]`, embed.model);
  const response = await fetch(base + '/api/ai/ask', { method: 'POST', headers,
    body: JSON.stringify({ question: `${tag}: van xả tầng 5 bị gì và cần ai kiểm tra? Trích dẫn nguồn.`, project_id: project.id, k: 4 }) });
  const answer = await response.json();
  if (process.env.AI_LIVE_OUTPUT) writeFileSync(process.env.AI_LIVE_OUTPUT, JSON.stringify(answer, null, 2));
  assert.equal(response.status, 200, JSON.stringify(answer));
  assert.equal(answer.provider, 'openrouter'); assert.match(answer.model, /:free$/);
  assert.equal(answer.answer_source, 'model', 'must be a real model-cited answer; deterministic fallback is not acceptance');
  const modeledSources = new Set([...(answer.structured_answer?.claims || []).flatMap(claim => claim.source_ids || []), ...(answer.structured_answer?.narratives || []).map(record => record.source_id)]);
  assert.ok(modeledSources.has(`issue:${issueId}`), 'validated model output must cite the typed synthetic issue source');
  assert.ok(answer.citations.some(c => c.resource_type === 'issue' && c.resource_id === issueId));
  const calls = await db.prepare('SELECT model, purpose, generation_id, actual_cost_usd, request_id FROM ai_calls WHERE tenant_id = ? AND request_id IN (?, ?) ORDER BY id')
    .allAsync(tenantId, tag, response.headers.get('X-Request-ID'));
  assert.ok(calls.some(c => c.purpose === 'chat' && c.generation_id && c.request_id));
  assert.ok(calls.every(c => c.actual_cost_usd === null || Number(c.actual_cost_usd) === 0));
  fallbackTenant = (await db.prepare('INSERT INTO tenants (code, name) VALUES (?, ?) RETURNING id')
    .getAsync(`${tag}-FALLBACK`, 'Synthetic provider fallback fixture')).id;
  for (const [priority, model] of [[0, 'unavailable-fixture:free'], [1, 'nvidia/nemotron-3.5-lightning:free']]) {
    await db.prepare(`INSERT INTO ai_provider_configs (tenant_id, purpose, provider, model, api_key_env, priority)
      VALUES (?, 'chat', 'openrouter', ?, 'OPENROUTER_API_KEY', ?)`).runAsync(fallbackTenant, model, priority);
  }
  const fallback = await callChat(fallbackTenant, { system: 'Reply with exactly OK.', user: 'ping', requestId: tag });
  assert.equal(fallback.provider, 'openrouter'); assert.match(fallback.model, /:free$/);
  assert.equal(fallback.route_status, 'fallback'); assert.equal(fallback.fallback, true);
  console.log(JSON.stringify({ status: 'PASS', inference: 'real OpenRouter', business_data: 'synthetic fixture',
    chat_model: answer.model, live_fallback_model: fallback.model, embed_model: embed.model, dimensions: 2048, cited_source_count: modeledSources.size,
    attempts: calls.length, zero_cost: true, request_id: response.headers.get('X-Request-ID') }));
} finally {
  if (fallbackTenant) await db.prepare('DELETE FROM tenants WHERE id = ?').runAsync(fallbackTenant);
  if (issueId) {
    await db.prepare("DELETE FROM ai_embeddings WHERE tenant_id = ? AND resource_type = 'issue' AND resource_id = ?").runAsync(tenantId, issueId);
    await db.prepare('DELETE FROM issues WHERE tenant_id = ? AND id = ?').runAsync(tenantId, issueId);
  }
  assert.equal((await db.prepare('SELECT COUNT(*)::int AS n FROM issues WHERE title LIKE ?').getAsync(`${tag}%`)).n, 0);
  await closeDb();
}
