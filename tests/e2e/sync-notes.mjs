import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';

const s = await scratch({ port: 3596, prefix: 'sync_notes' });
try {
  await s.start({ AI_JOB_WORKER_DISABLED: '1' });
  const login = await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const { token, user } = await login.json();
  assert.ok(token);
  const project = (await s.db.query(
    "INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,'SYNC-NOTES','Synthetic sync') RETURNING id", [user.tenant_id],
  )).rows[0].id;
  const zone = (await s.db.query("INSERT INTO zones(project_id,code) VALUES($1,'SYN') RETURNING id", [project])).rows[0].id;
  const item = (await s.db.query(
    "INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,progress_pct) VALUES($1,$2,'Synthetic',0) RETURNING id", [project, zone],
  )).rows[0].id;
  const post = async (path, body) => {
    const response = await fetch(`${s.base}/api/sync/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const enqueue = (clientId, payload) => post('enqueue', {
    client_id: clientId, resource_type: 'construction_schedule_item', server_record_id: item, resource_json: payload,
  });
  assert.equal((await enqueue('invalid-note', { progress_pct: 0.01, note: ['invalid'] })).status, 422);
  assert.equal((await enqueue('long-note', { progress_pct: 0.01, note: 'x'.repeat(2001) })).status, 422);
  assert.equal((await enqueue('note-only', { note: 'Cannot change progress without a value' })).status, 400);
  const note = 'Synthetic field note, including "quotes" and a newline\nSecond line';
  const queued = await enqueue('valid-note', { progress_pct: 0.01, note });
  assert.equal(queued.status, 201, JSON.stringify(queued.data));
  const resolved = await post('resolve', { queue_id: queued.data.id, winner: 'CLIENT' });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
  const value = (await s.db.query('SELECT progress_pct FROM construction_schedule_items WHERE id=$1', [item])).rows[0].progress_pct;
  assert.ok(Math.abs(value - 0.01) < 0.000001);
  const audit = (await s.db.query(
    "SELECT note FROM audit_log WHERE resource_type='construction_schedule_item' AND resource_id=$1 AND action='SYNC_APPLY'", [item],
  )).rows;
  assert.deepEqual(audit.map((r) => r.note), [note]);
  console.log('PASS offline progress preserves note in the same audit transaction and rejects invalid notes');
} finally { await s.close(); }
