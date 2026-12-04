// The reject actions sent by Approval.jsx, against an owned synthetic project.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { legacyFixture } from './support/legacy-fixture.mjs';

const { s, projectId, zoneId } = await legacyFixture({ port: 3681 });
try {
  const login = await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  assert.ok(token);
  const post = async (path, body, expectedStatus = 200) => {
    const response = await fetch(s.base + path, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expectedStatus, `${path}: ${JSON.stringify(data)}`);
    return data;
  };
  const shop = await post('/api/shop-drawings', {
    project_id: projectId, zone_id: zoneId, drawing_code: 'REJECT-SHOP',
  });
  assert.equal(shop.status, 'DRAFT');
  const submitted = await post(`/api/shop-drawings/${shop.id}/transition`, {
    to_status: 'SUBMITTED', comment: 'Prepare synthetic rejection',
  });
  assert.equal(submitted.status, 'SUBMITTED');
  const reason = 'Synthetic reject reason with apostrophe: reviewer\'s note';
  const rejected = await post(`/api/shop-drawings/${shop.id}/transition`, {
    to_status: 'REJECTED', comment: reason,
  });
  assert.equal(rejected.status, 'REJECTED');
  assert.equal(rejected.rejected_reason, reason);
  const persisted = (await s.db.query('SELECT status,rejected_reason FROM shop_drawings WHERE id=$1', [shop.id])).rows[0];
  assert.deepEqual(persisted, { status: 'REJECTED', rejected_reason: reason });

  const submittal = await post('/api/material-submittals', {
    project_id: projectId, submittal_code: 'REJECT-MATERIAL',
  }, 201);
  assert.equal((await post(`/api/material-submittals/${submittal.id}/submit`, {})).status, 'SUBMITTED');
  const materialReason = 'Synthetic material rejection';
  const rejectedMaterial = await post(`/api/material-submittals/${submittal.id}/reject`, { reason: materialReason });
  assert.equal(rejectedMaterial.status, 'REJECTED');
  assert.equal(rejectedMaterial.rejection_reason, materialReason);
  const audit = (await s.db.query(
    "SELECT note FROM audit_log WHERE resource_type='shop_drawing' AND resource_id=$1 AND action='REJECT'", [shop.id],
  )).rows;
  assert.deepEqual(audit.map((row) => row.note), [reason]);

  // Exercise the request builder itself: JSON is serialized while FormData
  // stays intact and lets fetch add its multipart boundary.
  const source = readFileSync(new URL('../../frontend/src/api/index.js', import.meta.url), 'utf8');
  const builder = source.match(/async function buildRequest\([^]*?\n\}/)?.[0];
  assert.ok(builder, 'request builder is available for the transport regression');
  const build = new Function('FormData', 'getToken', `return (${builder});`)(FormData, () => token);
  const json = await build('/reject', { method: 'POST', body: { reason } });
  assert.equal(json.body, JSON.stringify({ reason }));
  assert.equal(json.headers['Content-Type'], 'application/json');
  const multipart = new FormData();
  multipart.append('note', reason);
  const upload = await build('/upload', { method: 'POST', body: multipart });
  assert.equal(upload.body, multipart);
  assert.equal(upload.headers['Content-Type'], undefined);
  console.log('PASS shop and material rejection, stored reasons/audit, JSON and multipart transport');
} finally {
  // The helper drops its whole owned DB, including rows created before failure.
  await s.close();
}
