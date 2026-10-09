import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checksumOf, orderedMigrationFiles } from './migrate.js';

const DRIZZLE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');

export async function inspectMigrationStatus(db, drizzleDir = DRIZZLE_DIR) {
  const files = orderedMigrationFiles(readdirSync(drizzleDir).filter((file) => file.endsWith('.sql')));
  let rows;
  try {
    rows = await db.prepare('SELECT filename, checksum FROM schema_migrations').allAsync();
  } catch (error) {
    if (error.code !== '42P01') throw error;
    return {
      ledgerMissing: true,
      pending: files,
      drift: [],
      total: files.length,
    };
  }

  const applied = new Map(rows.map((row) => [row.filename, row.checksum]));
  const pending = files.filter((file) => !applied.has(file));
  const drift = files.filter((file) => (
    applied.has(file)
    && applied.get(file) !== checksumOf(readFileSync(join(drizzleDir, file), 'utf8'))
  ));
  return { ledgerMissing: false, pending, drift, total: files.length };
}
