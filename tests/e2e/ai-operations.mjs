// Direct integration tests for atomic tenant admission and persisted backfill leases.
import assert from 'node:assert/strict';
import { getDb, getOwnerDb, closeDb, withClientTx } from '../../backend/src/db/index.js';
import { runWithTenant } from '../../backend/src/lib/tenant.js';
import { acquireAiSlot } from '../../backend/src/lib/ai/limits.js';
import { backfillTenant } from '../../backend/src/lib/ai/retrieval.js';
const db = getDb(); const owner = getOwnerDb();
const ids = [];
process.env.AI_MOCK = '0';
process.env.AI_TENANT_CONCURRENCY = '1'; process.env.AI_TENANT_REQUESTS_PER_MINUTE = '2';
try {
  for (let i = 0; i < 2; i++) {
    const tenant = await owner.prepare('INSERT INTO tenants (code, name) VALUES (?, ?) RETURNING id')
      .getAsync(`AI-OPS-${Date.now()}-${i}`, 'AI operations acceptance fixture');
    ids.push(tenant.id);
  }
  const results = await Promise.allSettled([0, 1].map(() => runWithTenant(ids[0], () => acquireAiSlot(ids[0]))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, 'exactly one admission wins concurrency race');
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'AI_TENANT_LIMIT');
  const other = await runWithTenant(ids[1], () => acquireAiSlot(ids[1]));
  await other(); await results.find(r => r.status === 'fulfilled').value();
  const second = await runWithTenant(ids[0], () => acquireAiSlot(ids[0])); await second();
  await assert.rejects(runWithTenant(ids[0], () => acquireAiSlot(ids[0])), e => e.status === 429 && e.code === 'AI_TENANT_LIMIT');
  const hidden = await runWithTenant(ids[0], () => db.prepare('SELECT id FROM ai_request_slots WHERE tenant_id = ?').allAsync(ids[1]));
  assert.equal(hidden.length, 0, 'RLS isolates slots');
  const privileges = await owner.prepare("SELECT has_table_privilege('pmo_backup', 'ai_request_slots', 'SELECT') AS allowed").getAsync();
  assert.equal(privileges.allowed, true, 'backup role can read the new table');
  process.env.AI_MOCK = '1';
  const model = 'nvidia/nemotron-3.5-embed-1b:free';
  await owner.prepare(`INSERT INTO ai_provider_configs (tenant_id, purpose, provider, model, api_key_env)
    VALUES (?, 'embed', 'openrouter', ?, 'OPENROUTER_API_KEY')`).runAsync(ids[0], model);
  await owner.prepare(`INSERT INTO ai_index_state (tenant_id, embed_model, stale, backfill_owner, backfill_expires_at)
    VALUES (?, ?, true, 'held-fixture', now() + interval '1 minute')`).runAsync(ids[0], model);
  await assert.rejects(backfillTenant(ids[0]), e => e.status === 409);
  await owner.prepare('UPDATE ai_index_state SET backfill_expires_at = now() - interval \'1 minute\' WHERE tenant_id = ?').runAsync(ids[0]);
  const filled = await backfillTenant(ids[0]); assert.equal(filled.embedded, 0);
  const state = await owner.prepare('SELECT stale, backfill_owner FROM ai_index_state WHERE tenant_id = ?').getAsync(ids[0]);
  assert.equal(state.stale, false); assert.equal(state.backfill_owner, null, 'ready backfill releases lease');
  let pending;
  await withClientTx(async tx => {
    await tx.prepare('SELECT pg_advisory_xact_lock(70102, ?)').getAsync(ids[0]);
    pending = backfillTenant(ids[0]);
    const deadline = Date.now() + 5000;
    while (!(await db.prepare(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
      AND classid = 70102 AND objid = ? AND NOT granted`).getAsync(ids[0]))) {
      assert.ok(Date.now() < deadline, 'backfill must reach readiness lock');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await tx.prepare("UPDATE ai_provider_configs SET model = 'changed-route:free' WHERE tenant_id = ? AND purpose = 'embed'")
      .runAsync(ids[0]);
  });
  await assert.rejects(pending, e => e.status === 409 && /route changed/.test(e.message));
  const changed = await owner.prepare('SELECT stale, backfill_owner FROM ai_index_state WHERE tenant_id = ?').getAsync(ids[0]);
  assert.equal(changed.stale, true); assert.equal(changed.backfill_owner, null);
  console.log('PASS — concurrent tenant admission, request limits, RLS, backup grants, backfill conflict expired-lease recovery and route-change race');
} finally {
  for (const id of ids) await owner.prepare('DELETE FROM tenants WHERE id = ?').runAsync(id);
  assert.equal((await owner.prepare("SELECT COUNT(*)::int AS n FROM tenants WHERE code LIKE 'AI-OPS-%'").getAsync()).n, 0);
  await closeDb();
}
