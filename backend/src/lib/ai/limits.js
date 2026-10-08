// Admission is atomic across instances; no database connection is held during inference.
import { randomUUID } from 'node:crypto';
import { getDb, withClientTx } from '../../db/index.js';
import { aiError } from './transport.js';
import { isMock } from './catalog.js';
export async function acquireAiSlot(tenantId) {
  if (isMock()) return async () => {};
  const id = randomUUID();
  const limit = Math.max(1, Math.floor(Number(process.env.AI_TENANT_REQUESTS_PER_MINUTE) || 12));
  const concurrent = Math.max(1, Math.floor(Number(process.env.AI_TENANT_CONCURRENCY) || 2));
  await withClientTx(async db => {
    await db.prepare('SELECT pg_advisory_xact_lock(70101, ?)').getAsync(tenantId);
    await db.prepare("DELETE FROM ai_request_slots WHERE tenant_id = ? AND created_at < now() - interval '1 day'").runAsync(tenantId);
    const usage = await db.prepare(`SELECT COUNT(*) FILTER (WHERE created_at > now() - interval '1 minute') AS recent,
      COUNT(*) FILTER (WHERE released_at IS NULL AND expires_at > now()) AS active
      FROM ai_request_slots WHERE tenant_id = ?`).getAsync(tenantId);
    if (Number(usage.recent) >= limit || Number(usage.active) >= concurrent) {
      throw aiError('AI request limit reached; retry later', 429, 'AI_TENANT_LIMIT', { retryAfterMs: 60000 });
    }
    await db.prepare(`INSERT INTO ai_request_slots (id, tenant_id, expires_at)
      VALUES (?, ?, now() + interval '100 seconds')`).runAsync(id, tenantId);
  });
  return async () => {
    await getDb().prepare('UPDATE ai_request_slots SET released_at = now() WHERE id = ? AND tenant_id = ?')
      .runAsync(id, tenantId).catch(() => console.error('[ai] Slot release failed', { tenantId, id }));
  };
}
