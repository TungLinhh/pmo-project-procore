import { legacyFixture } from './support/legacy-fixture.mjs';

// Inserts use one round-trip; boot resync repairs an explicit-id import.
const { s, projectId } = await legacyFixture({ port: 3671, start: false });
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) failures++; };
const nodeEval = js => s.run(['--input-type=module', '-e', js]);
try {
  const out = nodeEval(`
    import { getDb, closeDb } from './backend/src/db/index.js';
    const db = getDb();
    const ids = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      db.prepare('INSERT INTO zones (project_id, code) VALUES (?, ?)').runAsync(${projectId}, 'SEQ-' + i)
        .then(r => r.lastInsertRowid)));
    console.log(JSON.stringify({ unique: new Set(ids).size, defined: ids.every(Number.isInteger) }));
    await closeDb();
  `);
  const concurrent = JSON.parse(out.trim().split('\n').pop());
  ok(concurrent.unique === 20 && concurrent.defined, `20 concurrent inserts yield 20 unique ids, got ${concurrent.unique}`);

  await s.db.query("INSERT INTO zones(id,project_id,code) VALUES(9999,$1,'LEGACY-IMPORT')", [projectId]);
  s.run(['backend/src/db/init.js']);
  const out2 = nodeEval(`
    import { getDb, closeDb } from './backend/src/db/index.js';
    const row = await getDb().prepare('INSERT INTO zones(project_id,code) VALUES(?,?)').runAsync(${projectId}, 'AFTER-RESYNC');
    console.log(JSON.stringify({ id: row.lastInsertRowid }));
    await closeDb();
  `);
  const afterResync = Number(JSON.parse(out2.trim().split('\n').pop()).id);
  ok(afterResync === 10000, `next id after resync is 10000, got ${afterResync}`);

  const out3 = nodeEval(`
    import { getOwnerDb, closeDb } from './backend/src/db/index.js';
    const row = await getOwnerDb().prepare("INSERT INTO schema_migrations(filename,checksum) VALUES('probe.sql','x')").runAsync();
    console.log(JSON.stringify({ changes: row.changes }));
    await closeDb();
  `);
  ok(JSON.parse(out3.trim().split('\n').pop()).changes === 1, 'INSERT into an id-less table reports one change');
} finally { await s.close(); }
console.log(failures ? `${failures} FAILURE(S)` : 'ALL PASS');
process.exitCode = failures ? 1 : 0;
