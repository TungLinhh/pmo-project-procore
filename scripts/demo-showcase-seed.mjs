#!/usr/bin/env node
// Dữ liệu DEMO tổng hợp cho trình diễn — CHẠY TAY, opt-in, không phải dữ liệu sản phẩm.
//
// Vì sao tách thành script riêng: cài mới (`init.js`) phải ra app rỗng đúng nghĩa
// (0 dự án). Script này chỉ chạy khi người dùng tự gọi, tạo 6 dự án DEMO-01..06
// trong tenant của admin@hbg.com ở các mức sức khỏe khác nhau (đỏ → vàng → xanh
// → tạm dừng → đã đóng) để walkthrough danh mục/tiến độ/mua hàng/chất lượng/
// thanh toán trên cùng một tập dữ liệu nhất quán.
//
//   node scripts/demo-showcase-seed.mjs            tạo mới (đã có DEMO- thì in số lượng rồi thoát 0)
//   node scripts/demo-showcase-seed.mjs --force    xoá DEMO-* cũ (con trước cha, một tx) rồi tạo lại
//   node scripts/demo-showcase-seed.mjs --clean    xoá toàn bộ DEMO-* + vendor demo, in số đã xoá
//
// Yêu cầu: DATABASE_URL (pool owner qua getOwnerDb()). Mọi ngày tính tương đối
// từ businessToday() (Asia/Ho_Chi_Minh) bằng addDaysStr — không ngày cứng.
//
// Lưu ý chuỗi đường găng DEMO-01: activities v2 không có bảng link riêng;
// `schedule_links` chỉ trỏ tới construction_schedule_items (legacy). Script này
// KHÔNG tạo dòng legacy nào (test khóa DEMO-01 có 0 dòng csi) — chuỗi FS
// A1→A2→A3→A4 được thể hiện bằng ngày kế hoạch liên tiếp (activity sau bắt đầu
// ngày ngay sau ngày kết thúc kế hoạch của activity trước), A4 kết thúc -6 ngày.
import { businessToday, addDaysStr, dateOnlyToInstant } from '../backend/src/lib/dates.js';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Dùng: node scripts/demo-showcase-seed.mjs [--force|--clean]');
  console.log('  (không cờ)  tạo DEMO-01..06; đã tồn tại thì in số lượng và thoát 0');
  console.log('  --force     xoá DEMO-* cũ rồi tạo lại');
  console.log('  --clean     xoá toàn bộ DEMO-* + vendor demo rồi thoát');
  process.exit(0);
}
const force = args.includes('--force');
const clean = args.includes('--clean');
const unknown = args.filter((a) => !['--force', '--clean', '--help', '-h'].includes(a));
if (unknown.length) {
  console.error(`[demo-showcase-seed] cờ không hiểu: ${unknown.join(' ')} (xem --help)`);
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('[demo-showcase-seed] DATABASE_URL chưa được đặt. Đặt DATABASE_URL của DB cần seed rồi chạy lại, ví dụ:');
  console.error('  DATABASE_URL=postgresql://pmo_user:<pwd>@127.0.0.1:5433/pmo node scripts/demo-showcase-seed.mjs');
  process.exit(1);
}
const { getOwnerDb, closeDb } = await import('../backend/src/db/index.js');

const today = businessToday();
const d = (off) => addDaysStr(today, off);
const inst = (off) => dateOnlyToInstant(d(off));
const DEMO_CODES = ['DEMO-01', 'DEMO-02', 'DEMO-03', 'DEMO-04', 'DEMO-05', 'DEMO-06'];

const one = async (client, sql, params = []) => (await client.query(sql, params)).rows[0];
const all = async (client, sql, params = []) => (await client.query(sql, params)).rows;
const q4 = (n) => Math.round(Number(n) * 10000) / 10000;

function assertIn(value, allowed, label) {
  if (!allowed.includes(value)) throw new Error(`demo-seed: ${label}="${value}" không thuộc ${allowed.join('|')}`);
  return value;
}

// ── Trợ giúp chèn từng loại bản ghi (đều trong tx của dự án) ──────────────────

async function insertProject(client, ctx, spec) {
  const status = assertIn(spec.status || 'ACTIVE', ['ACTIVE', 'CLOSED'], 'projects.status');
  const cols = ['tenant_id', 'code', 'name_vi', 'name_en', 'start_date', 'end_date', 'status', 'pm_user_id'];
  const vals = ['$1', '$2', '$3', '$4', '$5', '$6', `'${status}'::master_status`, '$7'];
  const params = [ctx.tenantId, spec.code, spec.nameVi, spec.nameEn || null, d(spec.startOff), d(spec.endOff), ctx.pmId];
  if (spec.lifecycleState) {
    assertIn(spec.lifecycleState, ['ACTIVE', 'SUSPENDED', 'RESUMING'], 'projects.lifecycle_state');
    cols.push('lifecycle_state');
    vals.push(`$${params.length + 1}`);
    params.push(spec.lifecycleState);
  }
  const row = await one(client,
    `INSERT INTO projects (${cols.join(', ')}) VALUES (${vals.join(', ')}) RETURNING id`, params);
  if (spec.closedOff != null) {
    await client.query(
      'UPDATE projects SET closed_at = $2, closed_by = $3, close_reason = $4 WHERE id = $1',
      [row.id, inst(spec.closedOff), ctx.adminId, spec.closeReason || 'Đóng dự án demo'],
    );
  }
  await client.query('INSERT INTO project_members (project_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [row.id, ctx.adminId]);
  if (ctx.pmId !== ctx.adminId) {
    await client.query('INSERT INTO project_members (project_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [row.id, ctx.pmId]);
  }
  return row.id;
}

async function insertZone(client, ctx, projectId, spec) {
  if (ctx.hasPolygon) {
    const row = await one(client,
      'INSERT INTO zones (project_id, code, name_vi, name_en, polygon) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id',
      [projectId, spec.code, spec.nameVi || null, spec.nameEn || null, JSON.stringify(spec.polygon)]);
    return row.id;
  }
  const row = await one(client,
    'INSERT INTO zones (project_id, code, name_vi, name_en) VALUES ($1,$2,$3,$4) RETURNING id',
    [projectId, spec.code, spec.nameVi || null, spec.nameEn || null]);
  return row.id;
}

async function insertBoq(client, ctx, projectId, spec) {
  const row = await one(client,
    `INSERT INTO boq_items (tenant_id, project_id, code, description_vi, unit, contract_qty, unit_rate, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, projectId, spec.code, spec.desc, spec.unit, spec.qty, spec.rate, ctx.adminId]);
  return row.id;
}

async function insertActivity(client, ctx, projectId, spec) {
  assertIn(spec.status, ['PLANNED', 'IN_PROGRESS', 'DONE', 'SUSPENDED'], 'activities.status');
  const duration = spec.endOff - spec.startOff + 1;
  if (duration <= 0) throw new Error(`demo-seed: activity ${spec.code} kết thúc trước khi bắt đầu`);
  const row = await one(client,
    `INSERT INTO activities (tenant_id, project_id, boq_item_id, zone_id, code, name_vi,
       planned_start, planned_end, duration_days, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, projectId, spec.boqId ?? null, spec.zoneId ?? null, spec.code, spec.name,
      d(spec.startOff), d(spec.endOff), duration, spec.status, ctx.adminId]);
  return row.id;
}

// Khối lượng đã VERIFIED — nguồn sự thật duy nhất của tiến độ v2.
async function insertVerified(client, ctx, projectId, spec) {
  const row = await one(client,
    `INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty,
       status, submitted_by, submitted_at, verified_by, verified_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,'VERIFIED',$7,$8,$9,$10,$11) RETURNING id`,
    [ctx.tenantId, projectId, spec.boqId, spec.activityId ?? null, d(spec.entryOff), q4(spec.qty),
      ctx.holderId, inst(spec.entryOff), ctx.adminId, inst(spec.entryOff), ctx.adminId]);
  return row.id;
}

const SUBMITTAL_TYPES = ['SHOP_DRAWING', 'MATERIAL', 'METHOD_STATEMENT', 'RFI', 'SAMPLE', 'MOCKUP', 'AS_BUILT'];
const SUBMITTAL_STATUSES = ['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING', 'APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED', 'IFC', 'AS_BUILT', 'VOID'];

async function insertSubmittal(client, ctx, projectId, spec) {
  assertIn(spec.type, SUBMITTAL_TYPES, 'submittals.type');
  assertIn(spec.status, SUBMITTAL_STATUSES, 'submittals.status');
  const revisionOffs = spec.revisionOffs?.length ? spec.revisionOffs : (spec.submittedOff != null ? [spec.submittedOff] : []);
  const submittedOff = revisionOffs[0] ?? null;
  const cols = ['tenant_id', 'project_id', 'zone_id', 'type', 'code', 'title_vi', 'status',
    'current_revision_no', 'submitted_at', 'approved_at', 'created_by'];
  const vals = ['$1', '$2', '$3', `$4`, '$5', '$6', `'${spec.status}'`, '$7', '$8', '$9', '$10'];
  const params = [ctx.tenantId, projectId, spec.zoneId ?? null, spec.type, spec.code, spec.title,
    revisionOffs.length, submittedOff != null ? inst(submittedOff) : null,
    spec.approvedOff != null ? inst(spec.approvedOff) : null, ctx.adminId];
  if (spec.status === 'SUBMITTED' || spec.status === 'REVIEWING') {
    // Ball-in-court (9999cf): người giữ việc + hạn chờ duyệt = trình + 3 ngày.
    cols.push('current_holder_id', 'current_holder_role', 'holder_since', 'due_at');
    vals.push(`$${params.length + 1}`, `$${params.length + 2}`, `$${params.length + 3}`, `$${params.length + 4}`);
    params.push(ctx.holderId, ctx.holderRole, submittedOff != null ? inst(submittedOff) : null,
      submittedOff != null ? inst(submittedOff + 3) : null);
  }
  const row = await one(client,
    `INSERT INTO submittals (${cols.join(', ')}) VALUES (${vals.join(', ')}) RETURNING id`, params);
  for (const [i, off] of revisionOffs.entries()) {
    await client.query(
      'INSERT INTO submittal_revisions (submittal_id, revision_no, submitted_at, submitted_by) VALUES ($1,$2,$3,$4)',
      [row.id, i + 1, inst(off), ctx.holderId],
    );
  }
  return row.id;
}

async function insertProcurement(client, ctx, projectId, spec) {
  const wh = await one(client,
    `INSERT INTO warehouses (tenant_id, project_id, code, name_vi, type, created_by)
     VALUES ($1,$2,$3,$4,'SITE',$5) RETURNING id`,
    [ctx.tenantId, projectId, spec.warehouseCode, spec.warehouseName, ctx.adminId]);
  const mr = await one(client,
    `INSERT INTO material_requests (tenant_id, project_id, zone_id, code, requested_by, need_date,
       priority, status, approved_by, approved_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,'NORMAL','APPROVED',$7,$8,$9) RETURNING id`,
    [ctx.tenantId, projectId, spec.zoneId ?? null, spec.mrCode, ctx.holderId, d(spec.expectedOff),
      ctx.adminId, inst(spec.orderOff + 1), ctx.adminId]);
  const mrLine = await one(client,
    `INSERT INTO material_request_lines (tenant_id, material_request_id, boq_item_id, material_code, name_vi, unit, qty)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ctx.tenantId, mr.id, spec.boqId ?? null, spec.materialCode, spec.materialName, spec.unit, spec.qty]);
  assertIn(spec.poStatus, ['DRAFT', 'ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'], 'purchase_orders.status');
  if (spec.expectedOff < spec.orderOff) throw new Error(`demo-seed: PO ${spec.poCode} expected trước order`);
  const po = await one(client,
    `INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, material_request_id, code, order_date,
       expected_date, status, issued_by, issued_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'${spec.poStatus}',$8,$9,$10) RETURNING id`,
    [ctx.tenantId, projectId, ctx.vendorId, mr.id, spec.poCode, d(spec.orderOff), d(spec.expectedOff),
      ctx.adminId, inst(spec.orderOff + 1), ctx.adminId]);
  const poLine = await one(client,
    `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_request_line_id, material_code, name_vi, unit, qty, unit_price)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [ctx.tenantId, po.id, mrLine.id, spec.materialCode, spec.materialName, spec.unit, spec.qty, spec.unitPrice]);
  let grnId = null;
  if (spec.receivedQty > 0) {
    const grn = await one(client,
      `INSERT INTO goods_receipts (tenant_id, project_id, purchase_order_id, warehouse_id, code, received_date,
         received_by, status, posted_by, posted_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'POSTED',$8,$9,$10) RETURNING id`,
      [ctx.tenantId, projectId, po.id, wh.id, spec.grnCode, d(spec.receivedOff), ctx.adminId,
        ctx.adminId, inst(spec.receivedOff), ctx.adminId]);
    grnId = grn.id;
    await client.query(
      `INSERT INTO goods_receipt_lines (tenant_id, goods_receipt_id, purchase_order_line_id, qty_received, qty_rejected)
       VALUES ($1,$2,$3,$4,0)`,
      [ctx.tenantId, grn.id, poLine.id, spec.receivedQty],
    );
    await client.query(
      `INSERT INTO inventory_transactions (tenant_id, project_id, warehouse_id, material_code, name_vi, unit,
         txn_type, qty_delta, unit_cost, ref_type, ref_id, txn_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,'RECEIPT',$7,$8,'goods_receipt',$9,$10,$11)`,
      [ctx.tenantId, projectId, wh.id, spec.materialCode, spec.materialName, spec.unit,
        spec.receivedQty, spec.unitPrice, grn.id, d(spec.receivedOff), ctx.adminId],
    );
  }
  return { warehouseId: wh.id, mrId: mr.id, poId: po.id, grnId };
}

async function insertContractChain(client, ctx, projectId, spec) {
  // spec.contractId: dùng lại hợp đồng đã có (một hợp đồng nhiều hoá đơn/PR) —
  // (project_id, contract_no) là unique nên không tạo trùng số trong một dự án.
  let contractId = spec.contractId || null;
  if (!contractId) {
    const contract = await one(client,
      `INSERT INTO contracts (project_id, vendor_id, contract_no, contract_name, signed_date, total_value, status)
       VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE'::master_status) RETURNING id`,
      [projectId, ctx.vendorId, spec.contractNo, spec.contractName, d(spec.signedOff), spec.totalValue]);
    contractId = contract.id;
  }
  const invoice = await one(client,
    `INSERT INTO invoices (contract_id, invoice_no, invoice_date, amount, vat_amount, status)
     VALUES ($1,$2,$3,$4,0,'APPROVED'::workflow_status) RETURNING id`,
    [contractId, spec.invoiceNo, d(spec.invoiceOff), spec.invoiceAmount]);
  assertIn(spec.prStatus, ['DRAFT', 'PENDING', 'SUBMITTED', 'REVIEW', 'APPROVED', 'PAID', 'REJECTED'], 'payment_requests.status');
  const retentionAmount = spec.retentionAmount || 0;
  const retentionPending = spec.prStatus === 'PAID' && retentionAmount > 0;
  const pr = await one(client,
    `INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, retention_amount, due_date,
       status, approved_by, approved_date, created_by, retention_status, retention_due_date)
     VALUES ($1,$2,$3,$4,$5,$6,'${spec.prStatus}'::workflow_status,$7,$8,$9,$10,$11) RETURNING id`,
    [invoice.id, spec.prNo, d(spec.requestOff), spec.prAmount, retentionAmount, d(spec.dueOff),
      spec.prStatus === 'APPROVED' || spec.prStatus === 'PAID' ? ctx.adminId : null,
      spec.prStatus === 'APPROVED' || spec.prStatus === 'PAID' ? d(spec.requestOff + 3) : null,
      ctx.adminId, retentionPending ? 'PENDING' : 'NOT_APPLICABLE',
      retentionPending ? d(spec.retentionDueOff) : null]);
  if (spec.paidOff != null) {
    await client.query(
      `INSERT INTO payments (project_id, payment_request_id, contract_no, invoice_no, amount, paid_amount,
         retention_amount, retention_held, vat_amount, due_date, paid_at, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,'PAID'::workflow_status)`,
      [projectId, pr.id, spec.contractNo, spec.invoiceNo, spec.prAmount, spec.prAmount - retentionAmount,
        retentionAmount, retentionAmount, d(spec.dueOff), inst(spec.paidOff)],
    );
  }
  return { contractId, invoiceId: invoice.id, prId: pr.id };
}

async function insertDailyReport(client, ctx, projectId, off, spec = {}) {
  const manpower = spec.manpower || [];
  const workRows = spec.workRows || [];
  const report = await one(client,
    `INSERT INTO daily_reports (project_id, report_date, prepared_by, weather_am, weather_pm,
       work_items_count, manpower_count, materials_count, acceptance_count, status,
       submitted_by, submitted_at, approved_by, approved_at)
     VALUES ($1,$2,$3,'Nắng','Nắng',$4,$5,0,0,'APPROVED'::workflow_status,$6,$7,$8,$9) RETURNING id`,
    [projectId, d(off), ctx.holderName, workRows.length, manpower.length,
      ctx.holderId, inst(off), ctx.adminId, inst(off)]);
  for (const mp of manpower) {
    await client.query(
      `INSERT INTO daily_manpower (daily_report_id, role_code, role_name_vi, headcount, kind)
       VALUES ($1,$2,$3,$4,'labor')`,
      [report.id, mp.roleCode, mp.roleName, mp.headcount],
    );
  }
  const progressIds = [];
  for (const [i, wr] of workRows.entries()) {
    // Dòng khối lượng của báo cáo APPROVED đã được duyệt ⇒ entry VERIFIED tương ứng.
    const entryId = await insertVerified(client, ctx, projectId, {
      boqId: wr.boqId, activityId: wr.activityId ?? null, qty: wr.qty, entryOff: off,
    });
    progressIds.push(entryId);
    await client.query(
      `INSERT INTO daily_work_items (daily_report_id, ordinal, name_vi, quantity, unit, boq_item_id, activity_id, progress_entry_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [report.id, i + 1, wr.name, wr.qty, wr.unit, wr.boqId, wr.activityId ?? null, entryId],
    );
  }
  return { reportId: report.id, progressIds };
}

async function insertNcr(client, ctx, projectId, spec) {
  assertIn(spec.severity, ['MINOR', 'MAJOR', 'CRITICAL'], 'ncrs.severity');
  assertIn(spec.status || 'OPEN', ['OPEN', 'ACTION', 'VERIFY', 'CLOSED', 'VOID'], 'ncrs.status');
  const row = await one(client,
    `INSERT INTO ncrs (tenant_id, project_id, zone_id, code, title_vi, description, severity, status,
       raised_on, due_date, owner_id, root_cause, raised_by, closed_at, closed_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'${spec.status || 'OPEN'}',$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [ctx.tenantId, projectId, spec.zoneId ?? null, spec.code, spec.title, spec.description || null,
      spec.severity, d(spec.raisedOff), d(spec.dueOff), ctx.holderId, spec.rootCause || null,
      ctx.holderId, spec.closedOff != null ? inst(spec.closedOff) : null,
      spec.closedOff != null ? ctx.adminId : null, ctx.adminId]);
  await client.query(
    `INSERT INTO ncr_actions (tenant_id, ncr_id, seq, action_vi, responsible, due_date, status, completed_at, created_by)
     VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8)`,
    [ctx.tenantId, row.id, spec.action || 'Khắc phục và nghiệm thu lại',
      ctx.holderName, d(spec.dueOff), spec.status === 'CLOSED' ? 'DONE' : 'OPEN',
      spec.closedOff != null ? inst(spec.closedOff) : null, ctx.adminId],
  );
  return row.id;
}

async function insertIssue(client, ctx, projectId, spec) {
  const row = await one(client,
    `INSERT INTO issues (tenant_id, project_id, zone_id, title, body, category, severity, status, owner_user_id, due_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',$8,$9) RETURNING id`,
    [ctx.tenantId, projectId, spec.zoneId ?? null, spec.title, spec.body || null,
      spec.category || null, spec.severity, ctx.holderId, d(spec.dueOff)]);
  return row.id;
}

// ── Bố cục zone: lưới 0..100, polygon là mảng {x,y} (9999cq) ──────────────────
const QUADS = {
  A: [{ x: 0, y: 0 }, { x: 45, y: 0 }, { x: 45, y: 45 }, { x: 0, y: 45 }],
  B: [{ x: 55, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 45 }, { x: 55, y: 45 }],
  C: [{ x: 0, y: 55 }, { x: 45, y: 55 }, { x: 45, y: 100 }, { x: 0, y: 100 }],
  D: [{ x: 55, y: 55 }, { x: 100, y: 55 }, { x: 100, y: 100 }, { x: 55, y: 100 }],
};
const HALVES = {
  A: [{ x: 0, y: 0 }, { x: 48, y: 0 }, { x: 48, y: 100 }, { x: 0, y: 100 }],
  B: [{ x: 52, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 52, y: 100 }],
};
const zoneSpec = (code, layout) => ({
  code,
  nameVi: `Khu ${code} (demo)`,
  nameEn: `Zone ${code} (demo)`,
  polygon: (layout === 'quads' ? QUADS : HALVES)[code],
});

const stdBoq = (prefix) => [
  { code: `${prefix}-BOQ-01`, desc: 'Đào đất móng', unit: 'm3', qty: 1200, rate: 200000 },
  { code: `${prefix}-BOQ-02`, desc: 'Bê tông kết cấu', unit: 'm3', qty: 400, rate: 3000000 },
  { code: `${prefix}-BOQ-03`, desc: 'Cốt thép', unit: 'kg', qty: 15000, rate: 23000 },
  { code: `${prefix}-BOQ-04`, desc: 'Lắp đặt thiết bị', unit: 'bộ', qty: 120, rate: 8000000 },
];

async function seedZonesBoq(client, ctx, projectId, zones, boqSpecs) {
  const zoneIds = {};
  for (const z of zones) zoneIds[z.code] = await insertZone(client, ctx, projectId, z);
  const boqIds = {};
  const boqQty = {};
  for (const b of boqSpecs) {
    boqIds[b.code] = await insertBoq(client, ctx, projectId, b);
    boqQty[b.code] = b.qty;
  }
  return { zoneIds, boqIds, boqQty };
}

async function seedActivities(client, ctx, projectId, specs, maps) {
  const ids = {};
  for (const s of specs) {
    ids[s.code] = await insertActivity(client, ctx, projectId, {
      code: s.code, name: s.name, boqId: maps.boqIds[s.boq], zoneId: maps.zoneIds[s.zone],
      startOff: s.startOff, endOff: s.endOff, status: s.status,
    });
  }
  return ids;
}

// specs: [{boq, activity|null, frac, entryOff}] — qty = frac × contract_qty của BOQ.
async function seedVerified(client, ctx, projectId, specs, maps, actIds) {
  const ids = [];
  for (const s of specs) {
    ids.push(await insertVerified(client, ctx, projectId, {
      boqId: maps.boqIds[s.boq], activityId: s.activity ? actIds[s.activity] : null,
      qty: maps.boqQty[s.boq] * s.frac, entryOff: s.entryOff,
    }));
  }
  return ids;
}

async function seedPlainDaily(client, ctx, projectId, offsets, headcountFn) {
  for (const [i, off] of offsets.entries()) {
    await insertDailyReport(client, ctx, projectId, off, {
      manpower: [{ roleCode: 'THO', roleName: 'Thợ thi công', headcount: headcountFn(i) }],
    });
  }
}

// ── Từng dự án ────────────────────────────────────────────────────────────────

async function seedDemo01(client, ctx) {
  const projectId = await insertProject(client, ctx, {
    code: 'DEMO-01', nameVi: 'Demo 01 — Trung tâm logistics (đỏ)', nameEn: 'Demo 01 — Logistics hub (red)',
    startOff: -60, endOff: 30,
  });
  const boqSpecs = [
    { code: 'DEMO01-BOQ-01', desc: 'Đào đất móng', unit: 'm3', qty: 2000, rate: 180000 },
    { code: 'DEMO01-BOQ-02', desc: 'Bê tông lót móng', unit: 'm3', qty: 500, rate: 2500000 },
    { code: 'DEMO01-BOQ-03', desc: 'Cốt thép đài móng', unit: 'kg', qty: 20000, rate: 22000 },
    { code: 'DEMO01-BOQ-04', desc: 'Bê tông đài móng', unit: 'm3', qty: 800, rate: 3200000 },
    { code: 'DEMO01-BOQ-05', desc: 'Ống cấp nước', unit: 'm', qty: 3000, rate: 450000 },
    { code: 'DEMO01-BOQ-06', desc: 'Đèn chiếu sáng', unit: 'bộ', qty: 400, rate: 1800000 },
    { code: 'DEMO01-BOQ-07', desc: 'Sơn hoàn thiện', unit: 'm2', qty: 5000, rate: 120000 },
    { code: 'DEMO01-BOQ-08', desc: 'Cảnh quan', unit: 'm2', qty: 2000, rate: 300000 },
  ];
  const maps = await seedZonesBoq(client, ctx, projectId,
    ['A', 'B', 'C', 'D'].map((c) => zoneSpec(c, 'quads')), boqSpecs);
  // Chuỗi FS A1→A2→A3→A4: mỗi activity bắt đầu đúng ngày sau ngày kết thúc
  // kế hoạch của activity trước; A4 (điểm cuối chuỗi) planned_end = hôm nay-6.
  // A3 và A4 đều IN_PROGRESS và chưa đủ khối lượng ⇒ 2 activity quá hạn.
  const actIds = await seedActivities(client, ctx, projectId, [
    { code: 'A1', name: 'CP: đào đất móng', boq: 'DEMO01-BOQ-01', zone: 'A', startOff: -40, endOff: -27, status: 'IN_PROGRESS' },
    { code: 'A2', name: 'CP: bê tông lót', boq: 'DEMO01-BOQ-02', zone: 'A', startOff: -26, endOff: -19, status: 'IN_PROGRESS' },
    { code: 'A3', name: 'CP: cốt thép đài', boq: 'DEMO01-BOQ-03', zone: 'B', startOff: -18, endOff: -12, status: 'IN_PROGRESS' },
    { code: 'A4', name: 'CP: đổ bê tông đài', boq: 'DEMO01-BOQ-04', zone: 'B', startOff: -11, endOff: -6, status: 'IN_PROGRESS' },
    { code: 'B1', name: 'Sơn hoàn thiện khu C', boq: 'DEMO01-BOQ-07', zone: 'C', startOff: -35, endOff: -22, status: 'DONE' },
    { code: 'B2', name: 'Lắp ống cấp nước khu C', boq: 'DEMO01-BOQ-05', zone: 'C', startOff: -20, endOff: 5, status: 'IN_PROGRESS' },
    { code: 'B3', name: 'Lắp đèn chiếu sáng khu D', boq: 'DEMO01-BOQ-06', zone: 'D', startOff: -15, endOff: 10, status: 'IN_PROGRESS' },
    { code: 'B4', name: 'Cảnh quan khu C', boq: 'DEMO01-BOQ-08', zone: 'C', startOff: 2, endOff: 20, status: 'PLANNED' },
    { code: 'B5', name: 'Cảnh quan khu D', boq: 'DEMO01-BOQ-08', zone: 'D', startOff: 5, endOff: 28, status: 'PLANNED' },
    { code: 'B6', name: 'Nghiệm thu khu A', boq: 'DEMO01-BOQ-07', zone: 'A', startOff: 21, endOff: 27, status: 'PLANNED' },
    { code: 'B7', name: 'Vận hành chạy thử khu D', boq: 'DEMO01-BOQ-06', zone: 'D', startOff: 12, endOff: 24, status: 'PLANNED' },
    { code: 'B8', name: 'Hoàn thiện khu D', boq: 'DEMO01-BOQ-07', zone: 'D', startOff: 3, endOff: 18, status: 'PLANNED' },
    { code: 'B9', name: 'Đào đất khu C', boq: 'DEMO01-BOQ-01', zone: 'C', startOff: -33, endOff: -28, status: 'DONE' },
    { code: 'B10', name: 'Lắp đặt thiết bị khu B', boq: 'DEMO01-BOQ-05', zone: 'B', startOff: 8, endOff: 25, status: 'PLANNED' },
  ], maps);
  const directProgress = await seedVerified(client, ctx, projectId, [
    { boq: 'DEMO01-BOQ-01', activity: 'A1', frac: 1, entryOff: -21 },
    { boq: 'DEMO01-BOQ-02', activity: 'A2', frac: 0.8, entryOff: -14 },
    { boq: 'DEMO01-BOQ-03', activity: 'A3', frac: 0.5, entryOff: -8 },
    { boq: 'DEMO01-BOQ-04', activity: 'A4', frac: 0.4, entryOff: -3 },
    { boq: 'DEMO01-BOQ-07', activity: 'B1', frac: 1, entryOff: -24 },
  ], maps, actIds);

  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO01-SUB-01', type: 'SHOP_DRAWING', title: 'Bản vẽ kết cấu đài móng khu A',
    zoneId: maps.zoneIds.A, status: 'SUBMITTED', submittedOff: -10,
  });
  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO01-SUB-02', type: 'SHOP_DRAWING', title: 'Bản vẽ thép đài móng khu B',
    zoneId: maps.zoneIds.B, status: 'SUBMITTED', submittedOff: -10,
  });
  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO01-SUB-03', type: 'MATERIAL', title: 'Hồ sơ vật tư thép D16',
    zoneId: maps.zoneIds.C, status: 'SUBMITTED', submittedOff: -8,
  });
  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO01-SUB-04', type: 'SHOP_DRAWING', title: 'Bản vẽ mặt bằng khu C',
    zoneId: maps.zoneIds.C, status: 'APPROVED', submittedOff: -16, approvedOff: -4,
  });

  const proc = await insertProcurement(client, ctx, projectId, {
    warehouseCode: 'DEMO-WH-01', warehouseName: 'Kho công trường DEMO-01',
    mrCode: 'DEMO01-MR-01', poCode: 'DEMO01-PO-01', grnCode: 'DEMO01-GRN-01',
    zoneId: maps.zoneIds.A, boqId: maps.boqIds['DEMO01-BOQ-03'],
    materialCode: 'VT-DEMO-01', materialName: 'Thép cây D16', unit: 'kg',
    qty: 10000, unitPrice: 18000, orderOff: -14, expectedOff: -5, poStatus: 'ISSUED',
    receivedQty: 4000, receivedOff: -2,
  });

  await insertContractChain(client, ctx, projectId, {
    contractNo: 'DEMO01-HD-01', contractName: 'Hợp đồng thi công DEMO-01', signedOff: -50,
    totalValue: 5000000000, invoiceNo: 'DEMO01-INV-01', invoiceOff: -20, invoiceAmount: 1500000000,
    prNo: 'DEMO01-PR-01', requestOff: -15, prAmount: 1200000000, retentionAmount: 60000000,
    dueOff: -9, prStatus: 'APPROVED',
  });

  await insertNcr(client, ctx, projectId, {
    code: 'DEMO01-NCR-01', title: 'Bê tông phân tầng không đúng yêu cầu', zoneId: maps.zoneIds.A,
    severity: 'MAJOR', raisedOff: -8, dueOff: -3, description: 'Phát hiện tại nghiệm thu đài móng khu A.',
  });
  await insertNcr(client, ctx, projectId, {
    code: 'DEMO01-NCR-02', title: 'Thép chờ sai vị trí 1 hàng', zoneId: maps.zoneIds.B,
    severity: 'MINOR', raisedOff: -6, dueOff: -3, description: 'Lệch tim thép tại lưới B2 khu B.',
  });

  await insertIssue(client, ctx, projectId, {
    title: 'Chậm giao thép D16 làm trượt chuỗi đổ bê tông', zoneId: maps.zoneIds.B,
    severity: 'HIGH', category: 'Vật tư', dueOff: -2,
    body: 'PO DEMO01-PO-01 mới nhận 40%, chuỗi A3→A4 chờ vật tư.',
  });
  await insertIssue(client, ctx, projectId, {
    title: 'Thiếu nhân lực đợt 2 khu C', zoneId: maps.zoneIds.C,
    severity: 'MEDIUM', category: 'Nhân lực', dueOff: 2,
  });
  await insertIssue(client, ctx, projectId, {
    title: 'Cần xác nhận màu sơn hoàn thiện khu D', zoneId: maps.zoneIds.D,
    severity: 'LOW', category: 'Thiết kế', dueOff: 5,
  });

  // 10 ngày gần nhất (kể cả hôm nay), đều APPROVED: nhân lực thợ 8..14/ngày và
  // 2 dòng khối lượng/ngày gắn BOQ-05/B2 + BOQ-06/B3 (mỗi dòng một entry VERIFIED).
  let dailyProgress = 0;
  for (let i = 0; i < 10; i += 1) {
    const off = -9 + i;
    const { progressIds } = await insertDailyReport(client, ctx, projectId, off, {
      manpower: [
        { roleCode: 'THO', roleName: 'Thợ thi công', headcount: 8 + (i % 7) },
        { roleCode: 'PHU', roleName: 'Thợ phụ', headcount: 2 + (i % 2) },
      ],
      workRows: [
        { name: 'Lắp ống cấp nước khu C', boqId: maps.boqIds['DEMO01-BOQ-05'], activityId: actIds.B2, qty: 30, unit: 'm' },
        { name: 'Lắp đèn chiếu sáng khu D', boqId: maps.boqIds['DEMO01-BOQ-06'], activityId: actIds.B3, qty: 4, unit: 'bộ' },
      ],
    });
    dailyProgress += progressIds.length;
  }

  return {
    code: 'DEMO-01', label: 'đỏ', projectId,
    counts: {
      zones: 4, boq_items: 8, activities: 14,
      progress_entries: directProgress.length + dailyProgress,
      submittals: 4, purchase_orders: 1, goods_receipts: proc.grnId ? 1 : 0,
      ncrs: 2, issues: 3, daily_reports: 10, payment_requests: 1,
    },
  };
}

async function seedDemo02(client, ctx) {
  const projectId = await insertProject(client, ctx, {
    code: 'DEMO-02', nameVi: 'Demo 02 — Nhà máy nước (vàng)', nameEn: 'Demo 02 — Water plant (yellow)',
    startOff: -45, endOff: 90,
  });
  const maps = await seedZonesBoq(client, ctx, projectId,
    ['A', 'B'].map((c) => zoneSpec(c, 'halves')), stdBoq('DEMO02'));
  const actIds = await seedActivities(client, ctx, projectId, [
    { code: 'M1', name: 'Đào đất bể lắng', boq: 'DEMO02-BOQ-01', zone: 'A', startOff: -30, endOff: -18, status: 'DONE' },
    { code: 'M2', name: 'Đổ bê tông bể lắng', boq: 'DEMO02-BOQ-02', zone: 'A', startOff: -20, endOff: -2, status: 'IN_PROGRESS' },
    { code: 'M3', name: 'Lắp cốt thép bể', boq: 'DEMO02-BOQ-03', zone: 'B', startOff: -10, endOff: 15, status: 'IN_PROGRESS' },
    { code: 'M4', name: 'Sơn chống thấm bể', boq: 'DEMO02-BOQ-03', zone: 'B', startOff: 16, endOff: 35, status: 'PLANNED' },
    { code: 'M5', name: 'Lắp máy bơm trạm 1', boq: 'DEMO02-BOQ-04', zone: 'A', startOff: 36, endOff: 55, status: 'PLANNED' },
    { code: 'M6', name: 'Lắp thiết bị trạm 2', boq: 'DEMO02-BOQ-04', zone: 'B', startOff: -5, endOff: 25, status: 'IN_PROGRESS' },
    { code: 'M7', name: 'Đổ bê tông móng máy', boq: 'DEMO02-BOQ-02', zone: 'B', startOff: 3, endOff: 22, status: 'PLANNED' },
    { code: 'M8', name: 'San lấp mặt bằng', boq: 'DEMO02-BOQ-01', zone: 'B', startOff: 56, endOff: 75, status: 'PLANNED' },
  ], maps);
  // ~45%: (100 + 40 + 30 + 10) / 4 không trọng số.
  const progress = await seedVerified(client, ctx, projectId, [
    { boq: 'DEMO02-BOQ-01', activity: 'M1', frac: 1, entryOff: -19 },
    { boq: 'DEMO02-BOQ-02', activity: 'M2', frac: 0.4, entryOff: -4 },
    { boq: 'DEMO02-BOQ-03', activity: 'M3', frac: 0.3, entryOff: -6 },
    { boq: 'DEMO02-BOQ-04', activity: 'M6', frac: 0.1, entryOff: -2 },
  ], maps, actIds);

  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO02-SUB-01', type: 'SHOP_DRAWING', title: 'Bản vẽ bể lắng khu A',
    zoneId: maps.zoneIds.A, status: 'SUBMITTED', submittedOff: -4,
  });
  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO02-SUB-02', type: 'SHOP_DRAWING', title: 'Bản vẽ trạm bơm',
    zoneId: maps.zoneIds.B, status: 'APPROVED', submittedOff: -18, approvedOff: -6,
  });
  const proc = await insertProcurement(client, ctx, projectId, {
    warehouseCode: 'DEMO-WH-02', warehouseName: 'Kho công trường DEMO-02',
    mrCode: 'DEMO02-MR-01', poCode: 'DEMO02-PO-01', grnCode: 'DEMO02-GRN-01',
    zoneId: maps.zoneIds.A, boqId: maps.boqIds['DEMO02-BOQ-03'],
    materialCode: 'VT-DEMO-02', materialName: 'Cốt thép bể', unit: 'kg',
    qty: 8000, unitPrice: 22000, orderOff: -20, expectedOff: -5, poStatus: 'RECEIVED',
    receivedQty: 8000, receivedOff: -6,
  });
  await insertContractChain(client, ctx, projectId, {
    contractNo: 'DEMO02-HD-01', contractName: 'Hợp đồng thi công DEMO-02', signedOff: -44,
    totalValue: 2800000000, invoiceNo: 'DEMO02-INV-01', invoiceOff: -12, invoiceAmount: 900000000,
    prNo: 'DEMO02-PR-01', requestOff: -9, prAmount: 700000000,
    dueOff: 10, prStatus: 'APPROVED',
  });
  await insertNcr(client, ctx, projectId, {
    code: 'DEMO02-NCR-01', title: 'Mối nối chống thấm chưa đạt', zoneId: maps.zoneIds.A,
    severity: 'MINOR', raisedOff: -4, dueOff: 5, description: 'Chờ kiểm tra lại trước khi đổ bê tông đợt 2.',
  });
  await insertIssue(client, ctx, projectId, {
    title: 'Bản vẽ bể lắng chờ duyệt 4 ngày', zoneId: maps.zoneIds.A,
    severity: 'MEDIUM', category: 'Hồ sơ', dueOff: 1,
  });
  await seedPlainDaily(client, ctx, projectId, [-5, -4, -3, -2, -1], (i) => 10 + i);

  return {
    code: 'DEMO-02', label: 'vàng', projectId,
    counts: {
      zones: 2, boq_items: 4, activities: 8, progress_entries: progress.length,
      submittals: 2, purchase_orders: 1, goods_receipts: proc.grnId ? 1 : 0,
      ncrs: 1, issues: 1, daily_reports: 5, payment_requests: 1,
    },
  };
}

async function seedDemo03(client, ctx) {
  const projectId = await insertProject(client, ctx, {
    code: 'DEMO-03', nameVi: 'Demo 03 — Khu đô thị (xanh)', nameEn: 'Demo 03 — Urban area (green)',
    startOff: -30, endOff: 120,
  });
  const maps = await seedZonesBoq(client, ctx, projectId,
    ['A', 'B'].map((c) => zoneSpec(c, 'halves')), stdBoq('DEMO03'));
  const actIds = await seedActivities(client, ctx, projectId, [
    { code: 'G1', name: 'Đào đất đợt 1', boq: 'DEMO03-BOQ-01', zone: 'A', startOff: -25, endOff: -10, status: 'DONE' },
    { code: 'G2', name: 'Bê tông đợt 1', boq: 'DEMO03-BOQ-02', zone: 'A', startOff: -12, endOff: 18, status: 'IN_PROGRESS' },
    { code: 'G3', name: 'Cốt thép đợt 1', boq: 'DEMO03-BOQ-03', zone: 'B', startOff: -8, endOff: 25, status: 'IN_PROGRESS' },
    { code: 'G4', name: 'Lắp đặt đợt 2', boq: 'DEMO03-BOQ-04', zone: 'B', startOff: 20, endOff: 45, status: 'PLANNED' },
    { code: 'G5', name: 'Lắp đặt đợt 1', boq: 'DEMO03-BOQ-04', zone: 'A', startOff: -2, endOff: 30, status: 'IN_PROGRESS' },
    { code: 'G6', name: 'Bê tông đợt 2', boq: 'DEMO03-BOQ-02', zone: 'B', startOff: 19, endOff: 40, status: 'PLANNED' },
    { code: 'G7', name: 'Cốt thép đợt 2', boq: 'DEMO03-BOQ-03', zone: 'A', startOff: 26, endOff: 50, status: 'PLANNED' },
    { code: 'G8', name: 'Đào đất đợt 2', boq: 'DEMO03-BOQ-01', zone: 'B', startOff: -28, endOff: -20, status: 'DONE' },
  ], maps);
  // ~60%: (100 + 60 + 40 + 40) / 4 không trọng số.
  const progress = await seedVerified(client, ctx, projectId, [
    { boq: 'DEMO03-BOQ-01', activity: 'G1', frac: 1, entryOff: -11 },
    { boq: 'DEMO03-BOQ-02', activity: 'G2', frac: 0.6, entryOff: -3 },
    { boq: 'DEMO03-BOQ-03', activity: 'G3', frac: 0.4, entryOff: -5 },
    { boq: 'DEMO03-BOQ-04', activity: 'G5', frac: 0.4, entryOff: -1 },
  ], maps, actIds);

  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO03-SUB-01', type: 'SHOP_DRAWING', title: 'Bản vẽ đợt 1 khu A',
    zoneId: maps.zoneIds.A, status: 'APPROVED', submittedOff: -20, approvedOff: -5,
  });
  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO03-SUB-02', type: 'SHOP_DRAWING', title: 'Bản vẽ đợt 1 khu B',
    zoneId: maps.zoneIds.B, status: 'APPROVED', submittedOff: -16, approvedOff: -9,
  });
  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO03-SUB-03', type: 'MATERIAL', title: 'Hồ sơ vật tư đợt 1',
    zoneId: maps.zoneIds.A, status: 'APPROVED', submittedOff: -14, approvedOff: -7,
  });
  const proc = await insertProcurement(client, ctx, projectId, {
    warehouseCode: 'DEMO-WH-03', warehouseName: 'Kho công trường DEMO-03',
    mrCode: 'DEMO03-MR-01', poCode: 'DEMO03-PO-01', grnCode: 'DEMO03-GRN-01',
    zoneId: maps.zoneIds.B, boqId: maps.boqIds['DEMO03-BOQ-03'],
    materialCode: 'VT-DEMO-03', materialName: 'Cốt thép đợt 1', unit: 'kg',
    qty: 6000, unitPrice: 23000, orderOff: -25, expectedOff: -10, poStatus: 'RECEIVED',
    receivedQty: 6000, receivedOff: -11,
  });
  await insertContractChain(client, ctx, projectId, {
    contractNo: 'DEMO03-HD-01', contractName: 'Hợp đồng thi công DEMO-03', signedOff: -29,
    totalValue: 3200000000, invoiceNo: 'DEMO03-INV-01', invoiceOff: -16, invoiceAmount: 1100000000,
    prNo: 'DEMO03-PR-01', requestOff: -13, prAmount: 900000000, retentionAmount: 45000000,
    dueOff: -8, prStatus: 'PAID', paidOff: -9,
  });
  await seedPlainDaily(client, ctx, projectId, [-6, -5, -4, -3, -2, -1, 0], (i) => 12 + (i % 3));

  return {
    code: 'DEMO-03', label: 'xanh', projectId,
    counts: {
      zones: 2, boq_items: 4, activities: 8, progress_entries: progress.length,
      submittals: 3, purchase_orders: 1, goods_receipts: proc.grnId ? 1 : 0,
      ncrs: 0, issues: 0, daily_reports: 7, payment_requests: 1,
    },
  };
}

async function seedDemo04(client, ctx) {
  const projectId = await insertProject(client, ctx, {
    code: 'DEMO-04', nameVi: 'Demo 04 — Cầu đường (xanh/vàng)', nameEn: 'Demo 04 — Bridge road (green/amber)',
    startOff: -20, endOff: 60,
  });
  const maps = await seedZonesBoq(client, ctx, projectId,
    ['A', 'B'].map((c) => zoneSpec(c, 'halves')), stdBoq('DEMO04'));
  const actIds = await seedActivities(client, ctx, projectId, [
    { code: 'H1', name: 'Đào đắp nền đường', boq: 'DEMO04-BOQ-01', zone: 'A', startOff: -18, endOff: -6, status: 'DONE' },
    { code: 'H2', name: 'Bê tông mố cầu', boq: 'DEMO04-BOQ-02', zone: 'A', startOff: -10, endOff: 12, status: 'IN_PROGRESS' },
    { code: 'H3', name: 'Cốt thép dầm cầu', boq: 'DEMO04-BOQ-03', zone: 'B', startOff: -5, endOff: 20, status: 'IN_PROGRESS' },
    { code: 'H4', name: 'Lắp lan can cầu', boq: 'DEMO04-BOQ-04', zone: 'B', startOff: -3, endOff: 28, status: 'IN_PROGRESS' },
    { code: 'H5', name: 'Bê tông đợt 2', boq: 'DEMO04-BOQ-02', zone: 'B', startOff: 13, endOff: 32, status: 'PLANNED' },
    { code: 'H6', name: 'Cốt thép đợt 2', boq: 'DEMO04-BOQ-03', zone: 'A', startOff: 21, endOff: 40, status: 'PLANNED' },
    { code: 'H7', name: 'Lắp đặt đợt 2', boq: 'DEMO04-BOQ-04', zone: 'A', startOff: 29, endOff: 50, status: 'PLANNED' },
  ], maps);
  // 30%: (50 + 30 + 20 + 20) / 4 — đúng kế hoạch giữa kỳ.
  const progress = await seedVerified(client, ctx, projectId, [
    { boq: 'DEMO04-BOQ-01', activity: 'H1', frac: 0.5, entryOff: -7 },
    { boq: 'DEMO04-BOQ-02', activity: 'H2', frac: 0.3, entryOff: -3 },
    { boq: 'DEMO04-BOQ-03', activity: 'H3', frac: 0.2, entryOff: -2 },
    { boq: 'DEMO04-BOQ-04', activity: 'H4', frac: 0.2, entryOff: -1 },
  ], maps, actIds);

  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO04-SUB-01', type: 'SHOP_DRAWING', title: 'Bản vẽ mố cầu',
    zoneId: maps.zoneIds.A, status: 'APPROVED', submittedOff: -12, approvedOff: -3,
  });
  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO04-SUB-02', type: 'SHOP_DRAWING', title: 'Bản vẽ dầm cầu',
    zoneId: maps.zoneIds.B, status: 'SUBMITTED', submittedOff: -1,
  });
  const proc = await insertProcurement(client, ctx, projectId, {
    warehouseCode: 'DEMO-WH-04', warehouseName: 'Kho công trường DEMO-04',
    mrCode: 'DEMO04-MR-01', poCode: 'DEMO04-PO-01', grnCode: 'DEMO04-GRN-01',
    zoneId: maps.zoneIds.B, boqId: maps.boqIds['DEMO04-BOQ-03'],
    materialCode: 'VT-DEMO-04', materialName: 'Thép dầm cầu', unit: 'kg',
    qty: 5000, unitPrice: 24000, orderOff: -6, expectedOff: 12, poStatus: 'ISSUED',
  });
  await insertContractChain(client, ctx, projectId, {
    contractNo: 'DEMO04-HD-01', contractName: 'Hợp đồng thi công DEMO-04', signedOff: -19,
    totalValue: 2600000000, invoiceNo: 'DEMO04-INV-01', invoiceOff: -8, invoiceAmount: 800000000,
    prNo: 'DEMO04-PR-01', requestOff: -5, prAmount: 600000000,
    dueOff: 18, prStatus: 'APPROVED',
  });
  await seedPlainDaily(client, ctx, projectId, [-5, -4, -3, -2, -1, 0], (i) => 9 + (i % 4));

  return {
    code: 'DEMO-04', label: 'xanh/vàng', projectId,
    counts: {
      zones: 2, boq_items: 4, activities: 7, progress_entries: progress.length,
      submittals: 2, purchase_orders: 1, goods_receipts: proc.grnId ? 1 : 0,
      ncrs: 0, issues: 0, daily_reports: 6, payment_requests: 1,
    },
  };
}

async function seedDemo05(client, ctx) {
  const projectId = await insertProject(client, ctx, {
    code: 'DEMO-05', nameVi: 'Demo 05 — Đập thủy điện (tạm dừng)', nameEn: 'Demo 05 — Hydropower (suspended)',
    startOff: -90, endOff: 180, lifecycleState: 'SUSPENDED',
  });
  const maps = await seedZonesBoq(client, ctx, projectId,
    ['A', 'B'].map((c) => zoneSpec(c, 'halves')), stdBoq('DEMO05'));
  const actIds = await seedActivities(client, ctx, projectId, [
    { code: 'P1', name: 'Đào vai đập', boq: 'DEMO05-BOQ-01', zone: 'A', startOff: -30, endOff: 45, status: 'IN_PROGRESS' },
    { code: 'P2', name: 'Bê tông thân đập', boq: 'DEMO05-BOQ-02', zone: 'A', startOff: -25, endOff: 45, status: 'IN_PROGRESS' },
    { code: 'P3', name: 'Cốt thép thân đập', boq: 'DEMO05-BOQ-03', zone: 'B', startOff: -20, endOff: 45, status: 'IN_PROGRESS' },
    { code: 'P4', name: 'Lắp tổ máy 1', boq: 'DEMO05-BOQ-04', zone: 'B', startOff: 46, endOff: 90, status: 'PLANNED' },
    { code: 'P5', name: 'Lắp tổ máy 2', boq: 'DEMO05-BOQ-04', zone: 'B', startOff: 91, endOff: 140, status: 'PLANNED' },
    { code: 'P6', name: 'Đào đất lán trại', boq: 'DEMO05-BOQ-01', zone: 'B', startOff: -80, endOff: -50, status: 'DONE' },
  ], maps);
  // 25%: (40 + 30 + 20 + 10) / 4.
  const progress = await seedVerified(client, ctx, projectId, [
    { boq: 'DEMO05-BOQ-01', activity: 'P1', frac: 0.4, entryOff: -22 },
    { boq: 'DEMO05-BOQ-02', activity: 'P2', frac: 0.3, entryOff: -21 },
    { boq: 'DEMO05-BOQ-03', activity: 'P3', frac: 0.2, entryOff: -20 },
    { boq: 'DEMO05-BOQ-04', activity: null, frac: 0.1, entryOff: -20 },
  ], maps, actIds);

  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO05-SUB-01', type: 'SHOP_DRAWING', title: 'Bản vẽ thân đập (chờ duyệt từ khi tạm dừng)',
    zoneId: maps.zoneIds.A, status: 'SUBMITTED', submittedOff: -25,
  });
  const proc = await insertProcurement(client, ctx, projectId, {
    warehouseCode: 'DEMO-WH-05', warehouseName: 'Kho công trường DEMO-05',
    mrCode: 'DEMO05-MR-01', poCode: 'DEMO05-PO-01', grnCode: 'DEMO05-GRN-01',
    zoneId: maps.zoneIds.A, boqId: maps.boqIds['DEMO05-BOQ-03'],
    materialCode: 'VT-DEMO-05', materialName: 'Thép thân đập', unit: 'kg',
    qty: 9000, unitPrice: 21000, orderOff: -40, expectedOff: 30, poStatus: 'ISSUED',
  });
  await insertContractChain(client, ctx, projectId, {
    contractNo: 'DEMO05-HD-01', contractName: 'Hợp đồng thi công DEMO-05', signedOff: -85,
    totalValue: 9000000000, invoiceNo: 'DEMO05-INV-01', invoiceOff: -30, invoiceAmount: 1500000000,
    prNo: 'DEMO05-PR-01', requestOff: -24, prAmount: 1000000000,
    dueOff: 30, prStatus: 'APPROVED',
  });
  await insertIssue(client, ctx, projectId, {
    title: 'Tạm dừng thi công chờ bàn giao mặt bằng đợt 2', zoneId: maps.zoneIds.A,
    severity: 'HIGH', category: 'Tạm dừng', dueOff: 30,
    body: 'Nhật ký hiện trường dừng ở 20 ngày trước — độ tươi dữ liệu cố ý cũ.',
  });
  // Độ tươi cũ cố ý: nhật ký cuối cùng cách hôm nay đúng 20 ngày.
  await seedPlainDaily(client, ctx, projectId, [-24, -23, -22, -21, -20], (i) => 8 + i);

  return {
    code: 'DEMO-05', label: 'tạm dừng', projectId,
    counts: {
      zones: 2, boq_items: 4, activities: 6, progress_entries: progress.length,
      submittals: 1, purchase_orders: 1, goods_receipts: proc.grnId ? 1 : 0,
      ncrs: 0, issues: 1, daily_reports: 5, payment_requests: 1,
    },
  };
}

async function seedDemo06(client, ctx) {
  const projectId = await insertProject(client, ctx, {
    code: 'DEMO-06', nameVi: 'Demo 06 — Trường học (đã đóng)', nameEn: 'Demo 06 — School (closed)',
    startOff: -210, endOff: -10, status: 'CLOSED', closedOff: -3,
    closeReason: 'Nghiệm thu bàn giao hoàn thành; còn nghĩa vụ thanh toán giữ lại (demo).',
  });
  const boqSpecs = stdBoq('DEMO06').slice(0, 3);
  const maps = await seedZonesBoq(client, ctx, projectId,
    ['A', 'B'].map((c) => zoneSpec(c, 'halves')), boqSpecs);
  const actIds = await seedActivities(client, ctx, projectId, [
    { code: 'C1', name: 'Đào đất móng trường', boq: 'DEMO06-BOQ-01', zone: 'A', startOff: -180, endOff: -120, status: 'DONE' },
    { code: 'C2', name: 'Bê tông khung trường', boq: 'DEMO06-BOQ-02', zone: 'A', startOff: -119, endOff: -70, status: 'DONE' },
    { code: 'C3', name: 'Cốt thép mái', boq: 'DEMO06-BOQ-03', zone: 'B', startOff: -69, endOff: -30, status: 'DONE' },
    { code: 'C4', name: 'Hoàn thiện cuối', boq: 'DEMO06-BOQ-03', zone: 'B', startOff: -29, endOff: -15, status: 'DONE' },
    { code: 'C5', name: 'Đổ bê tông sân trường', boq: 'DEMO06-BOQ-02', zone: 'B', startOff: -14, endOff: -11, status: 'DONE' },
  ], maps);
  const progress = await seedVerified(client, ctx, projectId, [
    { boq: 'DEMO06-BOQ-01', activity: 'C1', frac: 1, entryOff: -121 },
    { boq: 'DEMO06-BOQ-02', activity: 'C2', frac: 1, entryOff: -71 },
    { boq: 'DEMO06-BOQ-03', activity: 'C3', frac: 1, entryOff: -31 },
  ], maps, actIds);

  await insertSubmittal(client, ctx, projectId, {
    code: 'DEMO06-SUB-01', type: 'SHOP_DRAWING', title: 'Bản vẽ khung trường (đã duyệt 2 đợt)',
    zoneId: maps.zoneIds.A, status: 'APPROVED', revisionOffs: [-60, -45], approvedOff: -40,
  });
  const proc = await insertProcurement(client, ctx, projectId, {
    warehouseCode: 'DEMO-WH-06', warehouseName: 'Kho công trường DEMO-06',
    mrCode: 'DEMO06-MR-01', poCode: 'DEMO06-PO-01', grnCode: 'DEMO06-GRN-01',
    zoneId: maps.zoneIds.A, boqId: maps.boqIds['DEMO06-BOQ-03'],
    materialCode: 'VT-DEMO-06', materialName: 'Thép mái trường', unit: 'kg',
    qty: 7000, unitPrice: 22000, orderOff: -90, expectedOff: -60, poStatus: 'RECEIVED',
    receivedQty: 7000, receivedOff: -61,
  });
  // Nghĩa vụ sau đóng: PR còn nợ quá hạn + retention của PR đã trả đến hạn chưa giải ngân.
  const firstChain = await insertContractChain(client, ctx, projectId, {
    contractNo: 'DEMO06-HD-01', contractName: 'Hợp đồng thi công DEMO-06', signedOff: -205,
    totalValue: 2400000000, invoiceNo: 'DEMO06-INV-01', invoiceOff: -25, invoiceAmount: 500000000,
    prNo: 'DEMO06-PR-01', requestOff: -12, prAmount: 400000000, retentionAmount: 20000000,
    dueOff: -2, prStatus: 'APPROVED',
  });
  await insertContractChain(client, ctx, projectId, {
    contractId: firstChain.contractId,
    contractNo: 'DEMO06-HD-01', contractName: 'Hợp đồng thi công DEMO-06', signedOff: -205,
    totalValue: 2400000000, invoiceNo: 'DEMO06-INV-02', invoiceOff: -30, invoiceAmount: 900000000,
    prNo: 'DEMO06-PR-02', requestOff: -24, prAmount: 800000000, retentionAmount: 40000000,
    dueOff: -18, prStatus: 'PAID', paidOff: -15, retentionDueOff: -1,
  });
  await insertNcr(client, ctx, projectId, {
    code: 'DEMO06-NCR-01', title: 'Vữa trát bong tại hành lang', zoneId: maps.zoneIds.B,
    severity: 'MINOR', status: 'CLOSED', raisedOff: -20, dueOff: -14, closedOff: -12,
    rootCause: 'Trộn vữa sai tỷ lệ; đã trát lại và nghiệm thu đạt.',
    description: 'Đã khắc phục trước bàn giao.',
  });
  await seedPlainDaily(client, ctx, projectId, [-12, -11, -10], (i) => 6 + i);

  return {
    code: 'DEMO-06', label: 'đã đóng', projectId,
    counts: {
      zones: 2, boq_items: 3, activities: 5, progress_entries: progress.length,
      submittals: 1, purchase_orders: 1, goods_receipts: proc.grnId ? 1 : 0,
      ncrs: 1, issues: 0, daily_reports: 3, payment_requests: 2,
    },
  };
}

const SEEDERS = [
  ['DEMO-01', seedDemo01],
  ['DEMO-02', seedDemo02],
  ['DEMO-03', seedDemo03],
  ['DEMO-04', seedDemo04],
  ['DEMO-05', seedDemo05],
  ['DEMO-06', seedDemo06],
];

// ── Xoá DEMO-* (con trước cha). Đọc-danh-mục-cột trước để bỏ qua bảng chưa có ──
async function deleteDemoProjects(client, tenantId) {
  const colRows = await all(client,
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`);
  const cols = new Set(colRows.map((r) => `${r.table_name}.${r.column_name}`));
  const projects = await all(client,
    `SELECT id, code FROM projects WHERE tenant_id = $1 AND code LIKE 'DEMO-%' ORDER BY code`, [tenantId]);
  const counts = {};
  if (!projects.length) return { projects, counts };
  const ids = projects.map((p) => Number(p.id));
  const byProject = (table) => [`DELETE FROM ${table} WHERE project_id = ANY($1)`, table, 'project_id'];
  const byParent = (child, col, parent, parentCol) => [
    `DELETE FROM ${child} WHERE ${col} IN (SELECT ${parentCol} FROM ${parent} WHERE project_id = ANY($1))`,
    child, col,
  ];
  const steps = [
    // Con của nhật ký ngày (phải trước progress_entries vì daily_work_items trỏ tới entry).
    byParent('daily_work_items', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_manpower', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_materials', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_acceptance', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_safety', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_recommendations', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_infos', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_photos', 'daily_report_id', 'daily_reports', 'id'),
    byParent('directives', 'issue_id', 'issues', 'id'),
    [`DELETE FROM submittal_reviews WHERE revision_id IN (SELECT r.id FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id WHERE s.project_id = ANY($1))`, 'submittal_reviews', 'revision_id'],
    byParent('submittal_transmittals', 'submittal_id', 'submittals', 'id'),
    byParent('submittal_revisions', 'submittal_id', 'submittals', 'id'),
    byParent('goods_receipt_lines', 'goods_receipt_id', 'goods_receipts', 'id'),
    byParent('purchase_order_lines', 'purchase_order_id', 'purchase_orders', 'id'),
    byParent('material_request_lines', 'material_request_id', 'material_requests', 'id'),
    byParent('qa_inspection_items', 'inspection_id', 'qa_inspections', 'id'),
    byParent('ncr_actions', 'ncr_id', 'ncrs', 'id'),
    byParent('hse_actions', 'incident_id', 'hse_incidents', 'id'),
    [`DELETE FROM approval_steps WHERE instance_id IN (SELECT id FROM approval_instances WHERE project_id = ANY($1))`, 'approval_steps', 'instance_id'],
    byProject('schedule_links'),
    byProject('progress_entries'),
    byProject('payments'),
    [`DELETE FROM payment_requests pr USING invoices i, contracts c WHERE pr.invoice_id = i.id AND i.contract_id = c.id AND c.project_id = ANY($1)`, 'payment_requests', 'invoice_id'],
    [`DELETE FROM invoices i USING contracts c WHERE i.contract_id = c.id AND c.project_id = ANY($1)`, 'invoices', 'contract_id'],
    byProject('contracts'),
    byProject('goods_receipts'),
    byProject('purchase_orders'),
    byProject('material_requests'),
    byProject('inventory_transactions'),
    byProject('submittals'),
    byProject('ncrs'),
    byProject('hse_incidents'),
    byProject('qa_inspections'),
    byProject('issues'),
    byProject('activities'),
    byProject('boq_items'),
    byProject('construction_schedule_items'),
    byProject('activity_metric_inputs'),
    byProject('work_items'),
    byProject('shop_drawings'),
    byProject('material_submittals'),
    byProject('materials'),
    byProject('approval_instances'),
    byProject('warehouses'),
    byProject('wbs'),
    byProject('daily_reports'),
    byProject('manpower_plans'),
    byProject('generic_sheets'),
    byProject('file_uploads'),
    byProject('pillar_gate_configs'),
    byProject('project_metric_policies'),
    byProject('project_members'),
    byProject('zones'),
  ];
  for (const [sql, table, col] of steps) {
    if (!cols.has(`${table}.${col}`)) continue;
    const r = await client.query(sql, [ids]);
    if (r.rowCount > 0) counts[table] = r.rowCount;
  }
  const delProjects = await client.query('DELETE FROM projects WHERE id = ANY($1)', [ids]);
  counts.projects = delProjects.rowCount;
  // Vendor demo dùng chung 6 dự án: chỉ xoá sau khi PO đã đi hết.
  const delVendors = await client.query(
    `DELETE FROM vendors WHERE tenant_id = $1 AND code LIKE 'DEMO-V-%'`, [tenantId]);
  if (delVendors.rowCount > 0) counts.vendors = delVendors.rowCount;
  return { projects, counts };
}

async function runDelete(ownerDb, tenantId) {
  const client = await ownerDb.getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await deleteDemoProjects(client, tenantId);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────
const ownerDb = getOwnerDb();
try {
  const admin = await ownerDb.prepare(
    `SELECT id, tenant_id, name FROM users WHERE email = 'admin@hbg.com' ORDER BY id LIMIT 1`,
  ).getAsync();
  if (!admin) {
    console.error('[demo-showcase-seed] Không tìm thấy user admin@hbg.com. Chạy setup/init trước (npm run setup) để bootstrap tenant + admin.');
    process.exit(1);
  }
  const tenantId = Number(admin.tenant_id);
  const adminId = Number(admin.id);
  const pm = await ownerDb.prepare(
    `SELECT id, name, role FROM users WHERE tenant_id = ? AND email = 'pm@hbg.com' ORDER BY id LIMIT 1`,
  ).getAsync(tenantId);
  const holderId = pm ? Number(pm.id) : adminId;
  const holderRole = pm?.role || 'admin';
  if (!pm) {
    console.log('[demo-showcase-seed] Không có pm@hbg.com trong tenant — người giữ việc submittal dùng admin (chỉ cảnh báo, vẫn seed được).');
  }

  const existing = await ownerDb.prepare(
    `SELECT code FROM projects WHERE tenant_id = ? AND code LIKE 'DEMO-%' ORDER BY code`,
  ).allAsync(tenantId);

  if (clean) {
    const { counts } = await runDelete(ownerDb, tenantId);
    console.log(`[demo-showcase-seed] --clean xong: đã xoá ${counts.projects || 0} dự án DEMO-*.`);
    for (const [table, n] of Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))) {
      console.log(`  ${table}: ${n}`);
    }
    await closeDb();
    process.exit(0);
  }

  if (existing.length && !force) {
    console.log(`[demo-showcase-seed] Đã có ${existing.length} dự án DEMO-* trong tenant (idempotent, không seed thêm): ${existing.map((p) => p.code).join(', ')}.`);
    console.log('  Dùng --force để xoá và tạo lại, hoặc --clean để xoá sạch.');
    await closeDb();
    process.exit(0);
  }

  if (existing.length && force) {
    const { counts } = await runDelete(ownerDb, tenantId);
    console.log(`[demo-showcase-seed] --force: đã xoá ${counts.projects || 0} dự án DEMO-* cũ trước khi seed lại.`);
  }

  // Probe zones.polygon (9999cq): thiếu cột thì zone vẫn tạo, polygon NULL.
  const probeClient = await ownerDb.getPool().connect();
  let hasPolygon = false;
  try {
    const probe = await one(probeClient,
      `SELECT 1 AS ok FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'zones' AND column_name = 'polygon' LIMIT 1`);
    hasPolygon = Boolean(probe);
  } finally {
    probeClient.release();
  }
  if (!hasPolygon) {
    console.log('[demo-showcase-seed] Cảnh báo: cột zones.polygon chưa có (migration 9999cq chưa áp dụng) — tạo zone với polygon NULL.');
  }

  // Vendor demo dùng chung: tìm-theo-mã rồi tạo nếu thiếu (idempotent).
  let vendor = await ownerDb.prepare(
    `SELECT id FROM vendors WHERE tenant_id = ? AND code = 'DEMO-V-01' ORDER BY id LIMIT 1`,
  ).getAsync(tenantId);
  if (!vendor) {
    vendor = await ownerDb.prepare(
      `INSERT INTO vendors (tenant_id, code, name, category, status)
       VALUES (?, 'DEMO-V-01', 'Công ty Vật tư Demo', 'Demo', 'ACTIVE'::master_status) RETURNING id`,
    ).getAsync(tenantId);
  }

  const holderName = pm?.name || admin.name || 'Quản trị viên';
  const ctx = {
    tenantId, adminId,
    pmId: pm ? Number(pm.id) : adminId,
    holderId, holderRole,
    holderName,
    hasPolygon,
    vendorId: Number(vendor.id),
  };

  console.log(`[demo-showcase-seed] Ngày nghiệp vụ: ${today}; tenant #${tenantId}; admin #${adminId}; người giữ việc #${holderId} (${holderName}, role=${holderRole}). Bắt đầu seed ${DEMO_CODES.length} dự án...`);
  const summaries = [];
  for (const [code, seedFn] of SEEDERS) {
    const client = await ownerDb.getPool().connect();
    try {
      await client.query('BEGIN');
      const summary = await seedFn(client, ctx);
      await client.query('COMMIT');
      summaries.push(summary);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`${code}: ${e.message}`);
    } finally {
      client.release();
    }
  }

  console.log('\n[demo-showcase-seed] Hoàn tất — bảng tổng hợp đã nạp:');
  console.log('  Mã        Mức độ     Zones BOQ Act Prog Sub  PO GRN NCR Issue Daily PR');
  for (const s of summaries) {
    const c = s.counts;
    const pad = (n, w) => String(n).padStart(w);
    console.log(`  ${s.code}  ${pad(s.label, 9)} ${pad(c.zones, 5)} ${pad(c.boq_items, 3)} ${pad(c.activities, 3)} ${pad(c.progress_entries, 4)} ${pad(c.submittals, 3)} ${pad(c.purchase_orders, 2)} ${pad(c.goods_receipts, 3)} ${pad(c.ncrs, 3)} ${pad(c.issues, 5)} ${pad(c.daily_reports, 5)} ${pad(c.payment_requests, 2)}`);
  }
  console.log('  Ghi chú: DEMO-01 chuỗi FS A1→A2→A3→A4 thể hiện bằng ngày kế hoạch liên tiếp (activities v2 không có bảng link; không tạo dòng legacy construction_schedule_items).');
  console.log('  Dọn sạch: node scripts/demo-showcase-seed.mjs --clean');
  await closeDb();
  process.exit(0);
} catch (e) {
  console.error(`[demo-showcase-seed] LỖI: ${e.message}`);
  await closeDb().catch(() => {});
  process.exit(1);
}
