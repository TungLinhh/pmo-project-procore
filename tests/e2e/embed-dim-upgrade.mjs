import '../tools/require-test-target.mjs';
// S1-3: 9999o widens ai_embeddings.embedding 1536 -> 2048. Postgres must cast
// every row and the column is NOT NULL, so an existing 1536-dim row aborts boot
// with "expected 2048 dimensions, not 1536". migrate.js repairs (drops derived
// embeddings) before applying 9999o, only when that file is not yet in the ledger.
// Run: node scripts/with-test-db.mjs --task T60 -- node tests/e2e/embed-dim-upgrade.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';
import { runMigrations, checksumOf } from '../../backend/src/db/migrate.js';

const DRIZZLE = fileURLToPath(new URL('../../backend/drizzle', import.meta.url));
const MIGRATION = '9999o_embed_2048.sql';
const MIGRATION_SUM = checksumOf(readFileSync(join(DRIZZLE, MIGRATION), 'utf8'));

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };

const db = getOwnerDb();
const one = (sql) => db.prepare(sql).getAsync();
const embedCount = async () => Number((await one('SELECT count(*)::int AS n FROM ai_embeddings'))?.n ?? -1);
const columnType = async () => (await one(
  `SELECT format_type(atttypid, atttypmod) AS t FROM pg_attribute
    WHERE attrelid = 'ai_embeddings'::regclass AND attname = 'embedding' AND NOT attisdropped`
))?.t;
const ledger = async () => Object.fromEntries(
  (await db.prepare('SELECT filename, checksum FROM schema_migrations').allAsync()).map((r) => [r.filename, r.checksum])
);

let before = null;
let cleaned = false;
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try {
    await db.exec('DELETE FROM ai_embeddings');
    if ((await columnType()) !== 'vector(2048)') {
      await db.exec('ALTER TABLE ai_embeddings ALTER COLUMN embedding TYPE vector(2048)');
    }
    if (before) {
      const now = await ledger();
      for (const [f, sum] of Object.entries(before)) {
        if (!(f in now)) await db.prepare('INSERT INTO schema_migrations (filename, checksum) VALUES (?, ?)').runAsync(f, sum);
        else if (now[f] !== sum) await db.prepare('UPDATE schema_migrations SET checksum = ? WHERE filename = ?').runAsync(sum, f);
      }
      for (const f of Object.keys(now)) if (!(f in before)) await db.prepare('DELETE FROM schema_migrations WHERE filename = ?').runAsync(f);
    }
    const n = await embedCount();
    ok(n === 0, `cleanup: ai_embeddings has 0 rows (got ${n})`);
  } catch (e) {
    ok(false, `cleanup failed: ${e.message}`);
  } finally {
    await closeDb();
  }
}

try {
  before = await ledger();
  ok(before[MIGRATION] === MIGRATION_SUM, 'precondition: ledger holds 9999o at its current checksum');

  // 1. Rebuild the pre-9999o state: 1536-dim column with one old embedding.
  await db.exec('TRUNCATE ai_embeddings');
  await db.exec('ALTER TABLE ai_embeddings ALTER COLUMN embedding TYPE vector(1536)');
  const tenant = await one('SELECT id FROM tenants ORDER BY id LIMIT 1');
  const vec = `[${Array(1536).fill('0.1').join(',')}]`;
  await db.prepare(
    `INSERT INTO ai_embeddings (tenant_id, resource_type, resource_id, chunk_text, embedding, embed_model)
     VALUES (?, 'test_resource', 1, 'stale 1536-dim embedding', ?::vector, 'old-embed-model')`
  ).runAsync(tenant.id, vec);
  await db.prepare('DELETE FROM schema_migrations WHERE filename = ?').runAsync(MIGRATION);
  ok((await columnType()) === 'vector(1536)', 'state: embedding column is vector(1536)');
  ok((await embedCount()) === 1, 'state: one stale 1536-dim embedding exists');
  ok(!(await ledger())[MIGRATION], 'state: 9999o missing from ledger');

  // 2. The boot migration path must not throw on old-dimension rows.
  let error = null;
  try { await runMigrations(db, DRIZZLE); } catch (e) { error = e; }
  ok(!error, `runMigrations() does not throw${error ? `: ${error.message}` : ''}`);

  if (!error) {
    // 3. Applied, derived embeddings dropped, column widened, re-run is a no-op.
    ok((await ledger())[MIGRATION] === MIGRATION_SUM, 'ledger records 9999o after upgrade');
    const n = await embedCount();
    ok(n === 0, `stale embeddings dropped (got ${n})`);
    const type = await columnType();
    ok(type === 'vector(2048)', `embedding column is vector(2048) (got ${type})`);
    const second = await runMigrations(db, DRIZZLE);
    ok(second.ran === 0, `second run is a no-op (ran=${second.ran})`);

    // 4. The repair never rewrites other migrations' ledger rows.
    const after = await ledger();
    const others = Object.keys(before).filter((f) => f !== MIGRATION);
    ok(
      others.length === Object.keys(after).filter((f) => f !== MIGRATION).length &&
        others.every((f) => after[f] === before[f]),
      `other ledger entries unchanged (${others.length} rows)`
    );
  }
} catch (e) {
  ok(false, `unexpected error: ${e.message}`);
} finally {
  await cleanup();
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
