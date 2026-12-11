#!/usr/bin/env node
import './lib/require-operation-target.mjs';
// Pha 9 — chuyển dữ liệu legacy sang mô hình v2, có kiểm đếm.
//
//   node scripts/migrate-legacy-v2.mjs                    # dry-run (mặc định)
//   node scripts/migrate-legacy-v2.mjs --apply --backup /path/pmo-....dump
//
// Nguyên tắc:
//   - Mặc định **không ghi**. `--apply` bắt buộc kèm `--backup <file>` còn tồn tại
//     và không rỗng; chuyển dữ liệu mà không có bản sao lưu là việc không được phép.
//   - Mỗi dòng nguồn rơi vào đúng một nhóm: `migrated`, `skipped` (đã chuyển trước
//     đó) hoặc `unmapped` kèm lý do. Tổng ba nhóm phải bằng tổng số dòng đọc được —
//     in ra để người chạy đối chiếu, không có dòng nào biến mất im lặng.
//   - Giá trị lạ (trạng thái, mã phản hồi duyệt) **không** bị đoán: đếm vào
//     `unmapped` với lý do, để người quyết định xử lý.
//   - Idempotent: khoá tự nhiên (mã `*-LEG-<id>` unique trong dự án) +
//     `ON CONFLICT DO NOTHING`; chạy lại chỉ báo `skipped`.
//   - Dry-run đọc cùng dữ liệu và cùng phép kiểm tồn tại như `--apply`, nên con số
//     nhìn thấy trước khi ghi là con số sẽ ghi.
//
// Ánh xạ thuần nằm ở `scripts/lib/legacy-map.mjs` để bài test dùng chung.
import { statSync } from 'node:fs';
import { getOwnerPool, closeDb } from '../backend/src/db/index.js';
import {
  legacyCode, legacyLevels, mapDailyReportStatus, mapMaterialPoStatus,
  mapMaterialStatus, mapScheduleStatus, shopDrawingLevels, submittalStatusFor,
} from './lib/legacy-map.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const arg = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const apply = flag('apply');
const tenantArg = arg('tenant');
const projectArg = arg('project');
const actorArg = arg('actor');
const vendorArg = arg('vendor');
const backupArg = arg('backup');
const jsonArg = arg('json');

const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

if (apply) {
  if (!backupArg) fail('--apply cần --backup <file>: không chuyển dữ liệu khi chưa có bản sao lưu');
  let size = 0;
  try { size = statSync(backupArg).size; } catch { fail(`không đọc được file backup: ${backupArg}`); }
  if (!size) fail(`file backup rỗng: ${backupArg}`);
}

const pool = getOwnerPool();
const client = await pool.connect();

// ── Đếm ────────────────────────────────────────────────────────────────────────
const emptyBucket = () => ({ total: 0, migrated: 0, skipped: 0, unmapped: 0, reasons: {}, warnings: {} });
const bucket = (report, name) => (report[name] ??= emptyBucket());
function unmapped(report, name, reason) {
  const b = bucket(report, name);
  b.unmapped += 1;
  b.reasons[reason] = (b.reasons[reason] || 0) + 1;
}
// Dòng vẫn chuyển được nhưng có phần dữ liệu không ánh xạ được (vd một cấp duyệt
// mang mã lạ). Đây là cảnh báo chất lượng dữ liệu, **không** phải dòng unmapped —
// nếu cộng vào `unmapped` thì tổng nhóm vượt quá số dòng và phép đếm tự mâu thuẫn.
function warn(report, name, reason) {
  const b = bucket(report, name);
  b.warnings[reason] = (b.warnings[reason] || 0) + 1;
}
function checkSum(report) {
  for (const [name, b] of Object.entries(report)) {
    if (b.total !== b.migrated + b.skipped + b.unmapped) {
      throw new Error(`đếm sai ở ${name}: total=${b.total} migrated=${b.migrated} skipped=${b.skipped} unmapped=${b.unmapped}`);
    }
  }
}

// ── Người thực hiện / nhà cung cấp ─────────────────────────────────────────────
async function resolveActor(tenantId) {
  if (actorArg) {
    const r = /^\d+$/.test(actorArg)
      ? await client.query('SELECT id FROM users WHERE id = $1 AND tenant_id = $2', [Number(actorArg), tenantId])
      : await client.query('SELECT id FROM users WHERE email = $1 AND tenant_id = $2', [actorArg, tenantId]);
    if (r.rows[0]) return r.rows[0].id;
    fail(`không tìm thấy người dùng ${actorArg} trong tenant ${tenantId}`);
  }
  const r = await client.query(
    `SELECT id FROM users WHERE tenant_id = $1
      ORDER BY (role = 'admin') DESC, is_ceo DESC, id ASC LIMIT 1`, [tenantId],
  );
  if (!r.rows[0]) fail(`tenant ${tenantId} chưa có người dùng — chạy init.js trước`);
  return r.rows[0].id;
}

async function resolveVendor(tenantId) {
  if (!vendorArg) return null;
  const r = /^\d+$/.test(vendorArg)
    ? await client.query('SELECT id FROM vendors WHERE id = $1 AND tenant_id = $2', [Number(vendorArg), tenantId])
    : await client.query('SELECT id FROM vendors WHERE code = $1 AND tenant_id = $2', [vendorArg, tenantId]);
  if (!r.rows[0]) fail(`không tìm thấy nhà cung cấp ${vendorArg} trong tenant ${tenantId}`);
  return r.rows[0].id;
}

/** WHERE theo phạm vi chạy; legacy không có tenant_id nên lọc qua projects. */
const scope = () => {
  const where = [];
  const params = [];
  if (tenantArg) { params.push(Number(tenantArg)); where.push(`p.tenant_id = $${params.length}`); }
  if (projectArg) { params.push(Number(projectArg)); where.push(`p.id = $${params.length}`); }
  return { sql: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
};

const exists = async (sql, params) => Boolean((await client.query(sql, params)).rows[0]);

const actorCache = new Map();
const actorByTenant = async (tenantId) => {
  if (!actorCache.has(tenantId)) actorCache.set(tenantId, await resolveActor(tenantId));
  return actorCache.get(tenantId);
};

// ── 1. shop_drawings → submittals ─────────────────────────────────────────────
// Mỗi dòng legacy = một submittal + bản sửa 1 (nếu đã trình) + review từng cấp
// đã có trong bql_l1..l5 + instance duyệt đóng/mở tương ứng.
async function migrateShopDrawings(report, write) {
  const s = scope();
  const rows = (await client.query(
    `SELECT sd.*, p.tenant_id FROM shop_drawings sd
       JOIN projects p ON p.id = sd.project_id${s.sql} ORDER BY sd.id`, s.params,
  )).rows;
  for (const row of rows) {
    const b = bucket(report, 'submittals');
    b.total += 1;
    if (!row.drawing_code) { unmapped(report, 'submittals', 'CODE_MISSING'); continue; }

    const { levels, unmapped: badLevels } = shopDrawingLevels(row);
    // Cấp duyệt lạ: vẫn chuyển phần còn lại nhưng ghi cảnh báo để người soát.
    for (const bad of badLevels) warn(report, 'submittals', bad.reason);
    const status = submittalStatusFor(row, levels);
    if (!status.value) { unmapped(report, 'submittals', status.reason); continue; }

    const already = await exists(
      'SELECT 1 FROM submittals WHERE project_id = $1 AND code = $2',
      [row.project_id, row.drawing_code],
    );
    if (already) { b.skipped += 1; continue; }
    if (!write) { b.migrated += 1; continue; }

    const actor = await actorByTenant(row.tenant_id);
    const withRevision = levels.length > 0 || status.value !== 'DRAFT';
    const submittal = (await client.query(
      `INSERT INTO submittals
         (tenant_id, project_id, zone_id, work_item_id, type, code, title_vi, title_en,
          status, current_revision_no, required_levels, submitted_at, approved_at, created_by, created_at)
       VALUES ($1,$2,$3,$4,'SHOP_DRAWING',$5,$6,$7,$8,$9,5,$10,$11,$12,COALESCE($13, now()))
       RETURNING id`,
      [row.tenant_id, row.project_id, row.zone_id, row.work_item_id, row.drawing_code,
        row.name_vi, row.name_en, status.value, withRevision ? 1 : 0,
        row.actual_submit_date, row.approval_date, actor, row.created_at],
    )).rows[0];

    let revisionId = null;
    if (withRevision) {
      revisionId = (await client.query(
        `INSERT INTO submittal_revisions (submittal_id, revision_no, note, submitted_at, submitted_by)
         VALUES ($1,1,$2,$3,$4) RETURNING id`,
        [submittal.id, `Chuyển từ shop_drawings#${row.id}`, row.actual_submit_date, actor],
      )).rows[0].id;
      for (const lv of levels) {
        await client.query(
          `INSERT INTO submittal_reviews (revision_id, level, reviewer_id, result, comment, reviewed_at)
           VALUES ($1,$2,NULL,$3,$4,COALESCE($5, now()))`,
          [revisionId, lv.level, lv.result, lv.comment, lv.reviewed_at],
        );
      }
      /************************************************************************
       * Instance duyệt: cấu hình cũ là 5 cấp BQL nên snapshot giữ đúng 5 cấp,
       * trạng thái suy ra từ trạng thái submittal. Nhờ vậy màn hình v2 hiện
       * đúng lịch sử thay vì trống, và vòng đang mở vẫn duyệt tiếp được.
       ***********************************************************************/
      const closed = ['APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED'].includes(status.value);
      // `approval_instances.status` chỉ có PENDING/APPROVED/REJECTED/CANCELLED;
      // APPROVED_WITH_COMMENTS là trạng thái của submittal, không phải của vòng.
      const instanceStatus = !closed ? 'PENDING' : status.value === 'REJECTED' ? 'REJECTED' : 'APPROVED';
      const instance = (await client.query(
        `INSERT INTO approval_instances
           (tenant_id, project_id, resource_type, resource_id, status, current_level,
            total_levels, levels, with_comments, created_by, started_by, started_at,
            closed_by, closed_at, close_reason)
         VALUES ($1,$2,'submittal',$3,$4,$5,5,$6::jsonb,$7,$8,$8,COALESCE($9, now()),
                 $10, $11, $12)
         RETURNING id`,
        [row.tenant_id, row.project_id, submittal.id, instanceStatus,
          closed ? Math.max(1, levels.length) : Math.min(5, levels.length + 1),
          JSON.stringify(legacyLevels(5)),
          levels.some((l) => l.result === 'APPROVED_WITH_COMMENTS'),
          actor, row.actual_submit_date,
          closed ? actor : null,
          closed ? (row.approval_date || row.actual_submit_date || new Date()) : null,
          status.value === 'REJECTED' ? (row.rejected_reason || 'Từ chối theo dữ liệu cũ') : null],
      )).rows[0];
      for (const lv of levels) {
        await client.query(
          `INSERT INTO approval_steps (tenant_id, instance_id, level, required_role, decision, decided_by, decided_at, comment)
           VALUES ($1,$2,$3,NULL,$4,NULL,COALESCE($5, now()),$6)`,
          [row.tenant_id, instance.id, lv.level, lv.result, lv.reviewed_at, lv.comment],
        );
      }
    }
    b.migrated += 1;
  }
}

// ── 2. materials → material_requests (+ PO khi có số PO và nhà cung cấp) ──────
// Dòng legacy không có khối lượng/đơn giá, nên dòng MR/PO ghi qty=1 và ghi rõ
// trong `note` rằng đây là chỗ giữ chỗ — không được coi là số liệu thật.
async function migrateMaterialSubmittals(report, write) {
  // MSB legacy (material_submittals) -> submittals v2 type MATERIAL.
  // Trước vòng 5 Batch E nhánh này không tồn tại: miền material_submittals
  // kẹt ở legacy trong khi shop/progress đã sang v2.
  const s = scope();
  const rows = (await client.query(
    `SELECT ms.*, p.tenant_id, m.name_vi AS material_name FROM material_submittals ms
       JOIN projects p ON p.id = ms.project_id
       LEFT JOIN materials m ON m.id = ms.material_id${s.sql} ORDER BY ms.id`, s.params,
  )).rows;
  const V2_STATUSES = new Set(['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING', 'APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED', 'IFC', 'AS_BUILT', 'VOID']);
  for (const row of rows) {
    const b = bucket(report, 'material_submittals');
    b.total += 1;
    if (!row.submittal_code) { unmapped(report, 'material_submittals', 'CODE_MISSING'); continue; }
    const status = V2_STATUSES.has(String(row.status || '').toUpperCase()) ? String(row.status).toUpperCase() : null;
    if (!status) { unmapped(report, 'material_submittals', `STATUS_${row.status || 'NULL'}`); continue; }
    const already = await exists(
      'SELECT 1 FROM submittals WHERE project_id = $1 AND code = $2',
      [row.project_id, row.submittal_code],
    );
    if (already) { b.skipped += 1; continue; }
    if (!write) { b.migrated += 1; continue; }
    const actor = await actorByTenant(row.tenant_id);
    const withRevision = status !== 'DRAFT';
    const submittal = (await client.query(
      `INSERT INTO submittals
         (tenant_id, project_id, zone_id, work_item_id, type, code, title_vi,
          status, current_revision_no, required_levels, submitted_at, approved_at, created_by, created_at)
       VALUES ($1,$2,NULL,$3,'MATERIAL',$4,$5,$6,$7,1,$8,$9,$10,COALESCE($11, now()))
       RETURNING id`,
      [row.tenant_id, row.project_id, row.work_item_id, row.submittal_code,
        row.material_name || row.submittal_code, status, withRevision ? 1 : 0,
        row.submitted_date, status === 'APPROVED' || status === 'APPROVED_WITH_COMMENTS' ? row.approved_date : null,
        actor, row.created_at],
    )).rows[0];
    if (withRevision) {
      await client.query(
        `INSERT INTO submittal_revisions (submittal_id, revision_no, note, submitted_at, submitted_by)
         VALUES ($1,1,$2,$3,$4)`,
        [submittal.id, `Chuyển từ material_submittals#${row.id}`, row.submitted_date, actor],
      );
    }
    b.migrated += 1;
  }
}

async function migrateMaterials(report, write) {
  const s = scope();
  const rows = (await client.query(
    `SELECT m.*, p.tenant_id FROM materials m
       JOIN projects p ON p.id = m.project_id${s.sql} ORDER BY m.id`, s.params,
  )).rows;
  for (const row of rows) {
    const b = bucket(report, 'material_requests');
    b.total += 1;
    const status = mapMaterialStatus(row.procurement_status);
    if (!status.value) { unmapped(report, 'material_requests', status.reason); continue; }

    const mrCode = legacyCode('MR', row.id);
    const already = await exists(
      'SELECT 1 FROM material_requests WHERE project_id = $1 AND code = $2',
      [row.project_id, mrCode],
    );

    // PO: chỉ khi dòng nguồn thực sự có số PO và có --vendor để gán nhà cung cấp.
    const poCode = legacyCode('PO', row.id);
    const needsPo = Boolean(row.po_number);
    const poBucket = bucket(report, 'purchase_orders');
    let vendorId = null;
    if (needsPo) {
      vendorId = await resolveVendor(row.tenant_id);
      const poExists = await exists(
        'SELECT 1 FROM purchase_orders WHERE project_id = $1 AND code = $2',
        [row.project_id, poCode],
      );
      if (poExists) { poBucket.skipped += 1; }
      else if (!vendorId) { poBucket.total += 1; unmapped(report, 'purchase_orders', 'PO_NO_VENDOR'); }
      else {
        const poStatus = mapMaterialPoStatus(row.procurement_status);
        if (!poStatus.value) { poBucket.total += 1; unmapped(report, 'purchase_orders', poStatus.reason); }
        else if (already) { poBucket.skipped += 1; }
        else { poBucket.total += 1; poBucket.migrated += 1; }
      }
    }

    if (already) { b.skipped += 1; continue; }
    if (!write) { b.migrated += 1; continue; }

    const actor = await actorByTenant(row.tenant_id);
    const note = [
      `Chuyển từ materials#${row.id}`,
      row.request_date_1 ? `yêu cầu 1: ${row.request_date_1}` : null,
      row.delivery_date_1 ? `giao 1: ${row.delivery_date_1}` : null,
      row.notes || null,
    ].filter(Boolean).join(' · ');
    const mr = (await client.query(
      `INSERT INTO material_requests
         (tenant_id, project_id, zone_id, code, need_date, priority, status, note,
          requested_by, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,'NORMAL',$6,$7,$8,$8,COALESCE($9, now()))
       RETURNING id`,
      [row.tenant_id, row.project_id, row.zone_id, mrCode, row.request_date_1,
        status.value, note, actor, row.created_at],
    )).rows[0];
    await client.query(
      `INSERT INTO material_request_lines
         (tenant_id, material_request_id, material_code, name_vi, unit, qty, note)
       VALUES ($1,$2,$3,$4,'(legacy)',1,$5)`,
      [row.tenant_id, mr.id, row.material_code || legacyCode('MAT', row.id),
        row.name_vi || row.name_en || `Vật tư #${row.id}`,
        'Dòng legacy không có khối lượng; qty=1 là chỗ giữ chỗ, cần nhập lại khối lượng thật'],
    );
    b.migrated += 1;

    if (!needsPo || !vendorId) continue;
    const poStatus = mapMaterialPoStatus(row.procurement_status);
    if (!poStatus.value) continue; // đã đếm unmapped ở trên
    const orderDate = row.po_issued_at ? new Date(row.po_issued_at).toISOString().slice(0, 10)
      : (row.request_date_1 || new Date(row.created_at).toISOString().slice(0, 10));
    let expected = row.expected_delivery_at || null;
    if (expected && expected < orderDate) expected = null; // CHECK expected_date >= order_date
    await client.query(
      `INSERT INTO purchase_orders
         (tenant_id, project_id, vendor_id, material_request_id, code, order_date, expected_date,
          status, note, issued_by, issued_at, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13, now()))`,
      [row.tenant_id, row.project_id, vendorId, mr.id, poCode, orderDate, expected,
        poStatus.value, `Chuyển từ materials#${row.id} (PO ${row.po_number})`,
        actor, row.po_issued_at, actor, row.created_at],
    );
    await client.query(
      `INSERT INTO purchase_order_lines
         (tenant_id, purchase_order_id, material_code, name_vi, unit, qty, unit_price, note)
       VALUES ($1,$2,$3,$4,'(legacy)',1,0,$5)`,
      [row.tenant_id, (await client.query('SELECT id FROM purchase_orders WHERE project_id = $1 AND code = $2', [row.project_id, poCode])).rows[0].id,
        row.material_code || legacyCode('MAT', row.id),
        row.name_vi || row.name_en || `Vật tư #${row.id}`,
        'Dòng legacy không có khối lượng/đơn giá; cần nhập lại'],
    );
  }
}

// ── 3. construction_schedule_items → activities ───────────────────────────────
async function migrateScheduleItems(report, write) {
  const s = scope();
  const rows = (await client.query(
    `SELECT csi.*, p.tenant_id FROM construction_schedule_items csi
       JOIN projects p ON p.id = csi.project_id${s.sql} ORDER BY csi.id`, s.params,
  )).rows;
  for (const row of rows) {
    const b = bucket(report, 'activities');
    b.total += 1;
    const status = mapScheduleStatus(row.status);
    if (!status.value) { unmapped(report, 'activities', status.reason); continue; }
    const code = legacyCode('ACT', row.id);
    const already = await exists(
      'SELECT 1 FROM activities WHERE project_id = $1 AND code = $2', [row.project_id, code],
    );
    if (already) { b.skipped += 1; continue; }
    if (!write) { b.migrated += 1; continue; }
    const actor = await actorByTenant(row.tenant_id);
    const duration = Number(row.plan_duration_days) > 0 ? Number(row.plan_duration_days) : null;
    // CHECK planned_end >= planned_start: dữ liệu cũ có dòng ngược thứ tự.
    const start = row.plan_start_date;
    const end = row.plan_end_date && start && row.plan_end_date < start ? null : row.plan_end_date;
    await client.query(
      `INSERT INTO activities
         (tenant_id, project_id, zone_id, code, name_vi, planned_start, planned_end,
          duration_days, status, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11, now()))`,
      [row.tenant_id, row.project_id, row.zone_id, code,
        row.name_vi || row.name_en || `Hạng mục #${row.id}`,
        start, end, duration, status.value, actor, row.created_at],
    );
    b.migrated += 1;
  }
}

// ── 4. daily_work_items → progress_entries (chỉ dòng có khối lượng) ───────────
async function migrateDailyWorkItems(report, write) {
  const s = scope();
  const rows = (await client.query(
    `SELECT dwi.*, dr.project_id, dr.report_date, dr.status AS report_status, p.tenant_id
       FROM daily_work_items dwi
       JOIN daily_reports dr ON dr.id = dwi.daily_report_id
       JOIN projects p ON p.id = dr.project_id${s.sql} ORDER BY dwi.id`, s.params,
  )).rows;
  for (const row of rows) {
    const b = bucket(report, 'progress_entries');
    b.total += 1;
    if (row.progress_entry_id) { b.skipped += 1; continue; }
    const qty = Number(row.quantity);
    if (!Number.isFinite(qty) || qty <= 0) { unmapped(report, 'progress_entries', 'NO_QUANTITY'); continue; }
    if (!row.boq_item_id) { unmapped(report, 'progress_entries', 'NO_BOQ_ITEM'); continue; }
    const status = mapDailyReportStatus(row.report_status);
    if (!status.value) { unmapped(report, 'progress_entries', status.reason); continue; }
    if (!write) { b.migrated += 1; continue; }
    const actor = await actorByTenant(row.tenant_id);
    const submitted = status.value !== 'DRAFT';
    const verified = status.value === 'VERIFIED';
    const ins = await client.query(
      `INSERT INTO progress_entries
         (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty, note, status,
          submitted_by, submitted_at, verified_by, verified_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id`,
      [row.tenant_id, row.project_id, row.boq_item_id, row.activity_id, row.report_date, qty,
        `Chuyển từ daily_work_items#${row.id}; đối chiếu đơn vị với BOQ`,
        status.value, submitted ? actor : null, submitted ? row.report_date : null,
        verified ? actor : null, verified ? row.report_date : null, actor],
    );
    await client.query('UPDATE daily_work_items SET progress_entry_id = $1 WHERE id = $2',
      [ins.rows[0].id, row.id]);
    b.migrated += 1;
  }
}

// ── Chạy ──────────────────────────────────────────────────────────────────────
const report = {};
try {
  if (apply) await client.query('BEGIN');
  await migrateShopDrawings(report, apply);
  await migrateMaterialSubmittals(report, apply);
  await migrateMaterials(report, apply);
  await migrateScheduleItems(report, apply);
  await migrateDailyWorkItems(report, apply);
  checkSum(report);
  if (apply) await client.query('COMMIT');
} catch (e) {
  if (apply) await client.query('ROLLBACK');
  console.error(`✗ ${e.message}`);
  process.exitCode = 1;
  throw e;
} finally {
  client.release();
  await closeDb();
}

const summary = {
  mode: apply ? 'apply' : 'dry-run',
  scope: { tenant: tenantArg ? Number(tenantArg) : null, project: projectArg ? Number(projectArg) : null },
  entities: report,
};
console.log(`\n=== Legacy → v2 (${summary.mode}) ===`);
for (const [name, b] of Object.entries(report)) {
  const reasons = Object.entries(b.reasons).map(([k, n]) => `${k}=${n}`).join(', ');
  const warnings = Object.entries(b.warnings || {}).map(([k, n]) => `${k}=${n}`).join(', ');
  console.log(`${name.padEnd(18)} total=${b.total}  migrated=${b.migrated}  skipped=${b.skipped}  unmapped=${b.unmapped}${reasons ? `  [${reasons}]` : ''}${warnings ? `  (cảnh báo: ${warnings})` : ''}`);
}
const totals = Object.values(report).reduce((acc, b) => ({
  total: acc.total + b.total, migrated: acc.migrated + b.migrated,
  skipped: acc.skipped + b.skipped, unmapped: acc.unmapped + b.unmapped,
}), { total: 0, migrated: 0, skipped: 0, unmapped: 0 });
console.log(`TỔNG               total=${totals.total}  migrated=${totals.migrated}  skipped=${totals.skipped}  unmapped=${totals.unmapped}`);
if (!apply) console.log('(dry-run: chưa ghi gì. Thêm --apply --backup <file> để chạy thật.)');
else console.log('✓ Đã ghi trong một transaction.');

if (jsonArg) {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  mkdirSync(dirname(jsonArg), { recursive: true });
  writeFileSync(jsonArg, JSON.stringify(summary, null, 2));
  console.log(`Receipt: ${jsonArg}`);
}
