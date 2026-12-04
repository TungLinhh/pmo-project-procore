import { legacyFixture } from './support/legacy-fixture.mjs';

// Business and audit writes must commit or roll back together.
const { s, projectId, users } = await legacyFixture({ port: 3672, start: false });
const admin = users.find(u => u.email === 'admin@hbg.com');
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) failures++; };
const scalar = async sql => Object.values((await s.db.query(sql)).rows[0])[0];
const pre = `
  import assert from 'node:assert/strict';
  import { txAudit } from './backend/src/lib/with-audit.js';
  import { closeDb } from './backend/src/db/index.js';
  const req = { user: { id: ${admin.id}, name:'TxProbe', role:'admin', tenant_id:${admin.tenant_id} } };
`;
const nodeEval = js => s.run(['--input-type=module', '-e', pre + js]);
try {
  nodeEval(`
    await txAudit(req,{action:'CREATE',resourceType:'zone',note:'tx-probe-ok'},
      async c => (await c.query("INSERT INTO zones(project_id,code) VALUES($1,'TX-OK') RETURNING *",[${projectId}])).rows[0]);
    await closeDb();
  `);
  ok(Number(await scalar("SELECT COUNT(*) FROM zones WHERE code='TX-OK'")) === 1, 'business row committed');
  ok(Number(await scalar("SELECT COUNT(*) FROM audit_log WHERE note='tx-probe-ok'")) === 1, 'audit row committed with it');

  nodeEval(`
    await assert.rejects(txAudit(req,{action:'CREATE',resourceType:'zone',note:'tx-probe-bizfail'},async()=>{throw new Error('boom');}), /boom/);
    await closeDb();
  `);
  ok(Number(await scalar("SELECT COUNT(*) FROM audit_log WHERE note='tx-probe-bizfail'")) === 0, 'no audit row when business fails');

  nodeEval(`
    await assert.rejects(txAudit(req,{action:'${'X'.repeat(100)}',resourceType:'zone',note:'tx-probe-auditfail'},
      async c => (await c.query("INSERT INTO zones(project_id,code) VALUES($1,'TX-AUDITFAIL') RETURNING *",[${projectId}])).rows[0]),
      e=>e.code==='22001');
    await closeDb();
  `);
  ok(Number(await scalar("SELECT COUNT(*) FROM zones WHERE code='TX-AUDITFAIL'")) === 0, 'business row rolled back when audit fails');

  nodeEval(`
    const out = await txAudit(req,{action:'SYNC_APPLY',resourceType:'zone',defer:true,note:'tx-probe-defer'},async c=>{
      const before=(await c.query('SELECT COUNT(*) AS n FROM zones WHERE project_id=$1',[${projectId}])).rows[0];
      const zone=(await c.query("INSERT INTO zones(project_id,code) VALUES($1,'TX-DEFER') RETURNING *",[${projectId}])).rows[0];
      return {value:zone,before,after:zone};
    });
    assert.ok(out.id);
    await closeDb();
  `);
  ok(await scalar("SELECT before IS NOT NULL AND after IS NOT NULL FROM audit_log WHERE note='tx-probe-defer'"), 'deferred before and after land in audit');
} finally { await s.close(); }
console.log(failures ? `${failures} FAILURE(S)` : 'ALL PASS');
process.exitCode = failures ? 1 : 0;
