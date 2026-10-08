// Tenant request context — carries req.user.tenant_id across async work so the
// pool layer (db/index.js) can SET app.current_tenant (RLS GUC) on every
// checked-out connection, and tx() can SET LOCAL inside transactions.
//
// Established in requireAuth (lib/auth.js) right after the user row is loaded:
// every downstream handler in that request inherits the tenant. Requests without
// auth (login, health, refresh) run with NO tenant → RLS bootstrap hatch allows
// (migrations/seeds/auth lookups must never be filtered).
import { AsyncLocalStorage } from 'node:async_hooks';

export const TENANT_GUC = 'app.current_tenant';

const als = new AsyncLocalStorage();

export function runWithTenant(tenantId, fn, actor = {}) {
  return als.run({ tenantId: tenantId == null ? null : Number(tenantId), actor }, fn);
}

export function currentTenantId() {
  const store = als.getStore();
  const id = store?.tenantId;
  return Number.isInteger(id) ? id : null;
}

export async function applyHistoryContext(client,local=true){
 const actor=als.getStore()?.actor || {};
 await client.query("SELECT set_config('app.history_actor',$1,$3),set_config('app.history_request',$2,$3)",[actor.userId==null?'':String(actor.userId),actor.requestId || '',local]);
}

// SET app.current_tenant on a raw pg client (per-checkout, outside tx).
// Call resetTenantGuc(client) before releasing back to the pool.
export async function applyTenantGuc(client) {
  const tid = currentTenantId();
  if (tid == null) return false;
  await client.query(`SET ${TENANT_GUC} = '${tid}'`);
  await applyHistoryContext(client,false);
  return true;
}

export async function resetTenantGuc(client) {
  try { await client.query(`RESET ${TENANT_GUC}; RESET app.history_actor; RESET app.history_request`); } catch { /* release anyway */ }
}
