// T32 — shop workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T32 -- node tests/e2e/remediation-T32.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const ui = readFileSync(join(ROOT, 'frontend/src/hq/ShopList.jsx'), 'utf8');

check('KPI từ summary, donut raw/derived, conflict badge, paging server', () => {
  assert.ok(ui.includes('/shop-drawings/summary'), 'KPI phải từ summary server');
  for (const k of ['shop-kpi-approved', 'shop-kpi-review', 'shop-kpi-late', 'shop-kpi-revision']) {
    assert.ok(ui.includes(k), `thiếu KPI ${k}`);
  }
  assert.ok(ui.includes('shop-status-donut') && ui.includes('shop-conflict-note'), 'thiếu donut + conflict');
  assert.ok(!ui.includes('usePagination'), 'không cắt client');
  assert.ok(ui.includes('/hq/data/tables/shop-drawings'), 'thiếu Data link');
  assert.ok(/conflict\? ' ⚠' : ''/.test(ui) || ui.includes("s.conflict ? ' ⚠'"), 'thiếu badge conflict');
  assert.ok(!ui.includes("approval_date || item.status === 'APPROVED'"), 'còn gán APPROVED từ ngày legacy');
});
check('giữ submit/BQL/as-built/history nguồn', () => {
  assert.ok(ui.includes('asBuiltTarget') && ui.includes('shopApi.asBuilt'), 'mất as-built');
  assert.ok(ui.includes('bql_l1_response') && ui.includes('bql_l2_response'), 'mất cột BQL');
});

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T32-${nonce.slice(0, 6)}`, 'T32 zone'])).rows[0].id;
const tag = `T32-${nonce.slice(0, 6).toUpperCase()}`;
// 2500 = 200 DRAFT-legacy + 29 APPROVED + 1000 SUBMITTED + 1000 REVIEW + 271 DRAFT.
await owner.query(
  `INSERT INTO shop_drawings (project_id, zone_id, drawing_code, name_vi, status, planned_submit_date, actual_submit_date, approval_date, rs1_actual_date)
   SELECT $1,$2,'${tag}-' || gs, 'T32 ' || gs,
     (CASE WHEN gs <= 200 THEN 'DRAFT' WHEN gs <= 229 THEN 'APPROVED' WHEN gs <= 1229 THEN 'SUBMITTED' WHEN gs <= 2229 THEN 'REVIEW' ELSE 'DRAFT' END)::workflow_status,
     $3::date,
     (CASE WHEN gs <= 200 THEN NULL WHEN gs <= 229 THEN $4 WHEN gs <= 2229 THEN $4 ELSE NULL END)::date,
     (CASE WHEN gs <= 200 THEN $4 WHEN gs <= 229 THEN $4 ELSE NULL END)::date,
     (CASE WHEN gs > 2229 AND gs <= 2300 THEN $4 ELSE NULL END)::date
   FROM generate_series(1,2500) gs`,
  [pid, zone, day(-30), day(-20)],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const admin = await login('admin@hbg.com');
const api = async (token, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, total: Number(r.headers.get('x-total-count')), data: await r.json().catch(() => null) };
};

await check('200 DRAFT-legacy không giao official 29 APPROVED; conflict 200', async () => {
  const s = await api(pm, 'GET', `/api/shop-drawings/summary?project_id=${pid}`);
  assert.equal(s.status, 200, `summary: got ${s.status}`);
  assert.equal(s.data.total, 2500, `total phải 2500, got ${s.data.total}`);
  assert.equal(s.data.approved, 29, `approved official phải 29, got ${s.data.approved}`);
  assert.equal(s.data.review_pending, 2000, `review phải 2000, got ${s.data.review_pending}`);
  assert.equal(s.data.conflict, 200, `conflict phải 200, got ${s.data.conflict}`);
  const oracle = Number((await owner.query(
    `SELECT count(*)::int n FROM shop_drawings WHERE project_id = $1 AND status = 'APPROVED'`, [pid])).rows[0].n);
  assert.equal(oracle, 29, 'SQL official APPROVED phải 29');
});
await check('2500 summary, limit20 → 20 dòng; filter/sort oracle đúng', async () => {
  const p = await api(pm, 'GET', `/api/shop-drawings?project_id=${pid}&limit=20&offset=0`);
  assert.equal(p.status, 200);
  assert.equal(p.total, 2500, `total phải 2500, got ${p.total}`);
  assert.equal(p.data.length, 20, `phải 20 dòng, got ${p.data.length}`);
  const f = await api(pm, 'GET', `/api/shop-drawings?project_id=${pid}&status=APPROVED&limit=100`);
  assert.equal(f.total, 29, `filter APPROVED phải 29, got ${f.total}`);
  assert.ok(f.data.every((r) => r.status === 'APPROVED'), 'filter lọt status khác');
  const q = await api(pm, 'GET', `/api/shop-drawings?project_id=${pid}&search=${tag}-0001&limit=100`);
  const qo = Number((await owner.query('SELECT count(*)::int n FROM shop_drawings WHERE project_id = $1 AND drawing_code ILIKE $2', [pid, `${tag}-0001%`])).rows[0].n);
  assert.equal(q.total, qo, `search phải ${qo}, got ${q.total}`);
  const srt = await api(pm, 'GET', `/api/shop-drawings?project_id=${pid}&sort=planned_submit_date:asc&limit=5`);
  const dates = srt.data.map((r) => r.planned_submit_date);
  assert.deepEqual(dates, [...dates].sort(), 'sort asc phải đúng');
});
await check('chain 2: approveLevel từng nấc, legacy bị 422', async () => {
  const ch = await api(admin, 'POST', '/api/approval-chains', { resource_type: 'shop_drawing', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'ADMIN' }] });
  assert.ok([200, 201].includes(ch.status), `tạo chain: got ${ch.status} ${JSON.stringify(ch.data).slice(0, 160)}`);
  const d = await api(pm, 'POST', '/api/shop-drawings', { project_id: pid, zone_id: zone, drawing_code: `${tag}-CHAIN` });
  assert.ok([200, 201].includes(d.status), `tạo drawing: got ${d.status}`);
  const id = d.data.id;
  const sub = await api(pm, 'POST', `/api/shop-drawings/${id}/transition`, { to_status: 'SUBMITTED' });
  assert.ok([200, 201].includes(sub.status), `submit: got ${sub.status} ${JSON.stringify(sub.data).slice(0, 160)}`);
  const l1 = await api(pm, 'POST', `/api/shop-drawings/${id}/approve-level`, { level: 1, response: 'P', comment: 'T32 L1' });
  assert.equal(l1.status, 200, `L1: got ${l1.status} ${JSON.stringify(l1.data).slice(0, 200)}`);
  const cur = await api(pm, 'GET', `/api/shop-drawings/${id}`);
  assert.notEqual(cur.data.status, 'APPROVED', 'mới L1 chưa APPROVED');
  const legacy = await api(admin, 'POST', `/api/shop-drawings/${id}/transition`, { to_status: 'APPROVED' });
  assert.equal(legacy.status, 422, `legacy bypass phải 422, got ${legacy.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't32-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel shop VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
