// Operational utilities need an explicitly selected DB. In a test campaign the
// stronger scratch guard applies, even when a child utility is operational.
import { resolveTestTarget, TestTargetError } from '../../tests/tools/test-target.mjs';
if (process.env.TEST_NONCE || process.env.NODE_ENV === 'test') {
  resolveTestTarget(process.env);
} else {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new TestTargetError('MISSING_CONFIG', 'Operational utility requires explicit DATABASE_URL; implicit pmo defaults are disabled');
  const u = new URL(raw);
  if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.port || !u.username || !u.pathname.slice(1)) throw new TestTargetError('MISSING_CONFIG', 'Explicit postgres host, port, user and database required');
  for (const [key, value] of Object.entries({DB_HOST:u.hostname,PGHOST:u.hostname,DB_PORT:u.port,PGPORT:u.port,DB_NAME:u.pathname.slice(1),PGDATABASE:u.pathname.slice(1),PGHOST_ADMIN:u.hostname,PGPORT_ADMIN:u.port})) {
    if (process.env[key] && process.env[key] !== value) throw new TestTargetError('MISMATCH', `${key} differs from explicit DATABASE_URL`);
  }
  for (const [key,value] of Object.entries({DB_HOST:u.hostname,DB_PORT:u.port,DB_NAME:u.pathname.slice(1),DB_USER:decodeURIComponent(u.username),DB_PASSWORD:decodeURIComponent(u.password)}))process.env[key] ??= value;
  for (const key of ['APP_DATABASE_URL','BACKUP_DATABASE_URL']) if (process.env[key]) {
    const other = new URL(process.env[key]);
    if (other.hostname !== u.hostname || other.port !== u.port || other.pathname !== u.pathname) throw new TestTargetError('MISMATCH', `${key} differs from explicit DATABASE_URL`);
  }
}
