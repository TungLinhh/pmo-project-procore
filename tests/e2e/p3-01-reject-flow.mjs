// The reject actions sent by Approval.jsx, against an owned synthetic project.
// B16: cả hai nửa legacy (shop-drawings + material-submittals) giờ là `submittals`
// v2; dùng hai `type` (SHOP_DRAWING, MATERIAL) để chứng minh cùng một luồng từ chối.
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
  const get = async (path) => {
    const response = await fetch(s.base + path, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200, `${path}: ${response.status}`);
    return response.json();
  };

  // ── Nửa 1: SHOP_DRAWING ───────────────────────────────────────────────────
  const shop = await post(`/api/projects/${projectId}/submittals`, {
    type: 'SHOP_DRAWING', code: 'REJECT-SHOP', zone_id: zoneId,
  }, 201);
  assert.equal(shop.status, 'DRAFT');
  const shopRev = await post(`/api/submittals/${shop.id}/revisions`, {}, 201);
  assert.equal(shopRev.revision_no, 1);
  const reason = 'Synthetic reject reason with apostrophe: reviewer\'s note';
  const rejected = await post(`/api/submittals/${shop.id}/reviews`, {
    level: 1, result: 'REJECTED', comment: reason,
  }, 201);
  assert.equal(rejected.submittal_status, 'REJECTED');
  // B16: bỏ `rejected_reason` — submittals v2 không có cột đó; lý do nằm ở
  // `submittal_reviews.comment` (phủ bởi tests/e2e/submittals.mjs).
  const shopDetail = await get(`/api/submittals/${shop.id}`);
  assert.equal(shopDetail.status, 'REJECTED');
  assert.equal(shopDetail.reviews.at(-1).comment, reason);
  const persisted = (await s.db.query(
    `SELECT s.status, r.comment
       FROM submittals s
       JOIN submittal_revisions rev ON rev.submittal_id = s.id
       JOIN submittal_reviews r ON r.revision_id = rev.id
      WHERE s.id = $1`, [shop.id],
  )).rows[0];
  assert.deepEqual(persisted, { status: 'REJECTED', comment: reason });

  // ── Nửa 2: MATERIAL (cùng bảng, cùng máy trạng thái) ──────────────────────
  const submittal = await post(`/api/projects/${projectId}/submittals`, {
    type: 'MATERIAL', code: 'REJECT-MATERIAL',
  }, 201);
  assert.equal(submittal.status, 'DRAFT');
  await post(`/api/submittals/${submittal.id}/revisions`, {}, 201);
  const materialReason = 'Synthetic material rejection';
  const rejectedMaterial = await post(`/api/submittals/${submittal.id}/reviews`, {
    level: 1, result: 'REJECTED', comment: materialReason,
  }, 201);
  assert.equal(rejectedMaterial.submittal_status, 'REJECTED');
  // B16: bỏ `rejection_reason` — v2 đọc lý do từ `submittal_reviews.comment`.
  const materialDetail = await get(`/api/submittals/${submittal.id}`);
  assert.equal(materialDetail.type, 'MATERIAL');
  assert.equal(materialDetail.status, 'REJECTED');
  assert.equal(materialDetail.reviews.at(-1).comment, materialReason);

  // Audit v2: review ghi note `Review cấp N: RESULT` trên `submittal_review`.
  const audit = (await s.db.query(
    "SELECT note FROM audit_log WHERE resource_type='submittal_review' AND resource_id=$1 AND action='CREATE' ORDER BY id", [shop.id],
  )).rows;
  assert.deepEqual(audit.map((row) => row.note), ['Review cấp 1: REJECTED']);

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
  console.log('PASS shop and material rejection on submittals v2, stored reasons/audit, JSON and multipart transport');
} finally {
  // The helper drops its whole owned DB, including rows created before failure.
  await s.close();
}
