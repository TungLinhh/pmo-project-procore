import '../tools/require-test-target.mjs';
// S-curves E2E (SRS FR-1.7): KH vs TT lũy kế 4 trụ cột từ dates thật.
// Env-driven, tự dọn rác.
import { psqlQuery, apiBase } from '../tools/env.mjs';
import { cleanupProjectsOnExit } from './lib-cleanup.mjs';

const BASE = apiBase();
let pass = 0, fail = 0;
const ok = (name, detail) => { pass++; console.log(`  PASS — ${name}: ${detail}`); };
const ng = (name, detail) => { fail++; console.log(`  FAIL — ${name}: ${detail}`); };


// Dọn dự án thử nghiệm nếu bài dừng giữa chừng — xem `lib-cleanup.mjs`.
cleanupProjectsOnExit(['SC-%', 'SC-MSB-%', 'SCURVE-%'], { label: 's-curves' });
async function api(token, path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { ...opts, headers });
  const t = await r.text();
  let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const exec = (sql) => psqlQuery(sql);
const mono = (a) => Array.isArray(a) && a.every((v, i) => i === 0 || v >= a[i - 1]);

const login = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
const T = login.data?.token;
if (!T) { console.log('NO TOKEN'); process.exit(1); }
ok('login', 'admin@hbg.com');

const code = `SCURVE-${Date.now()}`;
const proj = await api(T, '/api/projects', { method: 'POST', body: JSON.stringify({ code, name_vi: 'S-curve test' }) });
const PID = proj.data?.id;
if (!PID) { ng('create project', JSON.stringify(proj.data).slice(0, 120)); process.exit(1); }
ok('create project', `id=${PID}`);

const zone = await api(T, `/api/projects/${PID}/zones`, { method: 'POST', body: JSON.stringify({ code: 'Z1' }) });
const ZID = zone.data?.id || Number(exec(`SELECT id FROM zones WHERE project_id = ${PID} AND code = 'Z1'`));
const stamp = Date.now();
try {
  // Shop: 2 hồ sơ v2 (KH 09-01/09-08, TT 1 cái 09-03). `collectSCurves` đọc
  // `submitted_at` (KH) và `approved_at` (TT) của `submittals` khi dự án có dòng v2
  // (`backend/src/lib/s-curves.js:57-62`).
  for (const [i, planned, actual] of [[1, '2026-09-01', '2026-09-03'], [2, '2026-09-08', null]]) {
    const sd = await api(T, `/api/projects/${PID}/submittals`, {
      method: 'POST', body: JSON.stringify({ code: `SC-${stamp}-${i}`, type: 'SHOP_DRAWING', zone_id: ZID }),
    });
    if (!sd.data?.id) { ng('create submittal', JSON.stringify(sd.data).slice(0, 120)); continue; }
    exec(`UPDATE submittals SET submitted_at = '${planned}'${actual ? `, approved_at = '${actual}'` : ''} WHERE id = ${sd.data.id}`);
  }
  // Vật tư: PO 10 × 100 và GRN nhận 4 ⇒ đường KH 1000, TT 400 (VND). Đây là
  // nguồn material v2 (`backend/src/lib/s-curves.js:64-80`); trước đây bài seed
  // `material_submittals` qua route đã nghỉ hưu.
  const tenantId = Number(exec(`SELECT tenant_id FROM projects WHERE id = ${PID}`));
  const adminId = Number(exec("SELECT id FROM users WHERE email = 'admin@hbg.com'"));
  // psql in kèm command tag ("INSERT 0 1") sau RETURNING khi không có -q ⇒ lấy dòng đầu.
  const execId = (sql) => Number(String(exec(sql)).split('\n')[0]);
  const vendorId = execId(`INSERT INTO vendors (tenant_id, code, name) VALUES (${tenantId}, 'SC-VENDOR-${stamp}', 'NCC S-curve') RETURNING id`);
  const whId = execId(`INSERT INTO warehouses (tenant_id, project_id, code, name_vi) VALUES (${tenantId}, ${PID}, 'SC-WH-${stamp}', 'Kho S-curve') RETURNING id`);
  const poId = execId(`INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, created_by)
    VALUES (${tenantId}, ${PID}, ${vendorId}, 'SC-PO-${stamp}', '2026-09-02', ${adminId}) RETURNING id`);
  const polId = execId(`INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, qty, unit_price)
    VALUES (${tenantId}, ${poId}, 'SC-MAT-${stamp}', 'Vật tư S-curve', 10, 100) RETURNING id`);
  const grnId = execId(`INSERT INTO goods_receipts (tenant_id, project_id, purchase_order_id, warehouse_id, code, received_date, status, created_by)
    VALUES (${tenantId}, ${PID}, ${poId}, ${whId}, 'SC-GRN-${stamp}', '2026-09-05', 'POSTED', ${adminId}) RETURNING id`);
  exec(`INSERT INTO goods_receipt_lines (tenant_id, goods_receipt_id, purchase_order_line_id, qty_received)
    VALUES (${tenantId}, ${grnId}, ${polId}, 4)`);
  // Schedule: 2 items (KH 09-10/09-17, TT 1 cái 09-12).
  exec(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, ordinal, name_vi, progress_pct, status, plan_end_date, actual_end_date) VALUES (${PID}, ${ZID}, 'seed', 1, 'A', 1, 'DONE', '2026-09-10', '2026-09-12'), (${PID}, ${ZID}, 'seed', 2, 'B', 0.2, 'IN_PROGRESS', '2026-09-17', NULL)`);
  // Payment: 2 khoản (đáo hạn 09-15/09-22 500k/700k, trả 1 khoản 09-16).
  exec(`INSERT INTO payments (project_id, contract_no, invoice_no, amount, paid_amount, due_date, paid_at, status) VALUES (${PID}, 'C1', 'I1', 500000, 500000, '2026-09-15', '2026-09-16 10:00:00', 'PAID'), (${PID}, 'C1', 'I2', 700000, 0, '2026-09-22', NULL, 'DRAFT')`);
  ok('seed', 'submittals v2 + PO/GRN + schedule + payment dates');

  const r = await api(T, `/api/projects/${PID}/s-curves`);
  if (r.status !== 200) { ng('GET s-curves', `status=${r.status}`); }
  else {
    const d = r.data;
    for (const p of ['shop', 'material', 'construction', 'payment']) {
      const c = d[p];
      const shape = c && Array.isArray(c.planned?.labels) && Array.isArray(c.actual?.values);
      (shape ? ok : ng)(`${p} shape`, `KH=${c?.planned?.values?.length ?? '?'} TT=${c?.actual?.values?.length ?? '?'}`);
    }
    (d.unit?.payment === 'VND' ? ok : ng)('payment unit VND', d.unit?.payment);
    const sp = d.shop.planned.values, sa = d.shop.actual.values;
    (sp[sp.length - 1] === 2 && sa[sa.length - 1] === 1 && mono(sp) && mono(sa) ? ok : ng)('shop cumulative', `KH=${JSON.stringify(sp)} TT=${JSON.stringify(sa)}`);
    const pp = d.payment.planned.values;
    (pp[pp.length - 1] === 1200000 ? ok : ng)('payment cumulative VND', JSON.stringify(pp));
    const mp = d.material.planned.values, ma = d.material.actual.values;
    (mp[mp.length - 1] === 1000 && ma[ma.length - 1] === 400 ? ok : ng)('material cumulative VND (PO 1000, nhận 400)', `KH=${JSON.stringify(mp)} TT=${JSON.stringify(ma)}`);
  }
  // Project trống → curves rỗng (UI tự ẩn), vẫn 200.
  const empty = await api(T, '/api/projects/1/s-curves');
  (empty.status === 200 ? ok : ng)('real project 200', `status=${empty.status}`);
} finally {
  // Bảng con v2 trước (FK), rồi tới bảng legacy và dự án.
  exec(`DELETE FROM goods_receipt_lines WHERE goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id = ${PID})`);
  exec(`DELETE FROM goods_receipts WHERE project_id = ${PID}`);
  exec(`DELETE FROM purchase_order_lines WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id = ${PID})`);
  exec(`DELETE FROM purchase_orders WHERE project_id = ${PID}`);
  exec(`DELETE FROM warehouses WHERE project_id = ${PID}`);
  exec(`DELETE FROM vendors WHERE code LIKE 'SC-VENDOR-%'`);
  exec(`DELETE FROM submittals WHERE project_id = ${PID}`);
  exec(`DELETE FROM payments WHERE project_id = ${PID}`);
  exec(`DELETE FROM construction_schedule_items WHERE project_id = ${PID}`);
  exec(`DELETE FROM shop_drawings WHERE project_id = ${PID}`);
  exec(`DELETE FROM zones WHERE project_id = ${PID}`);
  exec(`DELETE FROM projects WHERE id = ${PID}`);
  ok('cleanup', `project ${PID} removed`);
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nALL PASS');
process.exit(fail ? 1 : 0);
