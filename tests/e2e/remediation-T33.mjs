// T33 — procurement v2 workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T33 -- node tests/e2e/remediation-T33.mjs
//
// B16: màn "Vật tư" cũ (màn Vật tư cũ, `/api/materials`) đã nghỉ hưu ở Pha 9.
// Bài này giữ nguyên bất biến cốt lõi trên màn v2 `Procurement.jsx`
// (`/hq/procurement`, `/api/projects/:id/procurement`):
//   - KPI đọc từ summary server, không tự gộp ở client;
//   - số đếm khớp oracle SQL độc lập (mở MR, PO quá hạn, dòng tồn);
//   - giá trị chưa biết hiện kèm lý do, không hiện 0;
//   - phân trang/filter/search server;
//   - chặn nhận vượt khối lượng PO.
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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/Procurement.jsx'), 'utf8');

check('KPI từ summary server; giá trị chưa biết kèm lý do', () => {
  assert.ok(ui.includes('procurement.summary(projectId)'), 'KPI phải từ summary server');
  for (const k of ['proc-open-mr', 'proc-overdue-po', 'proc-po-value', 'proc-stock-lines']) {
    assert.ok(ui.includes(k), `thiếu KPI ${k}`);
  }
  assert.ok(ui.includes('summary.lead_time.avg_days == null') && ui.includes("t('proc.lead_time_none')"),
    'lead time chưa đo được phải hiện lý do, không hiện 0');
  assert.ok(ui.includes('proc-lead-time-lines') && ui.includes('measured: summary.lead_time.measured_lines')
    && ui.includes('pending: summary.lead_time.pending_lines'), 'thiếu số dòng đã đo/đang chờ');
  assert.ok(ui.includes('proc-data-quality'), 'thiếu cảnh báo chất lượng dữ liệu');
  assert.ok(!ui.includes('byCat'), 'B16: chart theo đầu tên của màn legacy không còn');
  // B16: bỏ các khẳng định chỉ có nghĩa với màn legacy đã xoá:
  //   - `mat-kpi-*`, `mat-status-chart`/`by_status`: v2 không có chart status;
  //     summary trả counts theo trạng thái MR/PO/GRN dưới dạng object.
  //   - `/hq/data/tables/materials`: màn v2 không có link Data đó.
  //   - `mat-advance-modal`/`mat-advance-cancel` + `progress_pct == null`/
  //     `unknown_progress_reason`: v2 không có % tiến độ vật tư; phần modal
  //     chuyển sang `remediation-T09`.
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
const tag = `T33-${nonce.slice(0, 6).toUpperCase()}`;
// 601 MR: 100 DRAFT + 100 SUBMITTED + 100 APPROVED + 100 REJECTED + 100 ORDERED
//        + 50 CLOSED + 51 CANCELLED. MR mở (DRAFT/SUBMITTED/APPROVED) = 300.
await owner.query(
  `INSERT INTO material_requests (tenant_id, project_id, code, status, priority, need_date, created_by)
   SELECT $1,$2,$3 || '-' || lpad(gs::text,4,'0'),
     (CASE WHEN gs <= 100 THEN 'DRAFT' WHEN gs <= 200 THEN 'SUBMITTED' WHEN gs <= 300 THEN 'APPROVED'
           WHEN gs <= 400 THEN 'REJECTED' WHEN gs <= 500 THEN 'ORDERED'
           WHEN gs <= 550 THEN 'CLOSED' ELSE 'CANCELLED' END)::text,
     'NORMAL', $4::date, $5
   FROM generate_series(1,601) gs`,
  [tenant1, pid, tag, day(7), adminId],
);
const warehouse = (await owner.query(
  'INSERT INTO warehouses (tenant_id, project_id, code, name_vi) VALUES ($1,$2,$3,$4) RETURNING id',
  [tenant1, pid, `WH-${tag}`, 'Kho T33'],
)).rows[0].id;
const vendor = (await owner.query(
  "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1,$2,$3,'ACTIVE') RETURNING id",
  [tenant1, `V-${tag}`, 'NCC T33'],
)).rows[0].id;
// PO quá hạn (ISSUED, expected_date đã qua) + 1 dòng chưa nhận ⇒ lead time chưa đo được.
const po = (await owner.query(
  `INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
   VALUES ($1,$2,$3,$4,$5,$6,'ISSUED',$7) RETURNING id`,
  [tenant1, pid, vendor, `PO-${tag}`, day(-10), day(-2), adminId],
)).rows[0].id;
const poLine = (await owner.query(
  `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, unit, qty, unit_price)
   VALUES ($1,$2,'THEP-T33','Thép T33','kg',10,5) RETURNING id`,
  [tenant1, po],
)).rows[0].id;
// Một giao dịch tồn kho ⇒ stock_lines = 1 (view stock_balances cộng qty_delta).
await owner.query(
  `INSERT INTO inventory_transactions (tenant_id, project_id, warehouse_id, material_code, name_vi, unit, txn_type, qty_delta, created_by)
   VALUES ($1,$2,$3,'THEP-T33','Thép T33','kg','ADJUSTMENT',5,$4)`,
  [tenant1, pid, warehouse, adminId],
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

await check('summary khớp oracle SQL: MR mở, PO quá hạn, dòng tồn, lead time chưa đo', async () => {
  const s = await api(admin, 'GET', `/api/projects/${pid}/procurement/summary`);
  assert.equal(s.status, 200, `summary: got ${s.status}`);
  assert.equal(s.data.open_material_requests, 300, `MR mở phải 300, got ${s.data.open_material_requests}`);
  const mrOracle = Object.fromEntries((await owner.query(
    'SELECT status, count(*)::int n FROM material_requests WHERE project_id = $1 GROUP BY status', [pid],
  )).rows.map((r) => [r.status, r.n]));
  assert.equal(s.data.material_requests.APPROVED, mrOracle.APPROVED, `APPROVED phải ${mrOracle.APPROVED}`);
  assert.equal(s.data.material_requests.DRAFT, mrOracle.DRAFT, `DRAFT phải ${mrOracle.DRAFT}`);
  assert.equal(s.data.overdue_purchase_orders, 1, `PO quá hạn phải 1, got ${s.data.overdue_purchase_orders}`);
  assert.equal(s.data.stock_lines, 1, `dòng tồn phải 1, got ${s.data.stock_lines}`);
  assert.equal(s.data.lead_time.avg_days, null, `chưa có biên nhận ⇒ avg_days phải null, got ${s.data.lead_time.avg_days}`);
  assert.equal(s.data.lead_time.pending_lines, 1, `phải 1 dòng đang chờ, got ${s.data.lead_time.pending_lines}`);
  const overdue = s.data.data_quality.find((row) => row.code === 'PO_OVERDUE');
  assert.equal(overdue?.count, 1, `data_quality phải nêu PO_OVERDUE (1), got ${JSON.stringify(s.data.data_quality)}`);
});

await check('paging 20 + filter/search khớp oracle SQL', async () => {
  const p = await api(admin, 'GET', `/api/projects/${pid}/procurement/material-requests?limit=20&offset=0`);
  assert.equal(p.status, 200, `list MR: got ${p.status}`);
  assert.equal(p.total, 601, `total phải 601, got ${p.total}`);
  assert.equal(p.data.length, 20, `phải 20 dòng, got ${p.data.length}`);
  const f = await api(admin, 'GET', `/api/projects/${pid}/procurement/material-requests?status=APPROVED&limit=100`);
  assert.equal(f.total, 100, `filter APPROVED phải 100, got ${f.total}`);
  assert.ok(f.data.every((r) => r.status === 'APPROVED'), 'filter lọt status khác');
  const q = await api(admin, 'GET', `/api/projects/${pid}/procurement/material-requests?search=${tag}-0001&limit=100`);
  const qo = Number((await owner.query('SELECT count(*)::int n FROM material_requests WHERE project_id = $1 AND code ILIKE $2', [pid, `${tag}-0001%`])).rows[0].n);
  assert.equal(q.total, qo, `search phải ${qo}, got ${q.total}`);
});

await check('nhận vượt khối lượng PO bị chặn (OVER_RECEIPT)', async () => {
  const r = await api(admin, 'POST', `/api/purchase-orders/${po}/goods-receipts`, {
    code: `GRN-${tag}-OVER`, warehouse_id: warehouse, lines: [{ purchase_order_line_id: poLine, qty_received: 11 }],
  });
  assert.equal(r.status, 422, `phải 422, got ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  assert.equal(r.data?.code, 'OVER_RECEIPT', `mã lỗi phải OVER_RECEIPT, got ${r.data?.code}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't33-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel procurement VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
