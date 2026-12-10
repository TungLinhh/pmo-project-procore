// Sync routes — offline queue resolve (last-write-wins + CLIENT apply).
// Resolve is ownership-checked: own queue items, or admin/CEO.
//   winner=SERVER → keep server record, mark RESOLVED (unchanged behavior).
//   winner=CLIENT → apply resource_json onto server_record_id (allowlisted
//     types/fields only, lib/sync-apply.js) + audit SYNC_APPLY, same tx.

import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { resolveConflict } from '../lib/validation.js';
import { checkTransition } from '../lib/transitions.js';
import { applyClientPayload, validateSyncPayload } from '../lib/sync-apply.js';
import { errorBody } from '../lib/error-body.js';
import { intParam } from '../lib/params.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

function canResolve(req, item) {
  if (item.user_id === req.user.id) return true;
  return req.user.role === 'admin' || !!req.user.is_ceo;
}

router.get('/queue', async (req, res) => {
  const db = getDb();
  const rows = await db.prepare(`
    SELECT * FROM offline_sync_queue
    WHERE user_id = ? AND status = 'PENDING'
    ORDER BY created_at ASC LIMIT 100
  `).allAsync(req.user.id);
  res.json(rows);
});

// POST /api/sync/enqueue — field outbox intake (Wave 2 B1). Shape-validated
// against the SAME allowlist the apply path enforces (never widens it).
// Idempotent: replayed client_id returns the existing PENDING row (deduped).
// Existence/project checks are DEFERRED to flush time (offline clients submit
// against possibly-stale local state — apply fails closed with 404/422 then).
router.post('/enqueue', async (req, res) => {
  const db = getDb();
  const { client_id, resource_type, server_record_id = null, resource_json, client_timestamp = null, device_id = null } = req.body || {};
  if (!client_id || typeof client_id !== 'string' || client_id.length > 100) {
    return res.status(400).json({ error: 'client_id (uuid string ≤100) required — retries reuse it' });
  }
  // Id lồng trong body: cùng luật với path id. `Number.isInteger` một mình
  // nhận cả 0 và số âm, rồi chúng đi vào cột id / audit resource_id.
  if (server_record_id !== null) {
    try {
      intParam(server_record_id, { name: 'server_record_id' });
    } catch (e) {
      return res.status(e.status || 400).json(errorBody(e));
    }
  }
  let patch;
  try {
    ({ patch } = validateSyncPayload(resource_type, resource_json));
  } catch (e) {
    return res.status(e.status || 400).json({ error: e.message });
  }
  try {
    const dupe = await db.prepare(
      `SELECT * FROM offline_sync_queue WHERE user_id = ? AND client_id = ? AND status = 'PENDING'`
    ).getAsync(req.user.id, client_id);
    if (dupe) return res.json({ ...dupe, deduped: true });
    const info = await withAudit(req, {
      action: 'ENQUEUE', resourceType: resource_type, resourceId: server_record_id,
      context: { client_id },
      after: { client_id, resource_type, server_record_id, patch },
      note: `Offline enqueue ${resource_type}#${server_record_id ?? 'new'}`,
    }, async (client) => {
      const r = await client.query(
        `INSERT INTO offline_sync_queue (user_id, device_id, client_id, resource_type, resource_json, client_timestamp, server_record_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING') RETURNING *`,
        [req.user.id, device_id, client_id, resource_type, JSON.stringify({ ...resource_json, ...patch }),
         client_timestamp || new Date().toISOString(), server_record_id]
      );
      return r.rows[0];
    });
    res.status(201).json(info);
  } catch (e) {
    // Concurrent double-enqueue: unique index wins, return the surviving row.
    if (e && (e.code === '23505' || String(e.message).includes('offline_sync_queue_user_client_uq'))) {
      const dupe = await db.prepare(
        `SELECT * FROM offline_sync_queue WHERE user_id = ? AND client_id = ? AND status = 'PENDING'`
      ).getAsync(req.user.id, client_id).catch(() => null);
      if (dupe) return res.json({ ...dupe, deduped: true });
    }
    if (e && typeof e.status === 'number') return res.status(e.status).json({ error: e.message });
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.post('/resolve', async (req, res) => {
  const db = getDb();
  const { queue_id, winner } = req.body || {};
  if (!['SERVER', 'CLIENT'].includes(winner)) {
    return res.status(400).json({ error: 'queue_id and winner=SERVER|CLIENT required' });
  }
  let queueId;
  try {
    queueId = intParam(queue_id, { name: 'queue_id' });
  } catch (e) {
    return res.status(e.status || 400).json(errorBody(e));
  }
  const item = await db.prepare('SELECT * FROM offline_sync_queue WHERE id = ?').getAsync(queueId);
  if (!item) return res.status(404).json({ error: 'Not found' });
  if (!canResolve(req, item)) return res.status(403).json({ error: 'Only the queue owner (or admin/CEO) can resolve' });
  const t = checkTransition('sync_item', item.status, 'RESOLVED');
  if (!t.ok) return res.status(422).json({ error: t.error });
  // Last-write-wins advisory: client_timestamp vs server receipt (synced_at || created_at).
  // Explicit `winner` decides and is recorded; timestamp comparison is returned for transparency.
  const comparison = resolveConflict(item.client_timestamp, item.synced_at || item.created_at);
  const conflictResolution = winner === 'CLIENT' ? 'CLIENT_NEWER' : 'SERVER_NEWER';
  try {
    if (winner === 'CLIENT') {
      const { note } = validateSyncPayload(item.resource_type, item.resource_json);
      const applied = await withAudit(req, {
        action: 'SYNC_APPLY', resourceType: item.resource_type, resourceId: item.server_record_id,
        context: { queue_id, winner, comparison: comparison.winner },
        defer: true, // before/after come from the apply result, same tx
        note: note || `Apply offline client payload (queue #${queue_id})`,
      }, async (client) => {
        const claim = (await client.query(
          `UPDATE offline_sync_queue
           SET status = 'RESOLVED', conflict_resolution = $1, superseded_at = now()
           WHERE id = $2 AND status = 'PENDING' RETURNING *`,
          [conflictResolution, queue_id],
        )).rows[0];
        if (!claim) throw { status: 409, message: 'Sync item already resolved by another request' };
        const { before, after } = await applyClientPayload(client, async (record) => {
          // Queue rows carry no project — resolve it from the server record.
          // Fail closed: a record without a project_id would otherwise skip the
          // only project gate this path has and still be applied.
          const projectId = record.project_id ?? null;
          // PHẢI truyền `client`: nếu không, hàm lấy connection thứ hai từ pool trong
      // lúc transaction đang giữ một → đủ 10 request song song là chết pool
      // (PG_POOL_MAX=10, timeout 10s). Xem `lib/project-access.js`.
      if (!projectId || !(await checkProjectAccess(req.user, projectId, client))) {
            throw { status: 404, message: 'Not found' };
          }
        }, claim);
        return { value: after, before, after };
      });
      return res.json({ ok: true, winner, comparison, conflict_resolution: conflictResolution, applied });
    }
    if (winner === 'SERVER' && item.server_record_id) {
      await withAudit(req, {
        action: 'SYNC_RESOLVE', resourceType: item.resource_type, resourceId: item.server_record_id,
        context: { queue_id, winner, comparison: comparison.winner },
        before: item.resource_json,
        after: item.resource_json,
        note: `Resolve sync conflict (winner=SERVER) for queue #${queue_id}`,
      }, async (client) => {
        const claimed = await client.query(
          `UPDATE offline_sync_queue
           SET status = 'RESOLVED', conflict_resolution = $1, superseded_at = now()
           WHERE id = $2 AND status = 'PENDING' RETURNING id`,
          [conflictResolution, queue_id],
        );
        if (!claimed.rows[0]) throw { status: 409, message: 'Sync item already resolved by another request' };
        return { ok: true };
      });
    } else {
      // Same transaction + audit as the CLIENT branch. This used to claim the
      // queue row on a bare pooled connection, so a resolution could commit with
      // no audit row at all.
      await withAudit(req, {
        action: 'SYNC_RESOLVE', resourceType: item.resource_type, resourceId: item.server_record_id || null,
        context: { queue_id, winner, comparison: comparison.winner },
        before: { status: 'PENDING' },
        after: { status: 'RESOLVED', conflict_resolution: conflictResolution },
        note: `Resolve sync conflict (winner=${winner}) for queue #${queue_id}`,
      }, async (client) => {
        const claimed = await client.query(
          `UPDATE offline_sync_queue
           SET status = 'RESOLVED', conflict_resolution = $1, superseded_at = now()
           WHERE id = $2 AND status = 'PENDING' RETURNING id`,
          [conflictResolution, queue_id],
        );
        if (!claimed.rows[0]) throw { status: 409, message: 'Sync item already resolved by another request' };
        return { value: { ok: true } };
      });
    }
    res.json({ ok: true, winner, comparison, conflict_resolution: conflictResolution });
  } catch (e) {
    if (e && typeof e.status === 'number') return res.status(e.status).json({ error: e.message });
    res.status(e.status || 500).json(errorBody(e));
  }
});

export default router;
