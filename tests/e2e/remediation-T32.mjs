// T32 — submittals v2 workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T32 -- node tests/e2e/remediation-T32.mjs
//
// B16: màn "Bản vẽ shop" cũ (màn Bản vẽ shop cũ, `/api/shop-drawings`) đã nghỉ hưu ở
// Pha 9. Bài này giữ nguyên bất biến cốt lõi và đo trên màn v2 `Submittals.jsx`
// (`/hq/submittals`, `/api/projects/:id/submittals`):
//   - danh sách lấy dữ liệu + tổng từ server, phân trang server, không cắt client;
//   - chi tiết giữ lịch sử bản sửa và lượt duyệt;
//   - đếm/filter/search khớp oracle SQL độc lập;
//   - chuỗi duyệt nhiều cấp: không nhảy cấp, cấp 1 xong chưa APPROVED.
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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/Submittals.jsx'), 'utf8');

check('danh sách phân trang server, chi tiết giữ lịch sử', () => {
  assert.ok(ui.includes('submittals.list(projectId'), 'danh sách phải gọi API server');
  assert.ok(ui.includes('limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE'), 'phân trang phải gửi limit/offset lên server');
  assert.ok(!ui.includes('usePagination'), 'không được cắt trang ở client');
  assert.ok(ui.includes('result.total'), 'tổng phải đọc từ server (withTotal)');
  assert.ok(ui.includes('detail.revisions') && ui.includes('detail.reviews'), 'chi tiết phải giữ lịch sử bản sửa + lượt duyệt');
  assert.ok(ui.includes('ApprovalTrail'), 'chi tiết phải hiện vết duyệt nhiều cấp');
  // B16: bỏ các khẳng định chỉ có nghĩa với màn legacy đã xoá:
  //   - `shop-kpi-*`/`/shop-drawings/summary`: v2 không có endpoint summary riêng;
  //     tổng và bộ lọc nằm ngay trên list (withTotal).
  //   - `shop-status-donut`, `shop-conflict-note`, badge conflict: v2 không vẽ
  //     donut/badge xung đột; trạng thái suy từ lượt duyệt của bản sửa hiện tại.
  //   - `asBuiltTarget`/`shopApi.asBuilt`, cột `bql_l*`: v2 dùng revision +
  //     review + transmittal, không còn cột BQL hay nút as-built riêng.
  //   - `approval_date || item.status === 'APPROVED'`: không còn cột ngày legacy.
});

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id=$1 AND email='admin@hbg.com'", [tenant1])).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const tag = `T32-${nonce.slice(0, 6).toUpperCase()}`;
// 2500 = 200 DRAFT + 29 APPROVED + 1000 SUBMITTED + 1000 REVIEWING + 271 DRAFT.
await owner.query(
  `INSERT INTO submittals (tenant_id, project_id, type, code, title_vi, status, created_by)
   SELECT $1,$2,'SHOP_DRAWING', $3 || '-' || lpad(gs::text,4,'0'), 'T32 ' || gs,
     (CASE WHEN gs <= 200 THEN 'DRAFT' WHEN gs <= 229 THEN 'APPROVED'
           WHEN gs <= 1229 THEN 'SUBMITTED' WHEN gs <= 2229 THEN 'REVIEWING'
           ELSE 'DRAFT' END)::text,
     $4
   FROM generate_series(1,2500) gs`,
  [tenant1, pid, tag, adminId],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const api = async (token, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, total: Number(r.headers.get('x-total-count')), data: await r.json().catch(() => null) };
};

await check('2500 bản ghi: total server, limit 20 → 20 dòng, trang kế không trùng', async () => {
  const p = await api(admin, 'GET', `/api/projects/${pid}/submittals?limit=20&offset=0`);
  assert.equal(p.status, 200, `list: got ${p.status}`);
  assert.equal(p.total, 2500, `total phải 2500, got ${p.total}`);
  assert.equal(p.data.length, 20, `phải 20 dòng, got ${p.data.length}`);
  const p2 = await api(admin, 'GET', `/api/projects/${pid}/submittals?limit=20&offset=20`);
  assert.equal(p2.total, 2500, `trang 2 total phải 2500, got ${p2.total}`);
  const ids1 = new Set(p.data.map((r) => r.id));
  assert.ok(p2.data.every((r) => !ids1.has(r.id)), 'trang 2 trùng dòng trang 1');
  const ids = [...p.data, ...p2.data].map((r) => r.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => b - a), 'thứ tự server phải giảm dần theo id');
});

await check('filter status và search khớp oracle SQL', async () => {
  const f = await api(admin, 'GET', `/api/projects/${pid}/submittals?status=APPROVED&limit=100`);
  assert.equal(f.total, 29, `filter APPROVED phải 29, got ${f.total}`);
  assert.ok(f.data.every((r) => r.status === 'APPROVED'), 'filter lọt status khác');
  const q = await api(admin, 'GET', `/api/projects/${pid}/submittals?search=${tag}-0001&limit=100`);
  const qo = Number((await owner.query('SELECT count(*)::int n FROM submittals WHERE project_id = $1 AND code ILIKE $2', [pid, `${tag}-0001%`])).rows[0].n);
  assert.equal(q.total, qo, `search phải ${qo}, got ${q.total}`);
  assert.ok(q.data.every((r) => r.code.startsWith(`${tag}-0001`)), 'search trả mã ngoài mẫu');
  const draft = await api(admin, 'GET', `/api/projects/${pid}/submittals?status=DRAFT&limit=100`);
  const draftOracle = Number((await owner.query("SELECT count(*)::int n FROM submittals WHERE project_id = $1 AND status = 'DRAFT'", [pid])).rows[0].n);
  assert.equal(draft.total, draftOracle, `DRAFT phải ${draftOracle}, got ${draft.total}`);
});

await check('chain 2 cấp: không nhảy cấp, cấp 1 xong chưa APPROVED', async () => {
  await owner.query("UPDATE tenants SET plan = 'enterprise' WHERE id = $1", [tenant1]);
  const ch = await api(admin, 'POST', '/api/approval-chains', { resource_type: 'submittal', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'ADMIN' }] });
  assert.ok([200, 201].includes(ch.status), `tạo chain: got ${ch.status} ${JSON.stringify(ch.data).slice(0, 160)}`);
  const d = await api(admin, 'POST', `/api/projects/${pid}/submittals`, { type: 'SHOP_DRAWING', code: `${tag}-CHAIN`, required_levels: 2 });
  assert.ok([200, 201].includes(d.status), `tạo submittal: got ${d.status} ${JSON.stringify(d.data).slice(0, 160)}`);
  const id = d.data.id;
  const rev = await api(admin, 'POST', `/api/submittals/${id}/revisions`, { note: 'T32 bản 1' });
  assert.equal(rev.status, 201, `tạo bản sửa: got ${rev.status}`);
  const jump = await api(admin, 'POST', `/api/submittals/${id}/reviews`, { level: 2, result: 'APPROVED' });
  assert.equal(jump.status, 422, `nhảy cấp phải 422, got ${jump.status}`);
  assert.equal(jump.data?.code, 'APPROVAL_LEVEL_OUT_OF_ORDER', `mã lỗi phải APPROVAL_LEVEL_OUT_OF_ORDER, got ${jump.data?.code}`);
  const l1 = await api(admin, 'POST', `/api/submittals/${id}/reviews`, { level: 1, result: 'APPROVED', comment: 'T32 L1' });
  assert.equal(l1.status, 201, `L1: got ${l1.status} ${JSON.stringify(l1.data).slice(0, 200)}`);
  const cur = await api(admin, 'GET', `/api/submittals/${id}`);
  assert.notEqual(cur.data.status, 'APPROVED', 'mới cấp 1 chưa được APPROVED');
  assert.equal(cur.data.approval?.current_level, 2, `phải chờ cấp 2, got ${cur.data.approval?.current_level}`);
  const l2 = await api(admin, 'POST', `/api/submittals/${id}/reviews`, { level: 2, result: 'APPROVED', comment: 'T32 L2' });
  assert.equal(l2.status, 201, `L2: got ${l2.status} ${JSON.stringify(l2.data).slice(0, 200)}`);
  const done = await api(admin, 'GET', `/api/submittals/${id}`);
  assert.equal(done.data.status, 'APPROVED', `đủ cấp phải APPROVED, got ${done.data.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't32-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel submittals VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
