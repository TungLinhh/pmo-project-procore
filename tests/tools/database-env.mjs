import { resolveTestTarget } from './test-target.mjs';

// A child database on the already attested private cluster must retarget every
// connection channel, not just the owner URL. Preserve the non-superuser app.
export function databaseEnv(database) {
  const target = resolveTestTarget(process.env);
  if (['5432', '5433'].includes(target.port) || !/^pmo_[a-z0-9_]+$/.test(database)) throw Error('Private test database required');
  const swap = raw => { const u = new URL(raw); u.pathname = `/${database}`; return u.toString(); };
  return { ...process.env, DATABASE_URL: swap(process.env.DATABASE_URL),
    APP_DATABASE_URL: swap(process.env.APP_DATABASE_URL),
    ...(process.env.BACKUP_DATABASE_URL ? { BACKUP_DATABASE_URL: swap(process.env.BACKUP_DATABASE_URL) } : {}),
    PGDATABASE: database, DB_NAME: database, TEST_TARGET_ALLOWLIST: database };
}
