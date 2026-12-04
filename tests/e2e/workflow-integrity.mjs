import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

// Regressions for cross-project links, invalid API input and concurrent writes.
// Own the database/server so an invalid request cannot affect other suites.
const s = await scratch({ prefix: 'workflow-integrity', port: 3597 });
const failures = [];
let token;
async function api(path, body, method = 'POST', as = token) {
  const response = await fetch(`${s.base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: `Bearer ${as}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
  });
  return { status: response.status, data: await response.json() };
}
async function test(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (error) { failures.push(name); console.error(`FAIL ${name}: ${error.message}`); }
}
function status(result, expected) {
  assert.equal(result.status, expected, JSON.stringify(result));
}
async function waitForLock(table, count = 1) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await s.db.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename='pmo_app' AND wait_event_type='Lock' AND query ILIKE $1",
      [`%${table}%`],
    );
    if (result.rows[0].n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw Error(`No blocked request found for ${table}`);
}
async function changeWhileEditing(table, id, nextStatus, path, body) {
  const blocker = await s.db.connect();
  let pending;
  try {
    await blocker.query('BEGIN');
    await blocker.query(`SELECT id FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
    pending = api(path, body, 'PATCH');
    await waitForLock(table);
    await blocker.query(`UPDATE ${table} SET status=$1 WHERE id=$2`, [nextStatus, id]);
    await blocker.query('COMMIT');
    return await pending;
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    if (pending) await pending.catch(() => {});
  }
}

try {
  await seedTestAccounts(s.db);
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const login = await api('/api/auth/login', { email: 'admin@hbg.com', password: 'admin123' });
  status(login, 200);
  token = login.data.token;
  const makeProject = async (code) => {
    const result = await api('/api/projects', { code, name_vi: code });
    status(result, 201);
    return result.data.id;
  };
  const pid = await makeProject('WORKFLOW-INTEGRITY');
  const otherPid = await makeProject('WORKFLOW-INTEGRITY-OTHER');
  const otherWork = (await s.db.query(
    'INSERT INTO work_items(project_id,code,name_vi) VALUES($1,$2,$3) RETURNING id',
    [otherPid, 'OTHER', 'Other project work'],
  )).rows[0].id;
  const sub = await api(`/api/projects/${pid}/submittals`, { code: 'SUB', type: 'MATERIAL', required_levels: 2 });
  status(sub, 201);

  await test('PATCH submittal rejects another project work item', async () => {
    const result = await api(`/api/submittals/${sub.data.id}`, { work_item_id: otherWork }, 'PATCH');
    status(result, 404);
    const stored = (await s.db.query('SELECT work_item_id FROM submittals WHERE id=$1', [sub.data.id])).rows[0];
    assert.equal(stored.work_item_id, null);
  });
  await test('fractional approval level count returns 422', async () => {
    status(await api(`/api/projects/${pid}/submittals`, { code: 'FRACTION', type: 'MATERIAL', required_levels: 1.5 }), 422);
  });

  const activity = await api(`/api/projects/${pid}/construction/activities`, {
    code: 'ACT', planned_start: '2026-12-10', planned_end: '2026-12-20',
  });
  status(activity, 201);
  await test('PATCH activity rejects inverted dates with 422', async () => {
    status(await api(`/api/activities/${activity.data.id}`, { planned_end: '2026-12-01' }, 'PATCH'), 422);
  });

  const otherBoq = await api(`/api/projects/${otherPid}/construction/boq-items`, { code: 'OTHER-BOQ', contract_qty: 100, unit_rate: 1 });
  status(otherBoq, 201);
  const mr = await api(`/api/projects/${pid}/procurement/material-requests`, {
    code: 'MR', lines: [{ material_code: 'MAT', name_vi: 'Material', qty: 10 }],
  });
  status(mr, 201);
  await test('PATCH MR rejects a BOQ item from another project', async () => {
    status(await api(`/api/material-requests/${mr.data.id}`, {
      note: 'Invalid update must roll back',
      lines: [{ material_code: 'MAT', name_vi: 'Material', qty: 10, boq_item_id: otherBoq.data.id }],
    }, 'PATCH'), 404);
    const stored = await api(`/api/material-requests/${mr.data.id}`, undefined, 'GET');
    assert.equal(stored.data.note, null);
    assert.equal(stored.data.lines[0].id, mr.data.lines[0].id);
    assert.equal(stored.data.lines[0].boq_item_id, null);
  });
  await test('MR edit cannot change a concurrently submitted request', async () => {
    status(await changeWhileEditing('material_requests', mr.data.id, 'SUBMITTED', `/api/material-requests/${mr.data.id}`, { note: 'stale edit' }), 409);
    const stored = (await s.db.query('SELECT note FROM material_requests WHERE id=$1', [mr.data.id])).rows[0];
    assert.equal(stored.note, null);
  });

  const ncr = await api(`/api/projects/${pid}/quality/ncrs`, { code: 'NCR', title_vi: 'NCR test' });
  status(ncr, 201);
  await test('invalid quality transition responds once', async () => {
    status(await api(`/api/ncrs/${ncr.data.id}/transition`, { to: 'CLOSED' }), 422);
    status(await api(`/api/ncrs/${ncr.data.id}`, undefined, 'GET'), 200);
    assert.doesNotMatch(s.logs, /ERR_HTTP_HEADERS_SENT|Cannot set headers after/);
  });
  status(await api(`/api/ncrs/${ncr.data.id}`, { root_cause: 'Test cause' }, 'PATCH'), 200);
  const action = await api(`/api/ncrs/${ncr.data.id}/actions`, { action_vi: 'Fix' });
  status(action, 201);
  status(await api(`/api/ncr-actions/${action.data.id}`, { status: 'DONE' }, 'PATCH'), 200);
  status(await api(`/api/ncrs/${ncr.data.id}/transition`, { to: 'ACTION' }), 200);
  status(await api(`/api/ncrs/${ncr.data.id}/transition`, { to: 'VERIFY' }), 200);
  await test('NCR close rechecks corrective actions after acquiring its lock', async () => {
    const blocker = await s.db.connect();
    let pending;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM ncrs WHERE id=$1 FOR NO KEY UPDATE', [ncr.data.id]);
      pending = api(`/api/ncrs/${ncr.data.id}/transition`, { to: 'CLOSED' });
      await waitForLock('ncrs');
      await blocker.query("UPDATE ncr_actions SET status='OPEN' WHERE id=$1", [action.data.id]);
      await blocker.query('COMMIT');
      const result = await pending;
      status(result, 422);
      assert.equal(result.data.code, 'ACTION_REQUIRED');
      assert.equal((await api(`/api/ncrs/${ncr.data.id}`, undefined, 'GET')).data.status, 'VERIFY');
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      if (pending) await pending.catch(() => {});
    }
  });
  // Restore the editable fixture even when the pre-fix close incorrectly won.
  await s.db.query("UPDATE ncrs SET status='VERIFY' WHERE id=$1", [ncr.data.id]);
  await test('NCR action cannot reopen after the NCR closes concurrently', async () => {
    const blocker = await s.db.connect();
    let pending;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM ncrs WHERE id=$1 FOR NO KEY UPDATE', [ncr.data.id]);
      await blocker.query('SELECT id FROM ncr_actions WHERE id=$1 FOR UPDATE', [action.data.id]);
      pending = api(`/api/ncr-actions/${action.data.id}`, { status: 'OPEN' }, 'PATCH');
      await waitForLock('');
      await blocker.query("UPDATE ncrs SET status='CLOSED' WHERE id=$1", [ncr.data.id]);
      await blocker.query('COMMIT');
      status(await pending, 409);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      if (pending) await pending.catch(() => {});
    }
  });

  const tenantId = (await s.db.query('SELECT tenant_id FROM projects WHERE id=$1', [pid])).rows[0].tenant_id;
  const vendorId = (await s.db.query("INSERT INTO vendors(tenant_id,code,name,status) VALUES($1,'INTEGRITY','Vendor','ACTIVE') RETURNING id", [tenantId])).rows[0].id;
  const po = await api(`/api/projects/${pid}/procurement/purchase-orders`, {
    code: 'PO', vendor_id: vendorId, order_date: '2026-12-10', expected_date: '2026-12-20',
    lines: [{ material_code: 'MAT', name_vi: 'Material', qty: 10, unit_price: 1 }],
  });
  status(po, 201);
  const otherMr = await api(`/api/projects/${otherPid}/procurement/material-requests`, {
    code: 'OTHER-MR', lines: [{ material_code: 'MAT', name_vi: 'Material', qty: 10 }],
  });
  status(otherMr, 201);
  await test('PATCH PO rejects a line from an unrelated MR', async () => {
    status(await api(`/api/purchase-orders/${po.data.id}`, {
      lines: [{ material_code: 'MAT', name_vi: 'Material', qty: 10, unit_price: 1, material_request_line_id: otherMr.data.lines[0].id }],
    }, 'PATCH'), 422);
  });
  await test('PATCH PO rejects inverted dates with 422', async () => {
    status(await api(`/api/purchase-orders/${po.data.id}`, { expected_date: '2026-12-01' }, 'PATCH'), 422);
  });
  await test('PO edit cannot change a concurrently issued order', async () => {
    status(await changeWhileEditing('purchase_orders', po.data.id, 'ISSUED', `/api/purchase-orders/${po.data.id}`, { note: 'stale edit' }), 409);
    const stored = (await s.db.query('SELECT note FROM purchase_orders WHERE id=$1', [po.data.id])).rows[0];
    assert.equal(stored.note, null);
  });

  const newMr = await api(`/api/projects/${pid}/procurement/material-requests`, {
    code: 'MR-RACE', lines: [{ material_code: 'MAT', name_vi: 'Material', qty: 10 }],
  });
  status(newMr, 201);
  status(await api(`/api/material-requests/${newMr.data.id}/submit`, {}), 200);
  status(await api(`/api/material-requests/${newMr.data.id}/approve`, {}), 200);
  await test('concurrent PO creation consumes an approved MR once', async () => {
    const blocker = await s.db.connect();
    let pending;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM material_requests WHERE id=$1 FOR NO KEY UPDATE', [newMr.data.id]);
      pending = ['A', 'B'].map((suffix) => api(`/api/projects/${pid}/procurement/purchase-orders`, {
        code: `PO-RACE-${suffix}`, vendor_id: vendorId, material_request_id: newMr.data.id,
        lines: [{ material_code: 'MAT', name_vi: 'Material', qty: 10, unit_price: 1 }],
      }));
      await waitForLock('material_requests', 2);
      await blocker.query('COMMIT');
      const results = await Promise.all(pending);
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 409], JSON.stringify(results));
      const stored = await s.db.query('SELECT count(*)::int AS n FROM purchase_orders WHERE material_request_id=$1', [newMr.data.id]);
      assert.equal(stored.rows[0].n, 1);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      if (pending) await Promise.allSettled(pending);
    }
  });

  const warehouse = await api(`/api/projects/${pid}/procurement/warehouses`, { code: 'WH', name_vi: 'Warehouse' });
  status(warehouse, 201);
  await test('warehouse edits enforce assigned project access', async () => {
    const outsiderWarehouse = await api(`/api/projects/${otherPid}/procurement/warehouses`, { code: 'WH-OTHER', name_vi: 'Other warehouse' });
    status(outsiderWarehouse, 201);
    const procUser = (await s.db.query("SELECT id FROM users WHERE email='procurement@hbg.com'")).rows[0].id;
    await s.db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2)', [pid, procUser]);
    const session = await api('/api/auth/login', { email: 'procurement@hbg.com', password: 'admin123' });
    status(session, 200);
    status(await api(`/api/warehouses/${warehouse.data.id}`, { name_vi: 'Own project warehouse' }, 'PATCH', session.data.token), 200);
    status(await api(`/api/warehouses/${outsiderWarehouse.data.id}`, { name_vi: 'Unauthorized edit' }, 'PATCH', session.data.token), 404);
    const stored = (await s.db.query('SELECT name_vi FROM warehouses WHERE id=$1', [outsiderWarehouse.data.id])).rows[0];
    assert.equal(stored.name_vi, 'Other warehouse');
  });
  const grn = await api(`/api/purchase-orders/${po.data.id}/goods-receipts`, {
    code: 'GRN', warehouse_id: warehouse.data.id,
    lines: [{ purchase_order_line_id: po.data.lines[0].id, qty_received: 10 }],
  });
  status(grn, 201);
  status(await api(`/api/goods-receipts/${grn.data.id}/post`, {}), 200);
  await test('GRN void and stock issue serialize against the same warehouse', async () => {
    const blocker = await s.db.connect();
    let voiding, issuing;
    try {
      // Pause the reversal exactly after its balance check. Before the fix,
      // ISSUE can consume the same stock while this insert waits on the trigger.
      await s.db.query(`CREATE FUNCTION audit_pause_grn_void() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.ref_type='GRN_VOID' THEN PERFORM pg_advisory_xact_lock(94101); END IF; RETURN NEW; END $$`);
      await s.db.query('CREATE TRIGGER audit_pause_grn_void BEFORE INSERT ON inventory_transactions FOR EACH ROW EXECUTE FUNCTION audit_pause_grn_void()');
      await blocker.query('SELECT pg_advisory_lock(94101)');
      voiding = api(`/api/goods-receipts/${grn.data.id}/void`, { reason: 'Correction' });
      await waitForLock('inventory_transactions');
      let issued = false;
      issuing = api(`/api/projects/${pid}/procurement/inventory-transactions`, {
        warehouse_id: warehouse.data.id, material_code: 'MAT', txn_type: 'ISSUE', qty: 1,
      }).then((result) => { issued = true; return result; });
      const deadline = Date.now() + 5000;
      while (!issued && Date.now() < deadline) {
        const waits = await s.db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename='pmo_app' AND wait_event_type='Lock' AND query ILIKE '%FROM warehouses%'");
        if (waits.rows[0].n) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await blocker.query('SELECT pg_advisory_unlock(94101)');
      const [voidResult, issueResult] = await Promise.all([voiding, issuing]);
      const balance = await s.db.query('SELECT COALESCE(SUM(qty_delta),0) AS qty FROM inventory_transactions WHERE project_id=$1 AND warehouse_id=$2 AND material_code=$3', [pid, warehouse.data.id, 'MAT']);
      assert.ok(voidResult.status === 422 || issueResult.status === 422, JSON.stringify({ voidResult, issueResult, stock: balance.rows[0].qty }));
      assert.ok(Number(balance.rows[0].qty) >= 0, `stock=${balance.rows[0].qty}`);
    } finally {
      await blocker.query('SELECT pg_advisory_unlock(94101)');
      blocker.release();
      await Promise.allSettled([voiding, issuing].filter(Boolean));
      await s.db.query('DROP TRIGGER IF EXISTS audit_pause_grn_void ON inventory_transactions');
      await s.db.query('DROP FUNCTION IF EXISTS audit_pause_grn_void()');
    }
  });

  const boq = await api(`/api/projects/${pid}/construction/boq-items`, { code: 'BOQ', contract_qty: 100, unit_rate: 1 });
  status(boq, 201);
  const entry = await api(`/api/projects/${pid}/construction/progress-entries`, { boq_item_id: boq.data.id, entry_date: '2026-12-01', qty: 1 });
  status(entry, 201);
  await test('concurrent progress transition writes one audit event', async () => {
    const blocker = await s.db.connect();
    let pending;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM progress_entries WHERE id=$1 FOR NO KEY UPDATE', [entry.data.id]);
      pending = [1, 2].map(() => api(`/api/progress-entries/${entry.data.id}/submit`, {}));
      await waitForLock('progress_entries', 2);
      await blocker.query('COMMIT');
      const results = await Promise.all(pending);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], JSON.stringify(results));
      const audit = await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE resource_type='progress_entry' AND resource_id=$1 AND action='SUBMITTED'", [entry.data.id]);
      assert.equal(audit.rows[0].n, 1, 'Only the transition that actually changed the entry may be audited');
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      if (pending) await Promise.allSettled(pending);
    }
  });

  // A duplicated level on a partially reviewed submittal must return a conflict,
  // preserve the first result and leave the server serving subsequent requests.
  status(await api(`/api/submittals/${sub.data.id}/revisions`, {}), 201);
  status(await api(`/api/submittals/${sub.data.id}/reviews`, { level: 1, result: 'APPROVED' }), 201);
  await test('duplicate review returns 409 and keeps server available', async () => {
    const result = await api(`/api/submittals/${sub.data.id}/reviews`, { level: 1, result: 'APPROVED' });
    status(result, 409);
    assert.equal(result.data.code, 'DUPLICATE_REVIEW_LEVEL');
    status(await api(`/api/submittals/${sub.data.id}`, undefined, 'GET'), 200);
  });
  await test('invalid submittal reference returns 422 without stopping the server', async () => {
    status(await api(`/api/projects/${pid}/submittals`, { code: 'BAD-ZONE', type: 'MATERIAL', zone_id: 'invalid' }), 422);
    status(await api(`/api/submittals/${sub.data.id}`, undefined, 'GET'), 200);
  });
} finally {
  await s.close();
}
assert.deepEqual(failures, [], `Failed regressions: ${failures.join(', ')}`);
