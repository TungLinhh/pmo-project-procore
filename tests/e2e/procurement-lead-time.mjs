import '../tools/require-test-target.mjs';
import pg from 'pg';
import { api, loginAs, auth, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

// BACKLOG B2: lead time thật PO → GRN (ngày nhận đủ), đo theo dòng PO và theo
// nhà cung cấp. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T96 -- node tests/e2e/procurement-lead-time.mjs
const tag = `LT-${Date.now()}`;
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const projectIds = `(SELECT id FROM projects WHERE code LIKE '${tag}%')`;
// Con trước cha. Đăng ký trên `exit` để chạy cả khi bài chết giữa chừng.
const cleanupRules = [
  ['goods_receipt_lines', `goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id IN ${projectIds})`],
  ['goods_receipts', `project_id IN ${projectIds}`],
  ['purchase_order_lines', `purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id IN ${projectIds})`],
  ['purchase_orders', `project_id IN ${projectIds}`],
  ['warehouses', `project_id IN ${projectIds}`],
  ['vendors', `code LIKE '${tag}%'`],
  ['project_members', `project_id IN ${projectIds}`],
  ['projects', `code LIKE '${tag}%'`],
];
cleanupRowsOnExit(cleanupRules, { label: 'procurement-lead-time' });

const q = async (sql, params = []) => (await db.query(sql, params)).rows;

async function createProject(token, suffix, name) {
  const res = await api('/api/projects', {
    method: 'POST', headers: auth(token), body: JSON.stringify({ code: `${tag}-${suffix}`, name_vi: name }),
  });
  if (res.status !== 201) throw new Error(`tạo dự án ${suffix} lỗi: ${res.status} ${JSON.stringify(res.data)}`);
  const tenantId = (await q('SELECT tenant_id FROM projects WHERE id = $1', [res.data.id]))[0].tenant_id;
  return { ...res.data, tenant_id: tenantId };
}

const seedVendor = async (tenantId, suffix, name) => (await q(
  "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING id",
  [tenantId, `${tag}-V-${suffix}`, name],
))[0].id;

const seedWarehouse = async (tenantId, projectId, userId, suffix) => (await q(
  "INSERT INTO warehouses (tenant_id, project_id, code, name_vi, type, created_by) VALUES ($1,$2,$3,$4,'SITE',$5) RETURNING id",
  [tenantId, projectId, `${tag}-WH-${suffix}`, `Kho ${suffix}`, userId],
))[0].id;

async function seedPo({ tenantId, projectId, vendorId, userId, code, orderDate, issuedAt, expectedDate, qtys }) {
  const poId = (await q(
    `INSERT INTO purchase_orders
       (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, issued_at, issued_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,'ISSUED',$7,$8,$8) RETURNING id`,
    [tenantId, projectId, vendorId, `${tag}-PO-${code}`, orderDate, expectedDate, `${issuedAt}T00:00:00Z`, userId],
  ))[0].id;
  const lineIds = [];
  for (const [index, qty] of qtys.entries()) {
    lineIds.push((await q(
      `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, unit, qty, unit_price)
       VALUES ($1,$2,$3,$4,'kg',$5,10) RETURNING id`,
      [tenantId, poId, `MAT-${code}-${index}`, `Vật tư ${code}-${index}`, qty],
    ))[0].id);
  }
  return { poId, lineIds };
}

async function seedGrn({ tenantId, projectId, poId, warehouseId, userId, code, status, receivedDate, lines }) {
  const grnId = (await q(
    `INSERT INTO goods_receipts
       (tenant_id, project_id, purchase_order_id, warehouse_id, code, received_date, status, posted_at, posted_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id`,
    [tenantId, projectId, poId, warehouseId, `${tag}-GRN-${code}`, receivedDate, status,
      status === 'POSTED' ? `${receivedDate}T00:00:00Z` : null, userId],
  ))[0].id;
  for (const line of lines) {
    await q(
      `INSERT INTO goods_receipt_lines (tenant_id, goods_receipt_id, purchase_order_line_id, qty_received)
       VALUES ($1,$2,$3,$4)`,
      [tenantId, grnId, line.poLineId, line.qty],
    );
  }
  return grnId;
}

const summaryOf = async (token, pid) => api(`/api/projects/${pid}/procurement/summary`, { headers: auth(token) });

try {
  const admin = await loginAs('admin@hbg.com');
  const adminId = (await q("SELECT id FROM users WHERE email = 'admin@hbg.com'"))[0].id;

  // ── P1: chưa có GRN → null; nháp/partial không đo; đủ mới đo = 5 ────────
  const p1 = await createProject(admin, 'SIMPLE', 'Lead time đơn giản');
  const t1 = p1.tenant_id;
  const v1 = await seedVendor(t1, 'S1', 'NCC đơn giản');
  const w1 = await seedWarehouse(t1, p1.id, adminId, 'S1');
  // expected_date - order_date = 2, cố ý khác lead time thật (5).
  const po1 = await seedPo({
    tenantId: t1, projectId: p1.id, vendorId: v1, userId: adminId, code: 'S1',
    orderDate: '2026-01-01', issuedAt: '2026-01-01', expectedDate: '2026-01-03', qtys: [100],
  });

  let s1 = (await summaryOf(admin, p1.id)).data;
  ok(s1?.lead_time?.avg_days === null, `chưa có GRN: avg_days === null (${JSON.stringify(s1?.lead_time)})`);
  ok(s1?.lead_time?.avg_days !== 0, 'chưa có GRN: avg_days không phải 0');
  ok(s1?.lead_time?.measured_lines === 0 && s1?.lead_time?.pending_lines === 1,
    `chưa có GRN: measured=0 pending=1 (${s1?.lead_time?.measured_lines}/${s1?.lead_time?.pending_lines})`);

  await seedGrn({
    tenantId: t1, projectId: p1.id, poId: po1.poId, warehouseId: w1, userId: adminId, code: 'S1-DRAFT',
    status: 'DRAFT', receivedDate: '2026-01-02', lines: [{ poLineId: po1.lineIds[0], qty: 100 }],
  });
  s1 = (await summaryOf(admin, p1.id)).data;
  ok(s1?.lead_time?.avg_days === null && s1?.lead_time?.pending_lines === 1,
    `GRN DRAFT không tính (avg=${s1?.lead_time?.avg_days} pending=${s1?.lead_time?.pending_lines})`);

  await seedGrn({
    tenantId: t1, projectId: p1.id, poId: po1.poId, warehouseId: w1, userId: adminId, code: 'S1-PART',
    status: 'POSTED', receivedDate: '2026-01-04', lines: [{ poLineId: po1.lineIds[0], qty: 40 }],
  });
  s1 = (await summaryOf(admin, p1.id)).data;
  ok(s1?.lead_time?.avg_days === null && s1?.lead_time?.pending_lines === 1,
    `nhận một phần: chưa đo, vẫn pending (avg=${s1?.lead_time?.avg_days} pending=${s1?.lead_time?.pending_lines})`);

  await seedGrn({
    tenantId: t1, projectId: p1.id, poId: po1.poId, warehouseId: w1, userId: adminId, code: 'S1-FULL',
    status: 'POSTED', receivedDate: '2026-01-06', lines: [{ poLineId: po1.lineIds[0], qty: 60 }],
  });
  s1 = (await summaryOf(admin, p1.id)).data;
  ok(s1?.lead_time?.avg_days === 5, `PO phát hành D, GRN POSTED D+5 nhận đủ: avg_days === 5 (${s1?.lead_time?.avg_days})`);
  ok(s1?.lead_time?.measured_lines === 1 && s1?.lead_time?.pending_lines === 0,
    `nhận đủ: measured=1 pending=0 (${s1?.lead_time?.measured_lines}/${s1?.lead_time?.pending_lines})`);

  // ── P2: nhiều dòng, nhiều nhà cung cấp, nháp/voiced, partial ────────────
  const p2 = await createProject(admin, 'MAIN', 'Lead time nhiều dòng');
  const t2 = p2.tenant_id;
  const vA = await seedVendor(t2, 'A', 'NCC A');
  const vB = await seedVendor(t2, 'B', 'NCC B');
  const w2 = await seedWarehouse(t2, p2.id, adminId, 'M1');

  // A: 5 ngày (40 ngày 04/01 + 60 ngày 06/01, phát hành 01/01).
  const poA = await seedPo({
    tenantId: t2, projectId: p2.id, vendorId: vA, userId: adminId, code: 'A',
    orderDate: '2026-01-01', issuedAt: '2026-01-01', expectedDate: '2026-01-02', qtys: [100],
  });
  await seedGrn({ tenantId: t2, projectId: p2.id, poId: poA.poId, warehouseId: w2, userId: adminId, code: 'A-1', status: 'POSTED', receivedDate: '2026-01-04', lines: [{ poLineId: poA.lineIds[0], qty: 40 }] });
  await seedGrn({ tenantId: t2, projectId: p2.id, poId: poA.poId, warehouseId: w2, userId: adminId, code: 'A-2', status: 'POSTED', receivedDate: '2026-01-06', lines: [{ poLineId: poA.lineIds[0], qty: 60 }] });

  // B: 9 ngày.
  const poB = await seedPo({
    tenantId: t2, projectId: p2.id, vendorId: vB, userId: adminId, code: 'B',
    orderDate: '2026-03-01', issuedAt: '2026-03-01', expectedDate: '2026-03-02', qtys: [50],
  });
  await seedGrn({ tenantId: t2, projectId: p2.id, poId: poB.poId, warehouseId: w2, userId: adminId, code: 'B-1', status: 'POSTED', receivedDate: '2026-03-10', lines: [{ poLineId: poB.lineIds[0], qty: 50 }] });

  // C: mới nhận một phần → pending.
  const poC = await seedPo({
    tenantId: t2, projectId: p2.id, vendorId: vA, userId: adminId, code: 'C',
    orderDate: '2026-02-01', issuedAt: '2026-02-01', expectedDate: '2026-02-02', qtys: [100],
  });
  await seedGrn({ tenantId: t2, projectId: p2.id, poId: poC.poId, warehouseId: w2, userId: adminId, code: 'C-1', status: 'POSTED', receivedDate: '2026-02-03', lines: [{ poLineId: poC.lineIds[0], qty: 40 }] });

  // D: chưa có GRN, quá expected_date → vẫn phải bắn PO_OVERDUE cũ.
  const poD = await seedPo({
    tenantId: t2, projectId: p2.id, vendorId: vA, userId: adminId, code: 'D',
    orderDate: '2019-12-01', issuedAt: '2019-12-01', expectedDate: '2020-01-01', qtys: [100],
  });

  // E: chỉ có GRN DRAFT → không đo.
  const poE = await seedPo({
    tenantId: t2, projectId: p2.id, vendorId: vA, userId: adminId, code: 'E',
    orderDate: '2026-02-01', issuedAt: '2026-02-01', expectedDate: '2026-02-02', qtys: [10],
  });
  await seedGrn({ tenantId: t2, projectId: p2.id, poId: poE.poId, warehouseId: w2, userId: adminId, code: 'E-1', status: 'DRAFT', receivedDate: '2026-02-05', lines: [{ poLineId: poE.lineIds[0], qty: 10 }] });

  // F: GRN POSTED rồi VOIDED → không đo (đọc trạng thái hiện tại).
  const poF = await seedPo({
    tenantId: t2, projectId: p2.id, vendorId: vA, userId: adminId, code: 'F',
    orderDate: '2026-02-01', issuedAt: '2026-02-01', expectedDate: '2026-02-02', qtys: [10],
  });
  const grnF = await seedGrn({ tenantId: t2, projectId: p2.id, poId: poF.poId, warehouseId: w2, userId: adminId, code: 'F-1', status: 'POSTED', receivedDate: '2026-02-05', lines: [{ poLineId: poF.lineIds[0], qty: 10 }] });
  await q("UPDATE goods_receipts SET status = 'VOIDED', voided_at = now() WHERE id = $1", [grnF]);

  // G: PO còn DRAFT (chưa phát hành) → không phải "đang chờ giao".
  const poG = (await q(
    `INSERT INTO purchase_orders
       (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
     VALUES ($1,$2,$3,$4,'2026-02-01','2026-02-02','DRAFT',$5) RETURNING id`,
    [t2, p2.id, vA, `${tag}-PO-G`, adminId],
  ))[0].id;
  await q(
    `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, unit, qty, unit_price)
     VALUES ($1,$2,'MAT-G-0','Vật tư G-0','kg',10,10)`,
    [t2, poG],
  );

  // H: PO đã CANCELLED → không bao giờ nhận, không được đếm là "đang chờ".
  const poH = (await q(
    `INSERT INTO purchase_orders
       (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
     VALUES ($1,$2,$3,$4,'2026-02-01','2026-02-02','CANCELLED',$5) RETURNING id`,
    [t2, p2.id, vA, `${tag}-PO-H`, adminId],
  ))[0].id;
  await q(
    `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, unit, qty, unit_price)
     VALUES ($1,$2,'MAT-H-0','Vật tư H-0','kg',10,10)`,
    [t2, poH],
  );

  const s2 = (await summaryOf(admin, p2.id)).data;
  // (5 + 9) / 2 = 7.
  ok(s2?.lead_time?.avg_days === 7, `trung bình nhiều dòng = 7 (${s2?.lead_time?.avg_days})`);
  ok(s2?.lead_time?.measured_lines === 2, `chỉ 2 dòng đo được (DRAFT/VOIDED/partial bị loại) (${s2?.lead_time?.measured_lines})`);
  ok(s2?.lead_time?.pending_lines === 4, `4 dòng đang chờ (C, D, E, F; PO DRAFT G và CANCELLED H không tính) (${s2?.lead_time?.pending_lines})`);
  const vendorA = (s2?.lead_time?.by_vendor || []).find((row) => row.vendor_id === vA);
  const vendorB = (s2?.lead_time?.by_vendor || []).find((row) => row.vendor_id === vB);
  ok(vendorA?.avg_days === 5 && vendorA?.lines === 1, `NCC A avg=5, 1 dòng (${JSON.stringify(vendorA)})`);
  ok(vendorB?.avg_days === 9 && vendorB?.lines === 1, `NCC B avg=9, 1 dòng (${JSON.stringify(vendorB)})`);
  ok(!(s2?.lead_time?.by_vendor || []).some((row) => row.vendor_id !== vA && row.vendor_id !== vB),
    `không có nhà cung cấp lạ trong by_vendor (${JSON.stringify(s2?.lead_time?.by_vendor)})`);
  ok((s2?.overdue_purchase_orders || 0) >= 1 && (s2?.data_quality || []).some((row) => row.code === 'PO_OVERDUE'),
    `PO_OVERDUE cũ vẫn bắn theo expected_date (overdue=${s2?.overdue_purchase_orders})`);

  // ── P3: dự án khác không lộ dòng ────────────────────────────────────────
  const p3 = await createProject(admin, 'OTHER', 'Lead time dự án khác');
  const t3 = p3.tenant_id;
  const vC = await seedVendor(t3, 'C', 'NCC C');
  const w3 = await seedWarehouse(t3, p3.id, adminId, 'O1');
  const po3 = await seedPo({
    tenantId: t3, projectId: p3.id, vendorId: vC, userId: adminId, code: 'O',
    orderDate: '2026-01-01', issuedAt: '2026-01-01', expectedDate: '2026-01-02', qtys: [10],
  });
  await seedGrn({ tenantId: t3, projectId: p3.id, poId: po3.poId, warehouseId: w3, userId: adminId, code: 'O-1', status: 'POSTED', receivedDate: '2026-01-03', lines: [{ poLineId: po3.lineIds[0], qty: 10 }] });

  const s3 = (await summaryOf(admin, p3.id)).data;
  ok(s3?.lead_time?.avg_days === 2 && s3?.lead_time?.measured_lines === 1, `dự án khác đo riêng = 2 (${s3?.lead_time?.avg_days})`);
  const s2Again = (await summaryOf(admin, p2.id)).data;
  ok(s2Again?.lead_time?.measured_lines === 2 && !(s2Again?.lead_time?.by_vendor || []).some((row) => row.vendor_id === vC),
    `dự án khác không lộ dòng vào summary P2 (measured=${s2Again?.lead_time?.measured_lines})`);

  // Đếm TOÀN CỤC sau khi dọn: chạy lại đúng câu SQL cleanupRowsOnExit đã đăng ký.
  await db.query(cleanupRules.map(([table, where]) => `DELETE FROM ${table} WHERE ${where};`).join(' '));
  const left = Number((await q(
    `SELECT (SELECT count(*) FROM goods_receipt_lines WHERE goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id IN ${projectIds}))
          + (SELECT count(*) FROM goods_receipts WHERE project_id IN ${projectIds})
          + (SELECT count(*) FROM purchase_order_lines WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id IN ${projectIds}))
          + (SELECT count(*) FROM purchase_orders WHERE project_id IN ${projectIds})
          + (SELECT count(*) FROM warehouses WHERE project_id IN ${projectIds})
          + (SELECT count(*) FROM vendors WHERE code LIKE '${tag}%')
          + (SELECT count(*) FROM projects WHERE code LIKE '${tag}%') AS n`,
  ))[0].n);
  ok(left === 0, `sau khi dọn: 0 dòng còn lại (còn ${left})`);
} finally {
  await db.end();
}

summary();
