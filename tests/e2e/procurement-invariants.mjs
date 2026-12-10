import '../tools/require-test-target.mjs';
import pg from 'pg';
import { api, loginAs, auth, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

// WP4 — bất biến nghiệp vụ mua hàng / QA / báo cáo ngày.
// Mỗi mục đo bằng HTTP/DB thật rồi khẳng định bất biến; mục chưa có quyết
// định nghiệp vụ thì in DECISION-REQUIRED kèm số đo, không tự chốt.
//   node scripts/with-test-db.mjs --task T40 -- node tests/e2e/procurement-invariants.mjs
const tag = `WP4-${Date.now()}`;
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = async (sql, params = []) => (await db.query(sql, params)).rows;

const projectIds = `(SELECT id FROM projects WHERE code LIKE '${tag}%')`;
// Con trước cha. Chạy ở `exit` để dọn cả khi bài chết giữa chừng.
const cleanupRules = [
  ['daily_work_items', `daily_report_id IN (SELECT id FROM daily_reports WHERE project_id IN ${projectIds})`],
  ['daily_reports', `project_id IN ${projectIds}`],
  ['progress_entries', `project_id IN ${projectIds}`],
  ['goods_receipt_lines', `goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id IN ${projectIds})`],
  ['goods_receipts', `project_id IN ${projectIds}`],
  ['inventory_transactions', `project_id IN ${projectIds}`],
  ['purchase_order_lines', `purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id IN ${projectIds})`],
  ['purchase_orders', `project_id IN ${projectIds}`],
  ['material_request_lines', `material_request_id IN (SELECT id FROM material_requests WHERE project_id IN ${projectIds})`],
  ['material_requests', `project_id IN ${projectIds}`],
  ['ncr_actions', `ncr_id IN (SELECT id FROM ncrs WHERE project_id IN ${projectIds})`],
  ['ncrs', `project_id IN ${projectIds}`],
  ['qa_inspection_items', `inspection_id IN (SELECT id FROM qa_inspections WHERE project_id IN ${projectIds})`],
  ['qa_inspections', `project_id IN ${projectIds}`],
  ['boq_items', `project_id IN ${projectIds}`],
  ['activities', `project_id IN ${projectIds}`],
  ['warehouses', `project_id IN ${projectIds}`],
  ['vendors', `code LIKE '${tag}%'`],
  ['project_members', `project_id IN ${projectIds}`],
  ['projects', `code LIKE '${tag}%'`],
];
cleanupRowsOnExit(cleanupRules, { label: 'procurement-invariants' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const call = (token, method, path, body) => api(path, {
  method,
  headers: auth(token),
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const decision = (label, detail) => console.log(`DECISION-REQUIRED — ${label}: ${detail}`);

async function newProject(suffix) {
  const res = await call(admin, 'POST', '/api/projects', { code: `${tag}-${suffix}`, name_vi: `WP4 ${suffix}` });
  if (res.status !== 201) throw new Error(`tạo dự án ${suffix}: ${res.status} ${JSON.stringify(res.data)}`);
  const tenantId = (await q('SELECT tenant_id FROM projects WHERE id = $1', [res.data.id]))[0].tenant_id;
  return { id: res.data.id, tenant_id: tenantId };
}

async function seedVendor(tenantId, suffix) {
  return (await q(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1,$2,$3,'ACTIVE') RETURNING id",
    [tenantId, `${tag}-V-${suffix}`, `NCC ${suffix}`],
  ))[0].id;
}

async function createWarehouse(pid, suffix) {
  const res = await call(admin, 'POST', `/api/projects/${pid}/procurement/warehouses`, {
    code: `${tag}-WH-${suffix}`, name_vi: `Kho ${suffix}`, type: 'SITE',
  });
  if (res.status !== 201) throw new Error(`tạo kho ${suffix}: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data.id;
}

async function createPo(pid, { code, vendorId, mrId, orderDate = '2026-01-05', lines }) {
  const res = await call(admin, 'POST', `/api/projects/${pid}/procurement/purchase-orders`, {
    code: `${tag}-${code}`,
    vendor_id: vendorId,
    ...(mrId ? { material_request_id: mrId } : {}),
    order_date: orderDate,
    lines: lines.map((line, i) => ({
      material_code: line.material_code || `${code}-M${i}`,
      name_vi: line.name_vi || `Vật tư ${code}-${i}`,
      unit: 'kg',
      qty: line.qty,
      unit_price: line.unit_price ?? 1,
      ...(line.mrLineId ? { material_request_line_id: line.mrLineId } : {}),
    })),
  });
  return res;
}

const issuePo = (poId) => call(admin, 'POST', `/api/purchase-orders/${poId}/issue`);
const cancelPo = (poId) => call(admin, 'POST', `/api/purchase-orders/${poId}/cancel`);
const summaryOf = (pid) => call(admin, 'GET', `/api/projects/${pid}/procurement/summary`);

// Dòng PO/GRN nạp thẳng để đặt được status CLOSED và issued_at chính xác tới giờ.
async function seedLeadPo({ tenantId, projectId, vendorId, userId, code, status = 'ISSUED', orderDate, issuedAt, lines }) {
  const poId = (await q(
    `INSERT INTO purchase_orders
       (tenant_id, project_id, vendor_id, code, order_date, status, issued_at, issued_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
    [tenantId, projectId, vendorId, `${tag}-${code}`, orderDate, status, issuedAt, userId],
  ))[0].id;
  const lineIds = [];
  for (const [index, qty] of lines.entries()) {
    lineIds.push((await q(
      `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, unit, qty, unit_price)
       VALUES ($1,$2,$3,$4,'kg',$5,10) RETURNING id`,
      [tenantId, poId, `${code}-MAT-${index}`, `Vật tư ${code}-${index}`, qty],
    ))[0].id);
  }
  return { poId, lineIds };
}

async function seedGrn({ tenantId, projectId, poId, warehouseId, userId, code, status = 'POSTED', receivedDate, lines }) {
  const grnId = (await q(
    `INSERT INTO goods_receipts
       (tenant_id, project_id, purchase_order_id, warehouse_id, code, received_date, status, posted_at, posted_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id`,
    [tenantId, projectId, poId, warehouseId, `${tag}-${code}`, receivedDate, status,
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

let admin;
try {
  admin = await loginAs('admin@hbg.com');
  const adminId = (await q("SELECT id FROM users WHERE email = 'admin@hbg.com'"))[0].id;

  // ── P1: po_value chỉ tính PO còn hiệu lực ────────────────────────────────
  {
    const project = await newProject('P1');
    const vendorId = await seedVendor(project.tenant_id, 'P1');
    const issued = await createPo(project.id, {
      code: 'P1-PO-ISSUED', vendorId,
      lines: [{ qty: 100, unit_price: 1 }, { qty: 100, unit_price: 1 }],
    });
    await issuePo(issued.data.id);
    await createPo(project.id, { code: 'P1-PO-DRAFT', vendorId, lines: [{ qty: 500, unit_price: 1 }] });
    const cancelled = await createPo(project.id, { code: 'P1-PO-CANCELLED', vendorId, lines: [{ qty: 700, unit_price: 1 }] });
    await cancelPo(cancelled.data.id);
    const sum = (await summaryOf(project.id)).data;
    ok(Number(sum.po_value) === 200,
      `P1 po_value chỉ cộng PO còn hiệu lực: 200, không cộng DRAFT 500 + CANCELLED 700 (đo ${sum.po_value})`);
  }

  // ── P2: lead time — CLOSED không "đang chờ", múi giờ nghiệp vụ, micros, dấu ─
  {
    // (a) PO CLOSED: dòng đã nhận đủ vẫn đo; dòng chưa nhận KHÔNG còn pending.
    const project = await newProject('P2A');
    const vendorId = await seedVendor(project.tenant_id, 'P2A');
    const warehouseId = await createWarehouse(project.id, 'P2A');
    const seeded = await seedLeadPo({
      tenantId: project.tenant_id, projectId: project.id, vendorId, userId: adminId,
      code: 'P2A-CLOSED', status: 'CLOSED', orderDate: '2026-01-01', issuedAt: '2026-01-01T00:00:00Z',
      lines: [10, 10],
    });
    await seedGrn({
      tenantId: project.tenant_id, projectId: project.id, poId: seeded.poId, warehouseId, userId: adminId,
      code: 'P2A-G1', receivedDate: '2026-01-04', lines: [{ poLineId: seeded.lineIds[0], qty: 10 }],
    });
    const s = (await summaryOf(project.id)).data.lead_time;
    ok(s?.measured_lines === 1 && s?.avg_days === 3,
      `P2a PO CLOSED vẫn đo dòng đã nhận đủ: measured=1 avg=3 (đo measured=${s?.measured_lines} avg=${s?.avg_days})`);
    ok(s?.pending_lines === 0,
      `P2a PO CLOSED không còn dòng "đang chờ giao" (đo pending=${s?.pending_lines})`);

    // (b) issued_at 23:00Z = 06:00 hôm sau giờ VN ⇒ ngày phát hành nghiệp vụ là hôm sau.
    const projectB = await newProject('P2B');
    const vendorB = await seedVendor(projectB.tenant_id, 'P2B');
    const warehouseB = await createWarehouse(projectB.id, 'P2B');
    const seededB = await seedLeadPo({
      tenantId: projectB.tenant_id, projectId: projectB.id, vendorId: vendorB, userId: adminId,
      code: 'P2B-TZ', orderDate: '2026-01-01', issuedAt: '2026-01-01T23:00:00Z', lines: [10],
    });
    await seedGrn({
      tenantId: projectB.tenant_id, projectId: projectB.id, poId: seededB.poId, warehouseId: warehouseB, userId: adminId,
      code: 'P2B-G1', receivedDate: '2026-01-03', lines: [{ poLineId: seededB.lineIds[0], qty: 10 }],
    });
    const sB = (await summaryOf(projectB.id)).data.lead_time;
    ok(sB?.avg_days === 1,
      `P2b phát hành 23:00Z (=06:00 VN hôm sau), nhận 03/01: 1 ngày theo ngày nghiệp vụ VN (đo ${sB?.avg_days})`);

    // (c) 0.1 + 0.7 trên dòng 0.8: cộng float ra 0.7999999999999999, cộng micros đủ.
    const projectC = await newProject('P2C');
    const vendorC = await seedVendor(projectC.tenant_id, 'P2C');
    const warehouseC = await createWarehouse(projectC.id, 'P2C');
    const seededC = await seedLeadPo({
      tenantId: projectC.tenant_id, projectId: projectC.id, vendorId: vendorC, userId: adminId,
      code: 'P2C-FLOAT', orderDate: '2026-01-01', issuedAt: '2026-01-01T00:00:00Z', lines: [0.8],
    });
    await seedGrn({
      tenantId: projectC.tenant_id, projectId: projectC.id, poId: seededC.poId, warehouseId: warehouseC, userId: adminId,
      code: 'P2C-G1', receivedDate: '2026-01-02', lines: [{ poLineId: seededC.lineIds[0], qty: 0.1 }],
    });
    await seedGrn({
      tenantId: projectC.tenant_id, projectId: projectC.id, poId: seededC.poId, warehouseId: warehouseC, userId: adminId,
      code: 'P2C-G2', receivedDate: '2026-01-03', lines: [{ poLineId: seededC.lineIds[0], qty: 0.7 }],
    });
    const sC = (await summaryOf(projectC.id)).data.lead_time;
    ok(sC?.measured_lines === 1 && sC?.pending_lines === 0 && sC?.avg_days === 2,
      `P2c 0.1+0.7 nhận đủ dòng 0.8 bằng micros: measured=1 pending=0 avg=2 (đo measured=${sC?.measured_lines} pending=${sC?.pending_lines} avg=${sC?.avg_days})`);

    // (d) nhận trước ngày phát hành: không được để avg_days âm.
    const projectD = await newProject('P2D');
    const vendorD = await seedVendor(projectD.tenant_id, 'P2D');
    const warehouseD = await createWarehouse(projectD.id, 'P2D');
    const seededD = await seedLeadPo({
      tenantId: projectD.tenant_id, projectId: projectD.id, vendorId: vendorD, userId: adminId,
      code: 'P2D-NEG', orderDate: '2026-01-05', issuedAt: '2026-01-05T00:00:00Z', lines: [10],
    });
    await seedGrn({
      tenantId: projectD.tenant_id, projectId: projectD.id, poId: seededD.poId, warehouseId: warehouseD, userId: adminId,
      code: 'P2D-G1', receivedDate: '2026-01-03', lines: [{ poLineId: seededD.lineIds[0], qty: 10 }],
    });
    const sD = (await summaryOf(projectD.id)).data.lead_time;
    ok(sD?.avg_days === null || sD?.avg_days >= 0,
      `P2d nhận trước phát hành không tạo avg_days âm (đo ${sD?.avg_days})`);
    ok(sD?.negative_lines === 1,
      `P2d dòng âm được đếm riêng thay vì lặng lẽ kéo trung bình xuống (đo negative_lines=${sD?.negative_lines})`);
  }

  // ── P3: received_qty theo dòng PO + kho inactive không nhận hàng ─────────
  {
    const project = await newProject('P3');
    const vendorId = await seedVendor(project.tenant_id, 'P3');
    const warehouseId = await createWarehouse(project.id, 'P3');
    const po = await createPo(project.id, { code: 'P3-PO', vendorId, lines: [{ qty: 10, unit_price: 2 }] });
    await issuePo(po.data.id);
    const lineId = po.data.lines[0].id;
    const grn = await call(admin, 'POST', `/api/purchase-orders/${po.data.id}/goods-receipts`, {
      code: `${tag}-P3-GRN`, warehouse_id: warehouseId, received_date: '2026-01-06',
      lines: [{ purchase_order_line_id: lineId, qty_received: 4 }],
    });
    ok(grn.status === 201, `P3 tạo GRN nhận 4/10 (${grn.status})`);
    const posted = await call(admin, 'POST', `/api/goods-receipts/${grn.data.id}/post`);
    ok(posted.status === 200, `P3 ghi sổ GRN (${posted.status})`);
    const detail = (await call(admin, 'GET', `/api/purchase-orders/${po.data.id}`)).data;
    const line = (detail.lines || [])[0] || {};
    ok(Number(line.received_qty) === 4,
      `P3 chi tiết PO có received_qty theo dòng = 4 (đo ${line.received_qty})`);
    ok(Number(line.remaining_qty) === 6,
      `P3 chi tiết PO có remaining_qty theo dòng = 6 (đo ${line.remaining_qty})`);
    const list = (await call(admin, 'GET', `/api/projects/${project.id}/procurement/purchase-orders`)).data;
    ok(Number(list.find((row) => row.id === po.data.id)?.received_qty) === 4,
      'P3 danh sách PO vẫn trả received_qty cấp đầu (không hồi quy)');

    // Kho đã tắt: không tạo được GRN, không ghi sổ được GRN nháp tạo trước đó.
    const inactiveWarehouse = await createWarehouse(project.id, 'P3-OFF');
    const off = await call(admin, 'PATCH', `/api/warehouses/${inactiveWarehouse}`, { active: false });
    ok(off.status === 200 && off.data.active === false, `P3 tắt kho (${off.status} active=${off.data?.active})`);
    const grnInactive = await call(admin, 'POST', `/api/purchase-orders/${po.data.id}/goods-receipts`, {
      code: `${tag}-P3-GRN-OFF`, warehouse_id: inactiveWarehouse, received_date: '2026-01-07',
      lines: [{ purchase_order_line_id: lineId, qty_received: 1 }],
    });
    ok(grnInactive.status === 422 && grnInactive.data?.code === 'WAREHOUSE_INACTIVE',
      `P3 kho inactive từ chối tạo GRN: 422 WAREHOUSE_INACTIVE (đo ${grnInactive.status} ${grnInactive.data?.code || ''})`);

    const warehouse2 = await createWarehouse(project.id, 'P3-TMP');
    const draft = await call(admin, 'POST', `/api/purchase-orders/${po.data.id}/goods-receipts`, {
      code: `${tag}-P3-GRN-TMP`, warehouse_id: warehouse2, received_date: '2026-01-07',
      lines: [{ purchase_order_line_id: lineId, qty_received: 1 }],
    });
    ok(draft.status === 201, `P3 tạo GRN nháp trên kho còn bật (${draft.status})`);
    await call(admin, 'PATCH', `/api/warehouses/${warehouse2}`, { active: false });
    const postInactive = await call(admin, 'POST', `/api/goods-receipts/${draft.data.id}/post`);
    ok(postInactive.status === 422 && postInactive.data?.code === 'WAREHOUSE_INACTIVE',
      `P3 ghi sổ GRN khi kho đã tắt: 422 WAREHOUSE_INACTIVE (đo ${postInactive.status} ${postInactive.data?.code || ''})`);
  }

  // ── P4: MR kẹt ORDERED sau khi PO bị huỷ ─────────────────────────────────
  {
    const project = await newProject('P4');
    const vendorId = await seedVendor(project.tenant_id, 'P4');
    const mr = await call(admin, 'POST', `/api/projects/${project.id}/procurement/material-requests`, {
      code: `${tag}-P4-MR`, lines: [{ material_code: 'P4-M', name_vi: 'Vật tư P4', qty: 5 }],
    });
    await call(admin, 'POST', `/api/material-requests/${mr.data.id}/submit`);
    const approved = await call(admin, 'POST', `/api/material-requests/${mr.data.id}/approve`);
    const po = await createPo(project.id, {
      code: 'P4-PO', vendorId, mrId: mr.data.id,
      lines: [{ qty: 5, unit_price: 1, mrLineId: mr.data.lines[0].id }],
    });
    await cancelPo(po.data.id);
    const afterCancel = (await call(admin, 'GET', `/api/material-requests/${mr.data.id}`)).data;
    const reorder = await call(admin, 'POST', `/api/material-requests/${mr.data.id}/order`);
    decision('P4 MR sau khi PO bị huỷ', `MR=${afterCancel.status} (approve=${approved.status}), đặt lại=${reorder.status} ${reorder.data?.code || ''} `
      + '— đề xuất: khi PO cuối cùng trỏ MR bị huỷ, đưa MR ORDERED → APPROVED trong cùng transaction (audit + transitions.js), hoặc cho ORDERED → APPROVED; cần chủ dự án chọn');
  }

  // ── P5: QA — 409 sai mã, root_cause cấp trước, race NCR ──────────────────
  {
    const project = await newProject('P5');
    const inspection = await call(admin, 'POST', `/api/projects/${project.id}/qa-inspections`, {
      code: `${tag}-P5-INS`, title_vi: 'Nghiệm thu WP4',
    });
    const failed = await call(admin, 'PATCH', `/api/qa-inspections/${inspection.data.id}`, { status: 'FAILED' });
    ok(failed.status === 200 && failed.data?.auto_ncr?.created === true,
      `P5 PATCH FAILED tự sinh NCR (${failed.status} ${JSON.stringify(failed.data?.auto_ncr)})`);
    const dup = await call(admin, 'POST', `/api/projects/${project.id}/quality/ncrs`, {
      code: `${tag}-P5-MANUAL`, title_vi: 'NCR thủ công cho cùng nghiệm thu', inspection_id: inspection.data.id,
    });
    ok(dup.status === 409 && dup.data?.code === 'NCR_EXISTS_FOR_INSPECTION',
      `P5 tạo NCR thủ công khi nghiệm thu đã có NCR: 409 NCR_EXISTS_FOR_INSPECTION, không đổ cho "mã trùng" (đo ${dup.status} ${dup.data?.code || ''})`);

    // Race: PATCH FAILED và tạo NCR thủ công cùng lúc. Bất biến: đúng 1 NCR,
    // không 5xx, không báo sai là "trùng mã". Trigger làm chậm đúng bước INSERT
    // của NCR thủ công để PATCH chắc chắn chạy vào lúc dòng kia chưa commit
    // (nếu không, request thủ công thường commit trước và PATCH chỉ đọc lại).
    const raceProblems = [];
    await q(`CREATE OR REPLACE FUNCTION wp4_slow_manual_ncr() RETURNS trigger AS $$
      BEGIN
        IF NEW.code LIKE '${tag}-P5-RACE-M%' THEN PERFORM pg_sleep(1.5); END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await q('CREATE TRIGGER wp4_slow_manual_ncr BEFORE INSERT ON ncrs FOR EACH ROW EXECUTE FUNCTION wp4_slow_manual_ncr()');
    try {
      for (let round = 1; round <= 3; round++) {
        const ins = await call(admin, 'POST', `/api/projects/${project.id}/qa-inspections`, {
          code: `${tag}-P5-RACE-${round}`, title_vi: `Nghiệm thu đua ${round}`,
        });
        const manualPromise = call(admin, 'POST', `/api/projects/${project.id}/quality/ncrs`, {
          code: `${tag}-P5-RACE-M${round}`, title_vi: `NCR đua ${round}`, inspection_id: ins.data.id,
        });
        await sleep(300);
        const patched = await call(admin, 'PATCH', `/api/qa-inspections/${ins.data.id}`, { status: 'FAILED' });
        const manual = await manualPromise;
        const responses = [patched, manual];
        const count = Number((await q('SELECT count(*)::int AS n FROM ncrs WHERE inspection_id = $1', [ins.data.id]))[0].n);
        if (count !== 1) raceProblems.push(`vòng ${round}: ${count} NCR`);
        for (const res of responses) {
          if (res.status >= 500) raceProblems.push(`vòng ${round}: ${res.status} ${JSON.stringify(res.data).slice(0, 120)}`);
          if (res.data?.code === 'DUPLICATE_CODE') raceProblems.push(`vòng ${round}: 409 báo sai là trùng mã`);
          if (res.status === 409 && res.data?.code !== 'NCR_EXISTS_FOR_INSPECTION') {
            raceProblems.push(`vòng ${round}: 409 mã ${res.data?.code}`);
          }
        }
      }
    } finally {
      await q('DROP TRIGGER IF EXISTS wp4_slow_manual_ncr ON ncrs');
      await q('DROP FUNCTION IF EXISTS wp4_slow_manual_ncr()');
    }
    ok(raceProblems.length === 0,
      `P5 race PATCH FAILED × tạo NCR thủ công: đúng 1 NCR, không 5xx/mã sai (${raceProblems.join(' ; ') || 'không lỗi'})`);

    // root_cause nhập ở cấp duyệt trước phải được giữ tới cấp cuối.
    const chain = await call(admin, 'POST', '/api/approval-chains', {
      resource_type: 'ncr', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'PM' }],
    });
    ok(chain.status === 200, `P5 cấu hình chain NCR 2 cấp (${chain.status})`);
    const chainId = chain.data?.id;
    // Dọn chain ở exit sau khi projects (và approval_instances của chúng) đã bị xoá.
    if (chainId) cleanupRowsOnExit([['approval_chains', `id = ${Number(chainId)}`]], { label: 'procurement-invariants-chain' });
    const ncr = await call(admin, 'POST', `/api/projects/${project.id}/quality/ncrs`, {
      code: `${tag}-P5-MULTI`, title_vi: 'NCR hai cấp WP4',
    });
    await call(admin, 'POST', `/api/ncrs/${ncr.data.id}/transition`, { to: 'ACTION' });
    await call(admin, 'POST', `/api/ncrs/${ncr.data.id}/transition`, { to: 'VERIFY' });
    const action = await call(admin, 'POST', `/api/ncrs/${ncr.data.id}/actions`, { action_vi: 'Khắc phục WP4' });
    await call(admin, 'PATCH', `/api/ncr-actions/${action.data.id}`, { status: 'DONE' });
    const level1 = await call(admin, 'POST', `/api/ncrs/${ncr.data.id}/transition`, {
      to: 'CLOSED', root_cause: 'Nguyên nhân chốt ở cấp 1',
    });
    ok(level1.status === 200 && level1.data?.status === 'VERIFY',
      `P5 cấp 1/2 chưa đóng NCR (${level1.status} ${level1.data?.status})`);
    const level2 = await call(admin, 'POST', `/api/ncrs/${ncr.data.id}/transition`, { to: 'CLOSED' });
    ok(level2.status === 200 && level2.data?.status === 'CLOSED',
      `P5 cấp 2/2 đóng được mà KHÔNG đòi nhập lại root_cause (${level2.status} ${level2.data?.status} ${level2.data?.code || ''})`);
    ok(level2.data?.root_cause === 'Nguyên nhân chốt ở cấp 1',
      `P5 root_cause nhập ở cấp 1 được giữ: "Nguyên nhân chốt ở cấp 1" (đo ${JSON.stringify(level2.data?.root_cause)})`);
    if (chainId) {
      const removed = await call(admin, 'DELETE', `/api/approval-chains/${chainId}`);
      ok(removed.status === 200, `P5 dọn chain NCR 2 cấp để không ảnh hưởng bài sau (${removed.status})`);
    }
  }

  // ── P6: báo cáo ngày — void entry sau khi duyệt; duyệt đua từ chối ────────
  {
    const project = await newProject('P6');
    const boq = await call(admin, 'POST', `/api/projects/${project.id}/construction/boq-items`, {
      code: `${tag}-P6-BOQ`, description_vi: 'Hạng mục P6', unit: 'm3', contract_qty: 100, unit_rate: 10,
    });
    const makeReport = async (suffix) => {
      const report = await call(admin, 'POST', `/api/projects/${project.id}/daily-reports`, {
        report_date: `2026-02-${String(Number(suffix) + 1).padStart(2, '0')}`,
      });
      const item = await call(admin, 'POST', `/api/daily-reports/${report.data.id}/work-items`, {
        boq_item_id: boq.data.id, qty: 5,
      });
      await call(admin, 'POST', `/api/daily-reports/${report.data.id}/submit`);
      return { reportId: report.data.id, entryId: item.data.progress_entry_id };
    };

    // (a) duyệt báo cáo ⇒ entry VERIFIED; void entry sau đó phải bị chặn.
    const a = await makeReport('1');
    const approved = await call(admin, 'POST', `/api/daily-reports/${a.reportId}/approve`);
    ok(approved.status === 200 && approved.data?.status === 'APPROVED',
      `P6a duyệt báo cáo ngày (${approved.status} ${approved.data?.status})`);
    const entryA = (await call(admin, 'GET', `/api/projects/${project.id}/construction/progress-entries`)).data
      .find((row) => row.id === a.entryId);
    ok(entryA?.status === 'VERIFIED', `P6a entry đã VERIFIED sau duyệt (${entryA?.status})`);
    const voidApproved = await call(admin, 'POST', `/api/progress-entries/${a.entryId}/void`);
    ok(voidApproved.status === 409 && voidApproved.data?.code === 'ENTRY_IN_APPROVED_REPORT',
      `P6a void entry của báo cáo đã duyệt bị chặn: 409 ENTRY_IN_APPROVED_REPORT (đo ${voidApproved.status} ${voidApproved.data?.code || ''})`);
    const entryAfterVoid = (await call(admin, 'GET', `/api/projects/${project.id}/construction/progress-entries`)).data
      .find((row) => row.id === a.entryId);
    ok(entryAfterVoid?.status === 'VERIFIED', `P6a entry vẫn VERIFIED sau khi bị chặn (${entryAfterVoid?.status})`);

    // (b) đua: từ chối entry trong lúc duyệt báo cáo. Trigger làm chậm đúng
    // bước từ chối để thứ tự "từ chối thắng" là tất định, không phải may mắn.
    const b = await makeReport('3');
    await q(`CREATE OR REPLACE FUNCTION wp4_slow_reject() RETURNS trigger AS $$
      BEGIN
        IF NEW.status = 'REJECTED' AND OLD.status = 'SUBMITTED' THEN PERFORM pg_sleep(1.5); END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await q('CREATE TRIGGER wp4_slow_reject BEFORE UPDATE ON progress_entries FOR EACH ROW EXECUTE FUNCTION wp4_slow_reject()');
    try {
      const rejectPromise = call(admin, 'POST', `/api/progress-entries/${b.entryId}/reject`, { reason: 'WP4 race' });
      await sleep(300);
      const approvePromise = call(admin, 'POST', `/api/daily-reports/${b.reportId}/approve`);
      const [rejected, approvedRace] = await Promise.all([rejectPromise, approvePromise]);
      const report = (await call(admin, 'GET', `/api/daily-reports/${b.reportId}/full`)).data;
      const entry = (await call(admin, 'GET', `/api/projects/${project.id}/construction/progress-entries`)).data
        .find((row) => row.id === b.entryId);
      ok(!(report?.status === 'APPROVED' && entry?.status === 'REJECTED'),
        `P6b duyệt báo cáo không thắng nửa vời khi entry bị từ chối: report=${report?.status} entry=${entry?.status}`
        + ` (từ chối ${rejected.status}, duyệt ${approvedRace.status} ${approvedRace.data?.code || ''})`);
    } finally {
      await q('DROP TRIGGER IF EXISTS wp4_slow_reject ON progress_entries');
      await q('DROP FUNCTION IF EXISTS wp4_slow_reject()');
    }

    // (c) duyệt và từ chối cùng một báo cáo chạy song song: báo cáo và các
    // dòng khối lượng phải cùng một kết cục, không nửa duyệt nửa từ chối.
    const c = await makeReport('5');
    const [approveC, rejectC] = await Promise.all([
      call(admin, 'POST', `/api/daily-reports/${c.reportId}/approve`),
      call(admin, 'POST', `/api/daily-reports/${c.reportId}/reject`, { reason: 'WP4 race' }),
    ]);
    const reportC = (await call(admin, 'GET', `/api/daily-reports/${c.reportId}/full`)).data;
    const entryC = (await call(admin, 'GET', `/api/projects/${project.id}/construction/progress-entries`)).data
      .find((row) => row.id === c.entryId);
    const winners = [approveC, rejectC].filter((res) => res.status === 200).length;
    const consistent = (reportC?.status === 'APPROVED' && entryC?.status === 'VERIFIED')
      || (reportC?.status === 'REJECTED' && entryC?.status === 'REJECTED')
      || (reportC?.status === 'SUBMITTED');
    ok(winners === 1 && consistent,
      `P6c duyệt × từ chối cùng báo cáo: một bên thắng, trạng thái khớp (duyệt ${approveC.status}, từ chối ${rejectC.status}, report=${reportC?.status}, entry=${entryC?.status})`);
  }

  // ── P7: qty_rejected và trần nhận PO ────────────────────────────────────
  {
    const project = await newProject('P7');
    const vendorId = await seedVendor(project.tenant_id, 'P7');
    const warehouseId = await createWarehouse(project.id, 'P7');
    const po = await createPo(project.id, { code: 'P7-PO', vendorId, lines: [{ qty: 10, unit_price: 1 }] });
    await issuePo(po.data.id);
    const lineId = po.data.lines[0].id;
    const grn = await call(admin, 'POST', `/api/purchase-orders/${po.data.id}/goods-receipts`, {
      code: `${tag}-P7-GRN`, warehouse_id: warehouseId, received_date: '2026-01-08',
      lines: [{ purchase_order_line_id: lineId, qty_received: 8, qty_rejected: 5 }],
    });
    decision('P7 trần nhận PO với qty_rejected',
      `PO 10; GRN received=8 rejected=5 được ${grn.status} (trần hiện chỉ tính received) `
      + '— received-only đúng nếu hàng bị từ chối phải giao bù và không vào kho; nếu "đã giao = received + rejected" thì phải chặn 422 OVER_RECEIPT. Repo chỉ có quyết định mở (docs/BACKLOG_PRODUCT_VI.md B-kho), cần chủ dự án chốt');
  }

  // Dọn ngay để khẳng định "đã dọn" bằng số đếm toàn cục; exit chạy lại lần nữa.
  await db.query(cleanupRules.map(([table, where]) => `DELETE FROM ${table} WHERE ${where};`).join(' '));
  const left = Number((await q(
    `SELECT (SELECT count(*) FROM projects WHERE code LIKE '${tag}%')
          + (SELECT count(*) FROM purchase_orders WHERE project_id IN ${projectIds})
          + (SELECT count(*) FROM ncrs WHERE project_id IN ${projectIds}) AS n`,
  ))[0].n);
  ok(left === 0, `sau khi dọn: 0 dự án/PO/NCR còn lại (còn ${left})`);
} finally {
  await db.end();
}

summary();
