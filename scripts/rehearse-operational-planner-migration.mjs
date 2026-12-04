import '../tests/tools/require-test-target.mjs';
// Back up the local operational database, verify a full restore, rehearse the
// one approved planner migration on that restore, then apply only that migration.
// All rehearsal writes are confined to a temporary verification database.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import pg from 'pg';
import dotenv from 'dotenv';
import { checksumOf, orderedMigrationFiles } from '../backend/src/db/migrate.js';

process.umask(0o077);
const root = process.cwd();
const cfg = process.env.DATABASE_URL
  ? process.env
  : { ...process.env, ...process.env };
const sourceUrl = new URL(cfg.DATABASE_URL || `postgresql://${cfg.DB_USER || 'pmo_user'}:${cfg.DB_PASSWORD || 'pmo_dev_pwd'}@${cfg.DB_HOST || '127.0.0.1'}:${cfg.DB_PORT || 5433}/${cfg.DB_NAME || 'pmo'}`);
assert(['127.0.0.1', 'localhost'].includes(sourceUrl.hostname), 'Operational migration gate only permits local PostgreSQL');
assert.equal(decodeURIComponent(sourceUrl.pathname.slice(1)), 'pmo', 'Operational migration gate is restricted to database pmo');

const targetMigration = '9999bh_planner_decision_sets.sql';
const drizzleDir = resolve('backend/drizzle');
const migrationFiles = orderedMigrationFiles(readdirSync(drizzleDir).filter((name) => name.endsWith('.sql')));
const migrationSql = readFileSync(resolve(drizzleDir, targetMigration), 'utf8');
const migrationChecksum = checksumOf(migrationSql);
const host = process.env.PGHOST_ADMIN || '/tmp';
const port = Number(process.env.PGPORT_ADMIN || sourceUrl.port || 5433);
const adminUser = process.env.PGUSER_ADMIN || process.env.USER || process.env.LOGNAME;
assert(adminUser, 'Local PostgreSQL admin user is required');
const stamp = new Date().toISOString().replace(/[^0-9]/g, '');
const scratchName = `pmo_planner_rehearsal_${process.pid}_${Date.now()}`;
const dumpFile = resolve(`data/backups/pmo-before-planner-${stamp}.dump`);
const reportFile = resolve(process.argv.find((arg) => arg.startsWith('--report='))?.slice(9) || 'artifacts/ui/step0/migration-gate.json');
mkdirSync(dirname(dumpFile), { recursive: true });
mkdirSync(dirname(reportFile), { recursive: true });

const admin = new pg.Client({ host, port, user: adminUser, database: 'postgres' });
let source;
let clone;
let scratchCreated = false;
let scratchDropped = false;
let stoppedServices = false;
const report = {
  source_database: 'pmo',
  migration: targetMigration,
  status: 'IN_PROGRESS',
  verification_database: scratchName,
  backup_file: dumpFile,
  started_at: new Date().toISOString(),
};

const run = (binary, args, options = {}) => execFileSync(binary, args, {
  cwd: root,
  timeout: options.timeout || 180_000,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  ...options,
});
const systemctl = (...args) => run('systemctl', ['--user', ...args], { timeout: 30_000 });
const dbConnect = async (database) => {
  const client = new pg.Client({ host, port, user: adminUser, database });
  await client.connect();
  return client;
};

async function digestTables(client, names) {
  const rows = {};
  for (const tableName of names) {
    const table = `public."${tableName.replaceAll('"', '""')}"`;
    rows[tableName] = (await client.query(
      `SELECT count(*)::bigint::text AS count,
        encode(sha256(convert_to(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),''),'UTF8')),'hex') AS hash
       FROM ${table} t`,
    )).rows[0];
  }
  return rows;
}

async function publicTables(client) {
  return (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename"))
    .rows.map((row) => row.tablename);
}

async function assertExpectedLedger(client) {
  const ledger = (await client.query('SELECT filename,checksum FROM schema_migrations ORDER BY filename')).rows;
  const applied = new Map(ledger.map((row) => [row.filename, row.checksum]));
  const missing = migrationFiles.filter((file) => !applied.has(file));
  const drift = migrationFiles.filter((file) => applied.has(file) && applied.get(file) !== checksumOf(readFileSync(resolve(drizzleDir, file), 'utf8')));
  assert.deepEqual(drift, [], 'Operational database has migration checksum drift');
  assert.deepEqual(missing, [targetMigration], 'Operational database has unexpected pending migrations');
  return ledger;
}

async function assertNoNullHeadcountChange(client) {
  const count = Number((await client.query('SELECT count(*) AS count FROM daily_manpower WHERE headcount IS NULL')).rows[0].count);
  assert.equal(count, 28, 'The 28 existing NULL headcount rows must remain unchanged');
  return count;
}

async function runMigration(database) {
  const migrationUrl = new URL(sourceUrl);
  migrationUrl.pathname = `/${database}`;
  const env = {
    ...cfg,
    ...process.env,
    DATABASE_URL: migrationUrl.toString(),
    DB_NAME: database,
    APP_DATABASE_URL: '',
    NODE_ENV: 'test',
  };
  return run(process.execPath, ['backend/scripts/migrate-only.mjs'], { env, timeout: 180_000 });
}

async function waitReady() {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:3000/api/ready', { signal: AbortSignal.timeout(1000) });
      if (response.status === 200) return true;
    } catch { /* retry while systemd brings the API back */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  return false;
}

try {
  await admin.connect();
  await systemctl('stop', 'pmo-watchdog.timer', 'pmo-watchdog.service');
  await systemctl('stop', 'pmo-api.service');
  stoppedServices = true;

  source = await dbConnect('pmo');
  const beforeTables = await publicTables(source);
  const dataTables = beforeTables.filter((table) => table !== 'schema_migrations');
  report.before_table_count = beforeTables.length;
  report.data_table_count = dataTables.length;
  report.before_hashes = await digestTables(source, dataTables);
  report.before_null_headcount = await assertNoNullHeadcountChange(source);
  report.before_ledger = await assertExpectedLedger(source);

  run('pg_dump', ['-h', host, '-p', String(port), '-U', adminUser, '--role=pmo_backup', '-d', 'pmo', '-Fc', '-f', dumpFile]);
  report.backup_bytes = statSync(dumpFile).size;
  report.backup_sha256 = createHash('sha256').update(readFileSync(dumpFile)).digest('hex');
  const toc = run('pg_restore', ['--list', dumpFile]);
  report.backup_toc_entries = toc.split('\n').filter((line) => line && !line.startsWith(';')).length;
  assert(report.backup_toc_entries > 0, 'Custom-format backup has an empty restore catalog');

  await admin.query(`CREATE DATABASE "${scratchName}"`);
  scratchCreated = true;
  run('pg_restore', ['-h', host, '-p', String(port), '-U', adminUser, '-d', scratchName, '--exit-on-error', dumpFile]);
  clone = await dbConnect(scratchName);
  assert.deepEqual(await digestTables(clone, dataTables), report.before_hashes, 'Restored backup row hashes differ from the source');
  report.restore_verified = true;
  assert.equal(await assertNoNullHeadcountChange(clone), report.before_null_headcount);

  report.rehearsal_migration_output = await runMigration(scratchName);
  const rehearsalLedger = (await clone.query('SELECT filename,checksum FROM schema_migrations WHERE filename=$1', [targetMigration])).rows;
  assert.deepEqual(rehearsalLedger, [{ filename: targetMigration, checksum: migrationChecksum }], 'Rehearsal did not record the expected migration checksum');
  assert.deepEqual(await digestTables(clone, dataTables), report.before_hashes, 'Rehearsal changed data in a pre-existing table');
  assert.equal(await assertNoNullHeadcountChange(clone), report.before_null_headcount);
  report.rehearsal_verified = true;

  const stableBeforeApply = await digestTables(source, dataTables);
  assert.deepEqual(stableBeforeApply, report.before_hashes, 'Operational data changed since the verified backup; live migration is blocked');
  report.operational_stable_before_apply = true;
  report.live_migration_output = await runMigration('pmo');
  const liveLedger = (await source.query('SELECT filename,checksum FROM schema_migrations WHERE filename=$1', [targetMigration])).rows;
  assert.deepEqual(liveLedger, [{ filename: targetMigration, checksum: migrationChecksum }], 'Live ledger does not contain the expected migration checksum');
  const liveAfter = await digestTables(source, dataTables);
  assert.deepEqual(liveAfter, report.before_hashes, 'Live migration changed data in a pre-existing table');
  report.after_null_headcount = await assertNoNullHeadcountChange(source);
  report.live_data_hashes_unchanged = true;
  report.live_migration_applied = true;

  report.status = 'PASS';
} catch (error) {
  report.status = 'BLOCKED';
  report.error = error.message;
  process.exitCode = 1;
} finally {
  if (clone) await clone.end().catch(() => {});
  if (source) await source.end().catch(() => {});
  if (scratchCreated) {
    try {
      await admin.query(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
      scratchDropped = true;
    } catch (error) {
      report.cleanup_error = error.message;
      report.status = 'BLOCKED';
      process.exitCode = 1;
    }
  }
  if (admin) await admin.end().catch(() => {});
  report.scratch_dropped = !scratchCreated || scratchDropped;
  if (stoppedServices) {
    try {
      await systemctl('start', 'pmo-api.service');
      report.api_ready_after = await waitReady();
      if (!report.api_ready_after) {
        const response = await fetch('http://127.0.0.1:3000/api/ready', { signal: AbortSignal.timeout(2000) }).catch(() => null);
        report.api_http_status_after = response?.status ?? null;
        const body = response ? await response.clone().json().catch(() => null) : null;
        report.api_readiness_code_after = body?.code ?? null;
      }
      await systemctl('start', 'pmo-watchdog.timer');
      if (report.status === 'PASS' && !report.api_ready_after) {
        report.status = 'BLOCKED';
        report.error = 'Operational API did not return /api/ready 200 after the migration';
        process.exitCode = 1;
      }
      if (report.status === 'BLOCKED' && report.api_http_status_after == null) {
        report.error = `${report.error || 'Migration gate blocked'}; API did not respond after service restart`;
        process.exitCode = 1;
      }
    } catch (error) {
      report.status = 'BLOCKED';
      report.service_error = error.message;
      process.exitCode = 1;
    }
  }
  report.finished_at = new Date().toISOString();
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    status: report.status,
    migration: targetMigration,
    backup_bytes: report.backup_bytes,
    restore_verified: report.restore_verified,
    rehearsal_verified: report.rehearsal_verified,
    live_migration_applied: report.live_migration_applied,
    before_null_headcount: report.before_null_headcount,
    after_null_headcount: report.after_null_headcount,
    api_ready_after: report.api_ready_after,
    error: report.error || report.service_error,
  }, null, 2));
}
