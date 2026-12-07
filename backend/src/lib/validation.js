// Small pure helpers: SLA deadline, offline conflict resolution, role name.
// Status transitions → ./transitions.js. Permissions → ./permissions.js.

// ===== Last-write-wins conflict resolution (offline sync) =====
export function resolveConflict(clientTs, serverTs) {
  const c = new Date(clientTs).getTime();
  const s = new Date(serverTs).getTime();
  if (c > s) return { winner: 'CLIENT', clientNewer: true, serverNewer: false };
  if (s > c) return { winner: 'SERVER', clientNewer: false, serverNewer: true };
  return { winner: 'EQUAL', clientNewer: false, serverNewer: false };
}

// ===== Role name (CEO comes from the is_ceo flag, not a role value) =====
export function getUserRole(user) {
  if (!user) return null;
  if (user.is_ceo) return 'CEO';
  return user.role?.toUpperCase() || null;
}
