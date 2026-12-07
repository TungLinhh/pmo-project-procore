// T09 — UI nhập PO/nghiệm thu (v2). Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T09 -- node tests/e2e/remediation-T09.mjs
//
// B16: màn "Vật tư" cũ (màn Vật tư cũ) đã nghỉ hưu ở Pha 9. Bài này giữ nguyên
// bất biến cốt lõi trên `Procurement.jsx` + API v2:
//   - mã chứng từ do người dùng nhập, KHÔNG suy từ mã vật tư;
//   - form mở trước khi POST, trường bắt buộc được kiểm, huỷ thì không POST;
//   - nhập tay được lưu đúng nguyên văn xuống DB.
// Khẳng định "không có PASS mặc định" bị bỏ: GRN v2 ghi số lượng nhận/từ chối,
// không có trường acceptance PASS/FAIL để mặc định.
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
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
const src = readFileSync(join(ROOT, 'frontend/src/hq/Procurement.jsx'), 'utf8');

await check('mã PO/GRN không suy từ mã vật tư', () => {
  assert.ok(!/PO-\$\{[^}]*material_code/.test(src), 'PO không được suy từ material_code');
  assert.ok(!/GRN-\$\{[^}]*material_code/.test(src), 'GRN không được suy từ material_code');
  // v2 có gợi ý mã theo timestamp (`PO-${Date.now()...}`) nhưng người dùng sửa
  // được qua ô `proc-po-code`/`proc-grn-code`; đó là gợi ý, không phải dữ liệu vật tư.
  assert.ok(src.includes('data-testid="proc-po-code"') && src.includes('data-testid="proc-grn-code"'),
    'mã chứng từ phải là ô nhập tay');
});

await check('form mở trước POST, trường bắt buộc + huỷ không POST', () => {
  assert.ok(/async function openGrn[\s\S]{0,1600}setGrnTarget\(detail\)/.test(src), 'nhận hàng phải mở form GRN trước');
  assert.ok(/function submitGrn[\s\S]{0,900}createGoodsReceipt/.test(src), 'submit GRN mới POST');
  assert.ok(/if \(!grnForm\.warehouse_id\)[\s\S]{0,80}return/.test(src), 'thiếu kho phải chặn POST');
  assert.ok(/if \(!lines\.length\)[\s\S]{0,80}return/.test(src), 'không có dòng hàng phải chặn POST');
  assert.ok(src.includes('onClick={() => setGrnTarget(null)}'), 'huỷ phải đóng form, không POST');
  // PO: form mở với dữ liệu trống (chưa chọn NCC, chưa có dòng), không tự điền sẵn.
  assert.ok(/const emptyPo = \(\) => \(\{[\s\S]{0,200}vendor_id: ''/.test(src), 'form PO phải trống NCC');
  assert.ok(/const emptyPo = \(\) => \(\{[\s\S]{0,260}lines: \[\]/.test(src), 'form PO phải trống dòng');
  assert.ok(/if \(!poForm\.vendor_id\)[\s\S]{0,80}return/.test(src), 'thiếu NCC phải chặn POST PO');
  assert.ok(/if \(!poForm\.lines\.length\)[\s\S]{0,80}return/.test(src), 'thiếu dòng phải chặn POST PO');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const vendor = (await owner.query(
  "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1,$2,$3,'ACTIVE') RETURNING id",
  [tenant1, `V-T09-${nonce.slice(0, 6)}`, 'NCC T09'],
)).rows[0].id;
const warehouse = (await owner.query(
  'INSERT INTO warehouses (tenant_id, project_id, code, name_vi) VALUES ($1,$2,$3,$4) RETURNING id',
  [tenant1, pid, `WH-T09-${nonce.slice(0, 6)}`, 'Kho T09'],
)).rows[0].id;

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const api = async (method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
};

const mrCode = `MR-T09-${nonce.slice(0, 6)}`;
const mr = await api('POST', `/api/projects/${pid}/procurement/material-requests`, {
  code: mrCode, need_date: '2026-12-20',
  lines: [{ material_code: 'T09-MAT', name_vi: 'Vật tư T09', unit: 'cái', qty: 10 }],
});
assert.equal(mr.status, 201, `tạo MR: got ${mr.status} ${JSON.stringify(mr.data).slice(0, 160)}`);
assert.equal((await api('POST', `/api/material-requests/${mr.data.id}/submit`)).status, 200, 'trình MR');
assert.equal((await api('POST', `/api/material-requests/${mr.data.id}/approve`)).status, 200, 'duyệt MR');

await check('PO tay PO-SYN-001 persist đúng input', async () => {
  const po = await api('POST', `/api/projects/${pid}/procurement/purchase-orders`, {
    code: 'PO-SYN-001', vendor_id: vendor, material_request_id: mr.data.id,
    order_date: '2026-12-01', expected_date: '2026-12-15',
    lines: [{ material_request_line_id: mr.data.lines[0].id, material_code: 'T09-MAT', name_vi: 'Vật tư T09', unit: 'cái', qty: 10, unit_price: 7 }],
  });
  assert.equal(po.status, 201, `got ${po.status}: ${JSON.stringify(po.data).slice(0, 160)}`);
  const row = (await owner.query('SELECT code FROM purchase_orders WHERE id = $1', [po.data.id])).rows[0];
  assert.equal(row.code, 'PO-SYN-001', `không đúng input: ${row.code}`);
  assert.ok(!String(row.code).includes('T09-MAT'), 'PO không được suy từ material_code');
  globalThis.__t09po = po.data.id;
});

await check('GRN tay GRN-SYN-001 persist đúng input', async () => {
  const issue = await api('POST', `/api/purchase-orders/${globalThis.__t09po}/issue`);
  assert.equal(issue.status, 200, `phát hành PO: got ${issue.status} ${JSON.stringify(issue.data).slice(0, 160)}`);
  const detail = await api('GET', `/api/purchase-orders/${globalThis.__t09po}`);
  const line = detail.data.lines[0];
  const grn = await api('POST', `/api/purchase-orders/${globalThis.__t09po}/goods-receipts`, {
    code: 'GRN-SYN-001', warehouse_id: warehouse, lines: [{ purchase_order_line_id: line.id, qty_received: 4 }],
  });
  assert.equal(grn.status, 201, `got ${grn.status}: ${JSON.stringify(grn.data).slice(0, 160)}`);
  const row = (await owner.query('SELECT code FROM goods_receipts WHERE id = $1', [grn.data.id])).rows[0];
  assert.equal(row.code, 'GRN-SYN-001', `không đúng input: ${row.code}`);
  assert.ok(!String(row.code).includes('T09-MAT'), 'GRN không được suy từ material_code');
});
await owner.end();

await check('nhãn VI/EN đầy đủ', () => {
  const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
  const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');
  for (const k of ['proc.new_po', 'proc.code', 'proc.vendor', 'proc.mr', 'proc.order_date', 'proc.expected_date',
    'proc.new_grn', 'proc.warehouse', 'proc.received_date', 'proc.receive_now',
    'proc.vendor_required', 'proc.lines_required', 'proc.warehouse_required']) {
    assert.ok(vi.includes(`'${k}': '`) && !vi.includes(`'${k}': ''`), `VI thiếu ${k}`);
    assert.ok(en.includes(`'${k}': '`) && !en.includes(`'${k}': ''`), `EN thiếu ${k}`);
  }
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't09-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — click-modal pixel VI/EN (cần --ui serve build mới)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
