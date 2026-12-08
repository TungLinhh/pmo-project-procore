// T11 — shop read model giữ official data. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T11 -- node tests/e2e/remediation-T11.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { classifyShopDrawing, REVIEW_PENDING_STATUSES } from '../../backend/src/lib/shop-presentation.js';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Pure classification — không DB.
await check('DRAFT + approval_date giữ official DRAFT, derived conflict', () => {
  const c = classifyShopDrawing({ status: 'DRAFT', approval_date: day(-40), planned_submit_date: day(-30), actual_submit_date: null });
  assert.equal(c.officialStatus, 'DRAFT');
  assert.equal(c.conflict, true);
  assert.equal(c.derived.reviewPending, false);
  assert.equal(c.derived.approvedSignal, true);
});
await check('SUBMITTED/REVIEW pending, REJECTED không pending', () => {
  assert.equal(classifyShopDrawing({ status: 'SUBMITTED', actual_submit_date: day(-10) }).derived.reviewPending, true);
  assert.equal(classifyShopDrawing({ status: 'REVIEW', actual_submit_date: day(-10) }).derived.reviewPending, true);
  assert.equal(classifyShopDrawing({ status: 'REJECTED' }).derived.reviewPending, false);
  assert.deepEqual(REVIEW_PENDING_STATUSES, ['SUBMITTED', 'REVIEW']);
});
await check('tách chậm trình / chậm duyệt / revision; null date có reason', () => {
  const late = classifyShopDrawing({ status: 'DRAFT', planned_submit_date: day(-30), actual_submit_date: null });
  assert.equal(late.derived.submissionLate, true);
  assert.equal(late.derived.reviewOverdue, false);
  const over = classifyShopDrawing({ status: 'SUBMITTED', planned_submit_date: day(-30), actual_submit_date: day(-10) });
  assert.equal(over.derived.submissionLate, false);
  assert.equal(over.derived.reviewOverdue, true);
  const rev = classifyShopDrawing({ status: 'SUBMITTED', actual_submit_date: day(-2), rs1_actual_date: day(-1) });
  assert.equal(rev.derived.revision, true);
  assert.equal(rev.derived.reviewOverdue, false);
  const nodates = classifyShopDrawing({ status: 'DRAFT', planned_submit_date: null, actual_submit_date: null });
  assert.equal(nodates.derived.submissionLate, false);
  assert.equal(nodates.derived.reviewOverdue, false);
  assert.ok(nodates.reasons.length > 0, 'null dates phải có reason, không im lặng');
});

// Fixture 8 trạng thái trên scratch → oracle API.
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T11-${nonce.slice(0, 6)}`, 'T11 zone'])).rows[0].id;
const tag = `T11-${nonce.slice(0, 6).toUpperCase()}`;
const rows = [
  ['D1', 'DRAFT', day(-30), null, day(-40), null],
  ['S1', 'SUBMITTED', day(-30), day(-10), null, null],
  ['R1', 'REVIEW', day(-30), day(-10), null, null],
  ['X1', 'REJECTED', day(-30), day(-12), null, null],
  ['N1', 'DRAFT', null, null, null, null],
  ['A1', 'APPROVED', day(-30), day(-20), day(-15), null],
  ['S2', 'SUBMITTED', day(-5), day(-1), null, null],
  ['S3', 'SUBMITTED', day(-30), day(-2), null, day(-1)],
];
for (const [suffix, status, planned, actual, appr, rs1] of rows) {
  await owner.query(
    `INSERT INTO shop_drawings (project_id, zone_id, drawing_code, name_vi, status, planned_submit_date, actual_submit_date, approval_date, rs1_actual_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
    [pid, zone, `${tag}-${suffix}`, `T11 ${suffix}`, status, planned, actual, appr, rs1],
  );
}
// B16: attention đọc `submittals` v2 (backend/src/lib/attention.js:32-38) còn
// metric `shop_approval_backlog` vẫn đọc `shop_drawings` legacy
// (backend/src/lib/metrics/service.js:45) ⇒ fixture phải có cả hai mô hình cho
// tới khi metric migrate. Cùng 8 dòng, ánh xạ trạng thái sang v2.
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id;
const v2Status = { DRAFT: 'DRAFT', SUBMITTED: 'SUBMITTED', REVIEW: 'REVIEWING', REJECTED: 'REJECTED', APPROVED: 'APPROVED' };
for (const [suffix, status, , actual] of rows) {
  await owner.query(
    `INSERT INTO submittals (tenant_id, project_id, zone_id, type, code, title_vi, status, submitted_at, created_by)
     VALUES ($1,$2,$3,'SHOP_DRAWING',$4,$5,$6,$7,$8) ON CONFLICT (project_id, code) DO NOTHING`,
    [tenant1, pid, zone, `${tag}-${suffix}`, `T11 ${suffix}`, v2Status[status], actual, adminId],
  );
}
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('review pending đúng 4 (S1,R1,S2,S3), DRAFT-legacy/APPROVED/REJECTED ngoài', async () => {
  const m = await (await fetch(`${BASE}/api/projects/${pid}/metrics`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  const backlog = (m.project?.metrics || m.metrics || []).find((x) => x.key === 'shop_approval_backlog');
  assert.ok(backlog, 'thiếu metric shop_approval_backlog');
  assert.equal(backlog.value, 4, `got ${backlog.value}`);
});
await check('attention review-overdue đúng 2 (S1,R1), SQL oracle độc lập khớp', async () => {
  const a = await (await fetch(`${BASE}/api/jobs/attention?project_id=${pid}`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  const shop = (a.groups || []).find((g) => g.key === 'shop');
  assert.ok(shop, 'thiếu nhóm shop');
  const oracle = Number((await owner.query(
    `SELECT count(*)::int n FROM submittals
     WHERE project_id = $1 AND status IN ('SUBMITTED','REVIEWING')
     AND COALESCE(submitted_at, created_at)::date < CURRENT_DATE - 3`, [pid])).rows[0].n);
  assert.equal(oracle, 2, `oracle SQL phải 2, got ${oracle}`);
  assert.equal(shop.count, oracle, `attention ${shop.count} ≠ oracle ${oracle}`);
});
await check('official status giữ nguyên sau mọi read', async () => {
  const r = (await owner.query('SELECT status FROM shop_drawings WHERE project_id = $1 AND drawing_code = $2', [pid, `${tag}-D1`])).rows[0];
  assert.equal(r.status, 'DRAFT');
});
await owner.end();

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
