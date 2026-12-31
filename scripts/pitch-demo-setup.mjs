#!/usr/bin/env node
// Opt-in investor/competition pitch showcase seeder & multi-format upload pack generator.
//
// Creates flagship project `PITCH-2026` ("Tổ hợp Tháp Tài chính Saigon Horizon")
// AND clean upload sandbox project `PITCH-LIVE` ("Khu Đô thị Ven Sông — Demo Nạp Dữ Liệu Trực Tiếp")
// anchored dynamically to businessToday() across all 4 pillars (v2 + CPM schedule links
// + baselines + QA/NCR/HSE + RFIs + Issues + AP/AR + Obligations + 4-file Lineage), without
// touching DEMO-01..06 or BTE-WP4-HBC. Also generates 7 ready-to-upload files in
// `data/pitch-demo-pack/` covering all 4 pillars + CSV + Batch ZIP and validates via INGESTORS.
//
// Usage:
//   DATABASE_URL=postgresql://pmo_user:<pwd>@127.0.0.1:5433/pmo node scripts/pitch-demo-setup.mjs
//   DATABASE_URL=... node scripts/pitch-demo-setup.mjs --force
//   DATABASE_URL=... node scripts/pitch-demo-setup.mjs --clean
//   node scripts/pitch-demo-setup.mjs --pack-only [outDir]

import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { needSync } from '../backend/src/lib/optional-dep.js';
import { businessToday, addDaysStr, dateOnlyToInstant } from '../backend/src/lib/dates.js';
import { classifyFile } from '../backend/src/lib/classify.js';
import { storage } from '../backend/src/lib/storage.js';
import { createBaselineVersion } from '../backend/src/lib/baseline.js';
import { INGESTORS } from '../backend/src/services/ingest/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const force = argv.includes('--force');
const clean = argv.includes('--clean');
const packOnly = argv.includes('--pack-only');

if (argv.includes('--help') || argv.includes('-h')) {
  console.log('Usage: node scripts/pitch-demo-setup.mjs [--force|--clean|--pack-only [dir]]');
  process.exit(0);
}

const positionalDir = argv.find((a) => !a.startsWith('-'));
const PACK_DIR = positionalDir || join(ROOT, 'data', 'pitch-demo-pack');

const xlsx = needSync('xlsx');
const bcrypt = needSync('bcryptjs');
const today = businessToday();
const d = (off) => addDaysStr(today, off);
const inst = (off) => dateOnlyToInstant(d(off));
const vn = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const vd = (off) => vn(d(off));

// ── Minimal UTF-8 Stored ZIP builder (compatible with backend/src/lib/zipread.js) ──
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(String(e.name).replace(/\\/g, '/'), 'utf8');
    const dataBuf = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const crc = crc32(dataBuf) >>> 0;

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);      // version needed
    lh.writeUInt16LE(0x0800, 6);  // UTF-8 filename flag
    lh.writeUInt16LE(0, 8);       // method 0 = stored
    lh.writeUInt16LE(0, 10);      // mod time
    lh.writeUInt16LE(0x5421, 12); // mod date
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    localParts.push(lh, nameBuf, dataBuf);

    // Central directory header (46 bytes + name)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5421, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(dataBuf.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);

    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function makeWorkbookBuffer(sheets) {
  const wb = xlsx.utils.book_new();
  for (const { name, aoa } of sheets) {
    const ws = xlsx.utils.aoa_to_sheet(aoa);
    ws['!cols'] = (aoa[0] || aoa[1] || []).map((_, idx) => ({ wch: idx === 1 ? 38 : 18 }));
    xlsx.utils.book_append_sheet(wb, ws, name);
  }
  return Buffer.from(xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

// ── Build 7-file Pitch Demo Pack (covers all 4 pillars + CSV + Batch ZIP) ──
export async function generatePitchDemoPack(outDir = PACK_DIR) {
  mkdirSync(outDir, { recursive: true });
  for (const legacyName of [
    '01_Tien_do_Primavera_SaigonHorizon.xlsx',
    '02_Shopdrawing_ThapA_BoSung.xlsx',
    '03_Vat_tu_Cung_ung_BoSung.xlsx',
    '04_Theo_doi_Vat_tu_Khong_STT.csv',
    '05_Danh_sach_Thau_phu_BoSung.xlsx',
    '06_Bo_ho_so_Batch_Upload.zip',
  ]) {
    const p = join(outDir, legacyName);
    if (existsSync(p)) unlinkSync(p);
  }
  const files = [];

  // 1) Pillar 1: Vietnamese Shopdrawing register
  const buf1 = makeWorkbookBuffer([{
    name: 'SHOP THAP A',
    aoa: [
      ['SAIGON HORIZON — ĐỢT TRÌNH BẢN VẼ SHOP BỔ SUNG THÁP A'],
      ['STT', 'Mã hiệu', 'Tên bản vẽ', 'Ngày dự kiến trình', 'Ngày thực tế trình', 'Lần 1', 'BQL phản hồi', 'Ngày phản hồi', 'Ngày phê duyệt', 'Ghi chú'],
      [1, 'SH-SHD-101', 'Mặt bằng trục đứng MEP tầng 12 Tháp A (Rev 02)', vd(-8), vd(-6), null, 'C', null, null, 'Chờ duyệt TVGS — bổ sung xử lý clash'],
      [2, 'SH-SHD-102', 'Chi tiết bệ máy Chiller tầng kỹ thuật mái', vd(-6), vd(-5), null, 'A', vd(-2), vd(-1), 'Đã duyệt — đạt chuẩn kỹ thuật'],
      [3, 'SH-SHD-103', 'Sơ đồ cấp nguồn dự phòng thang máy Tháp A', vd(-3), null, null, null, null, null, 'Chuẩn bị trình TVGS'],
    ],
  }]);
  const f1 = join(outDir, '01_Shopdrawing_ThapA_BoSung.xlsx');
  writeFileSync(f1, buf1);

  // 2) Pillar 2: Vietnamese Material Supply register (also mirrors DRAFT Material Request!)
  const buf2 = makeWorkbookBuffer([{
    name: 'VẬT TƯ THÁP A',
    aoa: [
      ['SAIGON HORIZON — TIẾN ĐỘ CUNG ỨNG VẬT TƯ BỔ SUNG THÁP A'],
      ['Mã hiệu', 'Tên vật tư', 'Số HĐ', 'Nhà cung cấp', 'Nhãn hiệu', 'Yêu cầu số', 'Lần giao', 'Thời gian giao', 'Ngày yêu cầu', 'Ngày ký hợp đồng', 'Ngày dự kiến về', 'Ngày thực tế giao', 'Nghiệm thu', 'Status', 'Ghi chú'],
      ['VT-SH-101', 'Tủ RMU trung thế 24kV Schneider', 'SH-HD-MEP02', 'Thiết bị Điện Phương Nam', 'Schneider', 'YCVT-101', 1, null, vd(-14), vd(-12), vd(4), null, '', 'PO Issued', 'Đang vận chuyển cảng Cát Lái'],
      ['VT-SH-102', 'Ống đồng cách nhiệt dàn VRV/Chiller', 'SH-HD-MEP02', 'Thiết bị Điện Phương Nam', 'Hailiang', 'YCVT-102', 1, null, vd(-18), vd(-16), vd(-3), vd(-2), 'PASS', 'Đã giao', 'Đã nhập kho B1'],
      ['VT-SH-103', 'Van cân bằng áp lực DN150', 'SH-HD-MEP02', 'Thiết bị Điện Phương Nam', 'Honeywell', 'YCVT-103', 1, null, vd(-6), vd(-5), vd(9), null, '', 'Requested', 'Chờ xác nhận lịch tàu'],
    ],
  }]);
  const f2 = join(outDir, '02_Vat_tu_Cung_ung_BoSung.xlsx');
  writeFileSync(f2, buf2);

  // 3) Pillar 3: English Primavera/MS Project-style XLSX (triggers Foundry Schema Profiler auto-detection)
  const buf3 = makeWorkbookBuffer([{
    name: 'ScheduleExport',
    aoa: [
      ['Task ID', 'Activity Name', 'Start', 'Finish', '% Complete', 'Duration'],
      ['SH-NEW-01', 'Lắp đặt tủ điện phân phối tầng 12 Tháp A', d(-5), d(10), 45, 16],
      ['SH-NEW-02', 'Kéo cáp trục đứng MEP tầng 12-20 Tháp A', d(2), d(20), 20, 19],
      ['SH-NEW-03', 'Thử áp đường ống Chiller tầng hầm B1', d(6), d(18), 0, 13],
      ['SH-NEW-04', 'Nghiệm thu phòng máy lạnh trung tâm', d(19), d(28), 0, 10],
    ],
  }]);
  const f3 = join(outDir, '03_Tien_do_Primavera_SaigonHorizon.xlsx');
  writeFileSync(f3, buf3);

  // 4) Pillar 4 (AP): Supplier Payment schedule (clean commit -> contracts + invoices + PENDING payment_requests)
  const buf4 = makeWorkbookBuffer([{
    name: 'S&P NCC',
    aoa: [
      ['SAIGON HORIZON — HỒ SƠ ĐỀ NGHỊ THANH TOÁN NHÀ CUNG CẤP (AP)'],
      ['Mã hiệu', 'Tên vật tư', 'Số HĐ', 'Nhà cung cấp', 'Yêu cầu số', 'Lần giao', 'Ngày ký hợp đồng', 'Ngày thực tế giao', 'Giá trị HĐ', 'Tạm ứng', 'Giá trị còn lại', 'Giao đầy đủ hồ sơ', 'Ngày đến hạn', 'Ngày thực tế TT'],
      ['AP-SH-201', 'Tủ RMU trung thế 24kV Schneider (Đợt 1)', 'SH-HD-MEP02', 'Thiết bị Điện Phương Nam', 'PR-IMP-201', 1, vd(-20), vd(-5), 1450000000, 435000000, 1015000000, vd(-4), vd(7), null],
      ['AP-SH-202', 'Cáp động lực chống cháy LS-Vina (Đợt 2)', 'SH-HD-MEP02', 'Thiết bị Điện Phương Nam', 'PR-IMP-202', 1, vd(-20), vd(-3), 890000000, 0, 890000000, vd(-2), vd(-1), null],
      ['AP-SH-203', 'Hệ thống van & khớp nối Chiller B1', 'SH-HD-MEP03', 'Cơ điện Đông Nam', 'PR-IMP-203', 1, vd(-15), vd(-2), 620000000, 0, 620000000, vd(-1), vd(10), null],
    ],
  }]);
  const f4 = join(outDir, '04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx');
  writeFileSync(f4, buf4);

  // 5) Pillar 4 (AR): Client Receivables & IPC Schedule (Sum sheet + Chi tiết AR sheet)
  const buf5 = makeWorkbookBuffer([
    {
      name: 'Sum',
      aoa: [
        ['BẢNG TỔNG HỢP CÔNG NỢ PHẢI THU CHỦ ĐẦU TƯ (AR)'],
        ['STT', 'Tên dự án', 'Tên khách hàng', 'Giá trị HĐ', 'Giá trị quyết toán', 'Đã thanh toán', 'Còn lại', 'Đã xuất HĐ', 'Đến hạn', 'Dự báo Đợt 1', 'Dự báo Đợt 2', 'Nợ hóa đơn', 'Ghi chú'],
        [1, 'Khu Đô thị Ven Sông — Gói MEP & Kết cấu', 'Tập đoàn Phát triển Hạ tầng Nam Bộ', 95000000000, 32000000000, 24000000000, 71000000000, 30000000000, 6000000000, 12000000000, 18000000000, 6000000000, 'Đợt 2 chờ xác nhận IPC'],
      ],
    },
    {
      name: 'Chi tiết AR',
      aoa: [
        ['CHI TIẾT HỢP ĐỒNG & HÓA ĐƠN PHẢI THU CĐT'],
        ['STT', 'Nội dung đợt thanh toán', 'Số hợp đồng', 'Ngày ký', 'Giá trị hợp đồng', 'Giá trị quyết toán', 'Hóa đơn', null, null, 'Tạm ứng / Thanh toán', null, null],
        [null, null, null, null, null, null, 'Ngày HĐ', 'Số HĐ', 'Giá trị', 'Ngày TT', 'Số CT', 'Giá trị'],
        [1, 'Đợt 1 — Tạm ứng & Hoàn thành phần ngầm', 'HD-AR-01', vd(-45), 95000000000, 32000000000, vd(-30), 'INV-AR-01', 24000000000, vd(-20), 'UNC-01', 24000000000],
        [2, 'Đợt 2 — Nghiệm thu kết cấu Tháp A', 'HD-AR-01', vd(-45), null, null, vd(-4), 'INV-AR-02', 6000000000, null, null, null],
      ],
    },
  ]);
  const f5 = join(outDir, '05_Cong_no_CDT_AR_SaigonHorizon.xlsx');
  writeFileSync(f5, buf5);

  // 6) Headered CSV without STT integer col (adaptive CSV ingest)
  const csv6 = [
    'code,name,zone,qty,unit,due_date',
    `SH-CSV-01,Cáp nguồn XLPE 4x240mm2 Tháp A,THAP-A,1200,m,${d(5)}`,
    `SH-CSV-02,Tủ tụ bù hạ thế 800kVAR Khối đế,PODIUM,2,bộ,${d(8)}`,
    `SH-CSV-03,Đầu báo khói địa chỉ tầng 12-18,THAP-A,180,cái,${d(3)}`,
    `SH-CSV-04,Máng cáp sơn tĩnh điện 400x100,THAP-B,450,m,${d(12)}`,
  ].join('\n') + '\n';
  const f6 = join(outDir, '06_Theo_doi_Vat_tu_Khong_STT.csv');
  writeFileSync(f6, csv6, 'utf8');

  // 7) Batch ZIP containing a valid schedule XLSX + a PDF attachment + a visual diagram XLSX
  const zipSched = makeWorkbookBuffer([{
    name: 'TĐ PODIUM',
    aoa: [
      ['TIẾN ĐỘ KHỐI ĐẾ THƯƠNG MẠI — SAIGON HORIZON'],
      ['STT', 'Hạng mục', 'Ngày bắt đầu', '% hoàn thành', 'Tình trạng', 'Ngày kết thúc'],
      [1, 'Hoàn thiện sảnh đón Khối đế', vd(-6), 0.75, 'Đang thi công', vd(10)],
      [2, 'Lắp thang cuốn sảnh trung tâm', vd(1), 0.35, 'Đang thi công', vd(18)],
    ],
  }]);
  const zipDiag = makeWorkbookBuffer([{
    name: 'SƠ ĐỒ CÂY',
    aoa: [[null], [null, '1290']],
  }]);
  const zipBuf = buildZip([
    { name: 'TIẾN ĐỘ THI CÔNG/MEP-SH-CSP-PODIUM.xlsx', data: zipSched },
    { name: 'TIẾN ĐỘ SHOP/Ban_ve_tham_khao_ThapA.pdf', data: Buffer.from('%PDF-1.4\n% Saigon Horizon Pitch Reference Drawing\n%%EOF\n', 'utf8') },
    { name: 'FILE START.xlsx', data: zipDiag },
  ]);
  const f7 = join(outDir, '07_Bo_ho_so_Batch_Upload.zip');
  writeFileSync(f7, zipBuf);

  // Validate every tabular file parses with >0 rows (and 0 errors) via real INGESTORS
  const checks = [
    { file: f1, docType: 'shop_drawing' },
    { file: f2, docType: 'material_supply' },
    { file: f3, docType: 'construction_schedule' },
    { file: f4, docType: 'supplier_payment' },
    { file: f5, docType: 'payment_ar' },
    { file: f6, docType: 'work_management' },
  ];
  for (const ch of checks) {
    const parsed = await INGESTORS[ch.docType].parse(ch.file, { tenantId: 1, projectId: 1 });
    if (!parsed || (parsed.totalRows || 0) <= 0) {
      throw new Error(`Pitch pack validation failed: ${ch.file} (${ch.docType}) parsed totalRows=${parsed?.totalRows}`);
    }
    const c = classifyFile(ch.file, ch.file.split('/').pop());
    files.push({ file: ch.file, docType: ch.docType, classifiedAs: c.docType, parsedRows: parsed.totalRows });
  }
  files.push({ file: f7, docType: 'zip_batch', classifiedAs: 'batch(xlsx+pdf+diagram)', parsedRows: 3 });
  return { outDir, files };
}

// ── Delete PITCH-2026 & PITCH-LIVE safely (child tables before parent) ──
async function deletePitchProject(client, tenantId) {
  const colsRows = await client.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`);
  const cols = new Set(colsRows.rows.map((r) => `${r.table_name}.${r.column_name}`));
  const projs = await client.query(`SELECT id, code FROM projects WHERE tenant_id = $1 AND code IN ('PITCH-2026', 'PITCH-LIVE')`, [tenantId]);
  if (!projs.rows.length) return { deleted: 0 };
  const ids = projs.rows.map((r) => Number(r.id));

  const byProject = (table) => [`DELETE FROM ${table} WHERE project_id = ANY($1)`, table, 'project_id'];
  const byParent = (child, col, parent, parentCol) => [
    `DELETE FROM ${child} WHERE ${col} IN (SELECT ${parentCol} FROM ${parent} WHERE project_id = ANY($1))`,
    child, col,
  ];
  const steps = [
    byParent('daily_work_items', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_manpower', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_materials', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_acceptance', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_safety', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_recommendations', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_infos', 'daily_report_id', 'daily_reports', 'id'),
    byParent('daily_photos', 'daily_report_id', 'daily_reports', 'id'),
    byParent('directives', 'issue_id', 'issues', 'id'),
    byProject('directives'),
    byProject('notifications'),
    byProject('attention_digest_runs'),
    byProject('report_schedules'),
    byProject('erp_push_log'),
    byProject('project_period_closes'),
    byProject('suspension_members'),
    byProject('project_suspensions'),
    byProject('data_readiness_drafts'),
    byProject('planner_recovery_certifications'),
    byProject('planner_department_deadlines'),
    byProject('planner_kpi_bindings'),
    byProject('planner_resource_inputs'),
    byProject('work_item_productivity'),
    byProject('manual_productivity_norms'),
    byProject('kpi_targets'),
    byProject('area_hierarchy'),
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
    [`DELETE FROM drawing_revisions WHERE sheet_id IN (SELECT id FROM drawing_sheets WHERE project_id = ANY($1))`, 'drawing_revisions', 'sheet_id'],
    [`DELETE FROM correspondence_files WHERE correspondence_id IN (SELECT id FROM correspondences WHERE project_id = ANY($1))`, 'correspondence_files', 'correspondence_id'],
    [`DELETE FROM planner_drafts WHERE project_id = ANY($1)`, 'planner_drafts', 'project_id'],
    byProject('planner_decision_sets'),
    [`DELETE FROM schedule_scenarios WHERE project_id = ANY($1)`, 'schedule_scenarios', 'project_id'],
    byProject('pillar_scenarios'),
    byProject('ai_answer_jobs'),
    byProject('ai_drafts'),
    byProject('ai_embeddings'),
    byProject('ai_decisions'),
    byProject('schedule_links'),
    byProject('progress_entries'),
    byProject('payments'),
    [`DELETE FROM payment_requests pr USING invoices i, contracts c WHERE pr.invoice_id = i.id AND i.contract_id = c.id AND c.project_id = ANY($1)`, 'payment_requests', 'invoice_id'],
    [`DELETE FROM invoices i USING contracts c WHERE i.contract_id = c.id AND c.project_id = ANY($1)`, 'invoices', 'contract_id'],
    byProject('contracts'),
    byProject('ar_lines'),
    byProject('ar_contracts'),
    byProject('goods_receipts'),
    byProject('purchase_orders'),
    byProject('material_requests'),
    byProject('inventory_transactions'),
    byProject('rfis'),
    byProject('drawing_sheets'),
    byProject('correspondences'),
    byProject('submittals'),
    byProject('ncrs'),
    byProject('hse_incidents'),
    byProject('qa_inspections'),
    byProject('issues'),
    byProject('activities'),
    byProject('boq_items'),
    byProject('schedule_baselines'),
    byProject('construction_schedule_items'),
    byProject('activity_metric_inputs'),
    byProject('work_items'),
    byProject('shop_drawings'),
    byProject('material_submittals'),
    byProject('materials'),
    byProject('rfa_log'),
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
    await client.query(sql, [ids]);
  }
  const del = await client.query('DELETE FROM projects WHERE id = ANY($1)', [ids]);
  await client.query(`DELETE FROM vendors WHERE tenant_id = $1 AND code LIKE 'PITCH-V-%'`, [tenantId]);
  return { deleted: del.rowCount };
}

async function seedPitchProject(client, ctx) {
  const one = async (sql, p = []) => (await client.query(sql, p)).rows[0];
  const { tenantId, adminId, pmId, siteId, techId, procId, acctId, pmoId, ceoId, hasPolygon } = ctx;

  // 1. Project
  const proj = await one(
    `INSERT INTO projects (tenant_id, code, name_vi, name_en, start_date, end_date, status, lifecycle_state, pm_user_id)
     VALUES ($1, 'PITCH-2026', 'Tổ hợp Tháp Tài chính Saigon Horizon', 'Saigon Horizon Financial Tower',
       $2, $3, 'ACTIVE'::master_status, 'ACTIVE', $4)
     RETURNING id`,
    [tenantId, d(-90), d(90), pmId],
  );
  const projectId = Number(proj.id);

  for (const uid of [adminId, ceoId, pmId, pmoId, siteId, procId, acctId, techId].filter(Boolean)) {
    await client.query(
      `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [projectId, uid],
    );
  }

  // 2. Vendor
  let vendor = await one(
    `SELECT id FROM vendors WHERE tenant_id = $1 AND code = 'PITCH-V-01' LIMIT 1`,
    [tenantId],
  );
  if (!vendor) {
    vendor = await one(
      `INSERT INTO vendors (tenant_id, code, name, category, status)
       VALUES ($1, 'PITCH-V-01', 'Công ty CP Cơ điện & Kết cấu Thép Đông Nam', 'MEP & Kết cấu', 'ACTIVE'::master_status)
       RETURNING id`,
      [tenantId],
    );
  }
  const vendorId = Number(vendor.id);

  // 3. 4 Zones with polygons (0..100 grid)
  const zoneSpecs = [
    {
      code: 'THAP-A', nameVi: 'Tháp A — Kết cấu & MEP Trục đứng', nameEn: 'Tower A — Structure & Core MEP',
      poly: [{ x: 4, y: 4 }, { x: 46, y: 4 }, { x: 46, y: 46 }, { x: 4, y: 46 }],
    },
    {
      code: 'THAP-B', nameVi: 'Tháp B — Mặt dựng & Hoàn thiện', nameEn: 'Tower B — Facade & Fit-out',
      poly: [{ x: 54, y: 4 }, { x: 96, y: 4 }, { x: 96, y: 46 }, { x: 54, y: 46 }],
    },
    {
      code: 'PODIUM', nameVi: 'Khối đế Thương mại & Sảnh', nameEn: 'Commercial Podium & Lobby',
      poly: [{ x: 4, y: 54 }, { x: 46, y: 54 }, { x: 46, y: 96 }, { x: 4, y: 96 }],
    },
    {
      code: 'HAM-B1', nameVi: 'Tầng hầm B1–B3 & Trạm Kỹ thuật', nameEn: 'Basements B1–B3 & Plant Room',
      poly: [{ x: 54, y: 54 }, { x: 96, y: 54 }, { x: 96, y: 96 }, { x: 54, y: 96 }],
    },
  ];
  const zoneIds = {};
  for (const z of zoneSpecs) {
    const zr = hasPolygon
      ? await one(
          `INSERT INTO zones (project_id, code, name_vi, name_en, polygon) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id`,
          [projectId, z.code, z.nameVi, z.nameEn, JSON.stringify(z.poly)],
        )
      : await one(
          `INSERT INTO zones (project_id, code, name_vi, name_en) VALUES ($1,$2,$3,$4) RETURNING id`,
          [projectId, z.code, z.nameVi, z.nameEn],
        );
    zoneIds[z.code] = Number(zr.id);
  }

  // 4. Pre-seeded 4 real domain source workbooks in storage (for complete 4-pillar download + lineage)
  async function insertSeedUpload({ zoneKey, filename, relPath, docType, rowCount, sheets }) {
    const buf = makeWorkbookBuffer(sheets);
    const saved = storage.save(buf, filename);
    const r = await one(
      `INSERT INTO file_uploads (tenant_id, project_id, zone_id, original_filename, relative_path, storage_key,
         file_size, file_hash, mime_type, expected_doc_type, status, total_rows, ok_rows, error_rows, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         $9,'SUCCESS',$10,$10,0,$11)
       RETURNING id`,
      [tenantId, projectId, zoneIds[zoneKey], filename, relPath, saved.key, saved.size, saved.hash, docType, rowCount, adminId],
    );
    return { id: Number(r.id), stored: saved };
  }

  const upShop = await insertSeedUpload({
    zoneKey: 'THAP-A',
    filename: 'SH-01-Shopdrawing-Register.xlsx',
    relPath: 'SAIGON-HORIZON/01-SHOPDRAWING/SH-01-Shopdrawing-Register.xlsx',
    docType: 'shop_drawing',
    rowCount: 3,
    sheets: [{
      name: 'SHOP SAIGON HORIZON',
      aoa: [
        ['SAIGON HORIZON — SỔ THEO DÕI TRÌNH DUYỆT BẢN VẼ SHOP & BIỆN PHÁP'],
        ['STT', 'Mã hiệu', 'Tên bản vẽ', 'Ngày dự kiến trình', 'Ngày thực tế trình', 'Lần 1', 'BQL phản hồi', 'Ngày phản hồi', 'Ngày phê duyệt', 'Ghi chú'],
        [1, 'SH-DWG-A01', 'Mặt bằng trục đứng MEP tầng 12 Tháp A', vd(-25), vd(-20), null, 'C', null, null, 'Chờ duyệt TVGS'],
        [2, 'SH-DWG-B01', 'Chi tiết vách kính Unitized Tháp B', vd(-25), vd(-20), null, 'A', vd(-12), vd(-12), 'Đã duyệt'],
        [3, 'SH-DWG-P01', 'Kết cấu mái kính sảnh Khối đế', vd(-25), vd(-20), null, 'A', vd(-18), vd(-18), 'Đã duyệt'],
      ],
    }],
  });
  const upMat = await insertSeedUpload({
    zoneKey: 'HAM-B1',
    filename: 'SH-02-VatTu-CungUng.xlsx',
    relPath: 'SAIGON-HORIZON/02-VAT-TU/SH-02-VatTu-CungUng.xlsx',
    docType: 'material_supply',
    rowCount: 3,
    sheets: [{
      name: 'VẬT TƯ SAIGON HORIZON',
      aoa: [
        ['SAIGON HORIZON — TIẾN ĐỘ CUNG ỨNG VẬT TƯ CHÍNH'],
        ['Mã hiệu', 'Tên vật tư', 'Số HĐ', 'Nhà cung cấp', 'Nhãn hiệu', 'Yêu cầu số', 'Lần giao', 'Ngày yêu cầu', 'Ngày dự kiến về', 'Status'],
        ['VT-SH-STEEL25', 'Thép thanh vằn D25 CB500V', 'SH-PO-001', 'Đông Nam', 'Hòa Phát', 'SH-MR-001', 1, vd(-20), vd(-3), 'IN_TRANSIT'],
        ['VT-SH-CHILLER', 'Cụm Chiller giải nhiệt nước 2x650RT', 'SH-PO-002', 'Đông Nam', 'Trane', 'SH-MR-002', 1, vd(-20), vd(10), 'PO_ISSUED'],
        ['VT-SH-GLASS', 'Kính hộp Low-E Unitized 24mm', 'SH-PO-003', 'Đông Nam', 'Eurowindow', 'SH-MR-003', 1, vd(-20), vd(-6), 'DELIVERED'],
      ],
    }],
  });
  const upSched = await insertSeedUpload({
    zoneKey: 'THAP-A',
    filename: 'SH-03-TienDo-ThiCong-Master.xlsx',
    relPath: 'SAIGON-HORIZON/03-TIEN-DO/SH-03-TienDo-ThiCong-Master.xlsx',
    docType: 'construction_schedule',
    rowCount: 8,
    sheets: [{
      name: 'TIẾN ĐỘ GỐC',
      aoa: [
        ['SAIGON HORIZON — TIẾN ĐỘ THI CÔNG TỔNG THỂ (MASTER BASELINE)'],
        ['STT', 'Hạng mục', 'Khu vực', 'Ngày bắt đầu', '% hoàn thành', 'Ngày kết thúc'],
        [1, 'Đổ bê tông nắp hầm B1 & Bệ máy kỹ thuật', 'HAM-B1', vd(-60), 1.0, vd(-25)],
        [2, 'Kết cấu lõi thang máy tầng 15–18 Tháp A', 'THAP-A', vd(-24), 0.65, vd(12)],
        [3, 'Gia công & lắp đặt ống trục MEP tầng 12 Tháp A', 'THAP-A', vd(13), 0.25, vd(38)],
        [4, 'Cẩu lắp cụm Chiller 2x650RT & Bơm tuần hoàn', 'HAM-B1', vd(39), 0.0, vd(64)],
      ],
    }],
  });
  const upPay = await insertSeedUpload({
    zoneKey: 'PODIUM',
    filename: 'SH-04-CongNo-ThanhToan-AP-AR.xlsx',
    relPath: 'SAIGON-HORIZON/04-THANH-TOAN/SH-04-CongNo-ThanhToan-AP-AR.xlsx',
    docType: 'payment_ar',
    rowCount: 3,
    sheets: [{
      name: 'AR SAIGON HORIZON',
      aoa: [
        ['SAIGON HORIZON — TỔNG HỢP THANH TOÁN & CÔNG NỢ (AP / AR)'],
        ['STT', 'Tên dự án', 'Tên khách hàng', 'Giá trị HĐ', 'Giá trị quyết toán', 'Đã thanh toán', 'Còn lại', 'Đã xuất HĐ', 'Đến hạn'],
        [1, 'Tổ hợp Tháp Tài chính Saigon Horizon', 'Tập đoàn Đầu tư Saigon Horizon JSC', 185000000000, 62000000000, 48000000000, 137000000000, 58500000000, 10500000000],
      ],
    }],
  });
  const upShopId = upShop.id;
  const upMatId = upMat.id;
  const upSchedId = upSched.id;
  const upPayId = upPay.id;

  // 5. BOQ & Activities v2 + Verified Progress
  const boqSpecs = [
    { code: 'SH-BOQ-01', desc: 'Kết cấu dầm sàn lõi tầng 10–18 Tháp A', unit: 'm3', qty: 3200, rate: 3100000 },
    { code: 'SH-BOQ-02', desc: 'Hệ thống ống trục đứng MEP tầng 10–20 Tháp A', unit: 'm', qty: 4500, rate: 620000 },
    { code: 'SH-BOQ-03', desc: 'Cung cấp & lắp đặt cụm Chiller 2x650RT', unit: 'bộ', qty: 2, rate: 4800000000 },
    { code: 'SH-BOQ-04', desc: 'Vách kính mặt dựng Unitized Tháp B', unit: 'm2', qty: 6800, rate: 2950000 },
    { code: 'SH-BOQ-05', desc: 'Hoàn thiện trần sàn Khối đế Thương mại', unit: 'm2', qty: 5200, rate: 890000 },
    { code: 'SH-BOQ-06', desc: 'Trạm biến áp & Tủ điện tổng MSB tầng hầm B1', unit: 'hệ', qty: 4, rate: 1650000000 },
    { code: 'SH-BOQ-07', desc: 'Hệ thống PCCC Sprinkler toàn tòa nhà', unit: 'điểm', qty: 2400, rate: 410000 },
    { code: 'SH-BOQ-08', desc: 'Thử tải, chạy thử liên động (T&C) & Bàn giao', unit: 'gói', qty: 1, rate: 1800000000 },
  ];
  const boqIds = {};
  const boqQty = {};
  for (const b of boqSpecs) {
    const r = await one(
      `INSERT INTO boq_items (tenant_id, project_id, code, description_vi, unit, contract_qty, unit_rate, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [tenantId, projectId, b.code, b.desc, b.unit, b.qty, b.rate, adminId],
    );
    boqIds[b.code] = Number(r.id);
    boqQty[b.code] = b.qty;
  }

  const actSpecs = [
    { code: 'ACT-01', name: 'Đổ bê tông sàn tầng 10–14 Tháp A', boq: 'SH-BOQ-01', zone: 'THAP-A', startOff: -48, endOff: -24, status: 'DONE' },
    { code: 'ACT-02', name: 'Kết cấu lõi thang máy tầng 15–18 Tháp A', boq: 'SH-BOQ-01', zone: 'THAP-A', startOff: -23, endOff: -5, status: 'IN_PROGRESS' },
    { code: 'ACT-03', name: 'Lắp đặt ống trục MEP tầng 12 Tháp A (Găng)', boq: 'SH-BOQ-02', zone: 'THAP-A', startOff: -12, endOff: 18, status: 'IN_PROGRESS' },
    { code: 'ACT-04', name: 'Cẩu lắp Chiller & kết nối trạm bơm B1', boq: 'SH-BOQ-03', zone: 'HAM-B1', startOff: 5, endOff: 42, status: 'PLANNED' },
    { code: 'ACT-05', name: 'Chạy thử liên động T&C toàn tổ hợp', boq: 'SH-BOQ-08', zone: 'THAP-A', startOff: 43, endOff: 78, status: 'PLANNED' },
    { code: 'ACT-06', name: 'Lắp vách kính mặt dựng tầng 1–10 Tháp B', boq: 'SH-BOQ-04', zone: 'THAP-B', startOff: -25, endOff: 15, status: 'IN_PROGRESS' },
    { code: 'ACT-07', name: 'Thi công sàn nâng & trần Khối đế Podium', boq: 'SH-BOQ-05', zone: 'PODIUM', startOff: -20, endOff: 12, status: 'IN_PROGRESS' },
    { code: 'ACT-08', name: 'Lắp tủ điện tổng MSB hầm B1', boq: 'SH-BOQ-06', zone: 'HAM-B1', startOff: -35, endOff: -10, status: 'DONE' },
    { code: 'ACT-09', name: 'Lắp đầu phun PCCC Khối đế & B1', boq: 'SH-BOQ-07', zone: 'PODIUM', startOff: -15, endOff: 22, status: 'IN_PROGRESS' },
    { code: 'ACT-10', name: 'Bàn giao kỹ thuật mặt dựng Tháp B', boq: 'SH-BOQ-04', zone: 'THAP-B', startOff: 16, endOff: 55, status: 'PLANNED' },
  ];
  const actIds = {};
  for (const a of actSpecs) {
    const r = await one(
      `INSERT INTO activities (tenant_id, project_id, boq_item_id, zone_id, code, name_vi,
         planned_start, planned_end, duration_days, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [tenantId, projectId, boqIds[a.boq], zoneIds[a.zone], a.code, a.name,
        d(a.startOff), d(a.endOff), a.endOff - a.startOff + 1, a.status, adminId],
    );
    actIds[a.code] = Number(r.id);
  }

  for (const p of [
    { boq: 'SH-BOQ-01', act: 'ACT-01', frac: 0.65, off: -25 },
    { boq: 'SH-BOQ-01', act: 'ACT-02', frac: 0.25, off: -4 },
    { boq: 'SH-BOQ-02', act: 'ACT-03', frac: 0.40, off: -2 },
    { boq: 'SH-BOQ-06', act: 'ACT-08', frac: 1.00, off: -11 },
    { boq: 'SH-BOQ-04', act: 'ACT-06', frac: 0.55, off: -1 },
  ]) {
    await client.query(
      `INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty,
         status, submitted_by, submitted_at, verified_by, verified_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,'VERIFIED',$7,$8,$9,$10,$11)`,
      [tenantId, projectId, boqIds[p.boq], actIds[p.act], d(p.off), Math.round(boqQty[p.boq] * p.frac * 10000) / 10000,
        pmId, inst(p.off), adminId, inst(p.off), adminId],
    );
  }

  // 6. Legacy construction_schedule_items + FS schedule_links + immutable Baseline (for CPM, Schedule Compression & Rollback)
  const csiSpecs = [
    { ord: 1, zone: 'HAM-B1', name: 'Đổ bê tông nắp hầm B1 & Bệ máy kỹ thuật', s: -60, e: -25, dur: 35, pct: 1.0, st: 'Hoàn thành' },
    { ord: 2, zone: 'THAP-A', name: 'Kết cấu lõi thang máy tầng 15–18 Tháp A', s: -24, e: 12, dur: 36, pct: 0.65, st: 'Chậm' },
    { ord: 3, zone: 'THAP-A', name: 'Gia công & lắp đặt ống trục MEP tầng 12 Tháp A', s: 13, e: 38, dur: 25, pct: 0.25, st: 'Chậm' },
    { ord: 4, zone: 'HAM-B1', name: 'Cẩu lắp cụm Chiller 2x650RT & Bơm tuần hoàn', s: 39, e: 64, dur: 25, pct: 0.0, st: 'Chờ vật tư' },
    { ord: 5, zone: 'THAP-A', name: 'Chạy thử liên động T&C & Nghiệm thu PCCC/MEP', s: 65, e: 95, dur: 30, pct: 0.0, st: 'Kế hoạch' },
    { ord: 6, zone: 'THAP-B', name: 'Lắp khung nhôm & Kính mặt dựng Unitized Tháp B', s: -20, e: 30, dur: 50, pct: 0.55, st: 'Đang thi công' },
    { ord: 7, zone: 'THAP-B', name: 'Hoàn thiện nội thất điển hình Tháp B', s: 31, e: 68, dur: 37, pct: 0.0, st: 'Kế hoạch' },
    { ord: 8, zone: 'PODIUM', name: 'Hoàn thiện sảnh thương mại & Thang cuốn Khối đế', s: -15, e: 28, dur: 43, pct: 0.60, st: 'Đang thi công' },
  ];
  const csiIds = [];
  for (const cs of csiSpecs) {
    const r = await one(
      `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, ordinal, name_vi,
         progress_pct, status, plan_start_date, plan_end_date, plan_duration_days, upload_id)
       VALUES ($1,$2,'TIẾN ĐỘ GỐC',$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id`,
      [projectId, zoneIds[cs.zone], cs.ord, cs.name, cs.pct, cs.st, d(cs.s), d(cs.e), cs.dur, upSchedId],
    );
    csiIds.push(Number(r.id));
  }
  // Critical FS chain: 0 -> 1 -> 2 -> 3 -> 4, plus Tháp B chain 5 -> 6
  for (const [predIdx, succIdx] of [[0, 1], [1, 2], [2, 3], [3, 4], [5, 6]]) {
    await client.query(
      `INSERT INTO schedule_links (project_id, predecessor_id, successor_id, link_type, lag_days, created_by)
       VALUES ($1,$2,$3,'FS',0,$4)`,
      [projectId, csiIds[predIdx], csiIds[succIdx], adminId],
    );
  }
  // Create official versioned baseline with snapshot items + immutable history archive so apply->rollback works cleanly
  await createBaselineVersion(client, {
    projectId,
    userId: adminId,
    effectiveDate: d(-85),
    notes: 'Baseline Hợp đồng Gốc Saigon Horizon (Bản v1)',
  });

  // 7. Trụ cột 1: Submittals v2 + Legacy shop_drawings (with upload_id lineage) + RFIs
  const submittalSpecs = [
    { code: 'SH-SUB-01', type: 'SHOP_DRAWING', zone: 'THAP-A', title: 'Bản vẽ Shop trục đứng MEP tầng 12 Tháp A (Clash Chiller)', status: 'SUBMITTED', subOff: -9, holder: techId || pmId, holderRole: techId ? 'technical' : 'pm' },
    { code: 'SH-SUB-02', type: 'SHOP_DRAWING', zone: 'THAP-A', title: 'Bản vẽ cốt thép vách lõi tầng 16–18 Tháp A', status: 'REVIEWING', subOff: -6, holder: pmId, holderRole: 'pm' },
    { code: 'SH-SUB-03', type: 'MATERIAL', zone: 'HAM-B1', title: 'Đệ trình thông số cụm Chiller giải nhiệt nước 2x650RT', status: 'SUBMITTED', subOff: -7, holder: techId || pmId, holderRole: techId ? 'technical' : 'pm' },
    { code: 'SH-SUB-04', type: 'SHOP_DRAWING', zone: 'THAP-B', title: 'Bản vẽ chi tiết neo vách kính mặt dựng Tháp B', status: 'APPROVED', subOff: -22, appOff: -12 },
    { code: 'SH-SUB-05', type: 'METHOD_STATEMENT', zone: 'PODIUM', title: 'Biện pháp thi công kết cấu giàn không gian sảnh Khối đế', status: 'APPROVED', subOff: -25, appOff: -18 },
    { code: 'SH-SUB-06', type: 'SHOP_DRAWING', zone: 'HAM-B1', title: 'Bản vẽ hệ thống tủ điện tổng MSB tầng hầm B1', status: 'REJECTED', subOff: -10 },
  ];
  const subIds = {};
  for (const sb of submittalSpecs) {
    const isPending = sb.status === 'SUBMITTED' || sb.status === 'REVIEWING';
    const subUploadId = sb.type === 'MATERIAL' ? upMatId : upShopId;
    const r = await one(
      `INSERT INTO submittals (tenant_id, project_id, zone_id, type, code, title_vi, status,
         current_revision_no, submitted_at, approved_at, created_by,
         current_holder_id, current_holder_role, holder_since, due_at, upload_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [tenantId, projectId, zoneIds[sb.zone], sb.type, sb.code, sb.title, sb.status,
        inst(sb.subOff), sb.appOff != null ? inst(sb.appOff) : null, adminId,
        isPending ? sb.holder : null, isPending ? sb.holderRole : null,
        isPending ? inst(sb.subOff) : null, isPending ? inst(sb.subOff + 3) : null, subUploadId],
    );
    subIds[sb.code] = Number(r.id);
    await client.query(
      `INSERT INTO submittal_revisions (submittal_id, revision_no, submitted_at, submitted_by)
       VALUES ($1, 1, $2, $3)`,
      [r.id, inst(sb.subOff), pmId],
    );
  }

  for (const sd of [
    { zone: 'THAP-A', code: 'SH-DWG-A01', name: 'Mặt bằng trục đứng MEP tầng 12 Tháp A', pct: 0.5, resp: 'C', cmt: 'Chờ duyệt TVGS', st: 'SUBMITTED' },
    { zone: 'THAP-B', code: 'SH-DWG-B01', name: 'Chi tiết vách kính Unitized Tháp B', pct: 1.0, resp: 'A', cmt: 'Đã duyệt', appOff: -12, st: 'APPROVED' },
    { zone: 'PODIUM', code: 'SH-DWG-P01', name: 'Kết cấu mái kính sảnh Khối đế', pct: 1.0, resp: 'A', cmt: 'Đã duyệt', appOff: -18, st: 'APPROVED' },
  ]) {
    await client.query(
      `INSERT INTO shop_drawings (project_id, zone_id, source_sheet, drawing_code, name_vi, progress_pct,
         planned_submit_date, actual_submit_date, bql_l1_response, bql_l1_comment, approval_date, status, upload_id)
       VALUES ($1,$2,'SHOP SAIGON HORIZON',$3,$4,$5,$6,$7,$8,$9,$10,$11::workflow_status,$12)`,
      [projectId, zoneIds[sd.zone], sd.code, sd.name, sd.pct, d(-25), d(-20), sd.resp, sd.cmt,
        sd.appOff != null ? d(sd.appOff) : null, sd.st, upShopId],
    );
  }

  // RFIs
  for (const rf of [
    { seq: 1, code: 'SH-RFI-001', zone: 'THAP-A', sub: 'SH-SUB-01', title: 'Xung đột cao độ ống Chiller với dầm chuyển tầng 12 Tháp A', q: 'Đề nghị TVGS xác nhận phương án đi vòng ống DN250 tránh dầm D12-A.', st: 'OPEN', dueOff: -2, disc: 'MEP' },
    { seq: 2, code: 'SH-RFI-002', zone: 'THAP-B', sub: 'SH-SUB-04', title: 'Xác nhận hệ số truyền nhiệt kính mặt dựng Low-E hướng Tây', q: 'Cần xác nhận mã kính 24mm trước khi gia công hàng loạt.', st: 'ANSWERED', dueOff: -5, disc: 'Facade', ans: 'Chấp thuận mã kính Low-E SHGC <= 0.28 theo chỉ dẫn kỹ thuật.' },
    { seq: 3, code: 'SH-RFI-003', zone: 'HAM-B1', sub: null, title: 'Chi tiết chống thấm khe lún tầng hầm B2 giáp khối đế', q: 'Xác nhận băng cản nước PVC bổ sung tại trục 4-5.', st: 'CLOSED', dueOff: -15, disc: 'Structure', ans: 'Đã thống nhất biện pháp tại hiện trường.' },
  ]) {
    await client.query(
      `INSERT INTO rfis (tenant_id, project_id, seq, code, title_vi, question, answer, status, discipline, zone_id,
         submittal_id, respondent_id, due_on, submitted_at, answered_at, answered_by, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [tenantId, projectId, rf.seq, rf.code, rf.title, rf.q, rf.ans || null, rf.st, rf.disc, zoneIds[rf.zone],
        rf.sub ? subIds[rf.sub] : null, techId || pmId, d(rf.dueOff), inst(rf.dueOff - 5),
        rf.ans ? inst(rf.dueOff - 1) : null, rf.ans ? (techId || adminId) : null, pmId],
    );
  }

  // 8. Trụ cột 2: Procurement (Warehouse, 2 MR, 2 PO, 1 GRN) + Materials lineage
  const wh = await one(
    `INSERT INTO warehouses (tenant_id, project_id, code, name_vi, type, created_by)
     VALUES ($1,$2,'SH-WH-01','Kho Công trường Saigon Horizon','SITE',$3) RETURNING id`,
    [tenantId, projectId, adminId],
  );
  const mr1 = await one(
    `INSERT INTO material_requests (tenant_id, project_id, zone_id, code, requested_by, need_date,
       priority, status, note, approved_by, approved_at, created_by)
     VALUES ($1,$2,$3,'SH-MR-001',$4,$5,'URGENT','APPROVED',$6,$7,$8,$9) RETURNING id`,
    [tenantId, projectId, zoneIds['THAP-A'], pmId, d(-4), `Từ hồ sơ cung ứng vật tư (upload #${upMatId})`, adminId, inst(-18), adminId],
  );
  const mrLine1 = await one(
    `INSERT INTO material_request_lines (tenant_id, material_request_id, boq_item_id, material_code, name_vi, unit, qty)
     VALUES ($1,$2,$3,'VT-SH-STEEL25','Thép thanh vằn D25 CB500V','tấn',180) RETURNING id`,
    [tenantId, mr1.id, boqIds['SH-BOQ-01']],
  );
  const po1 = await one(
    `INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, material_request_id, code, order_date,
       expected_date, status, issued_by, issued_at, created_by)
     VALUES ($1,$2,$3,$4,'SH-PO-001',$5,$6,'PARTIALLY_RECEIVED',$7,$8,$9) RETURNING id`,
    [tenantId, projectId, vendorId, mr1.id, d(-16), d(-3), procId || adminId, inst(-15), adminId],
  );
  const poLine1 = await one(
    `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_request_line_id, material_code, name_vi, unit, qty, unit_price)
     VALUES ($1,$2,$3,'VT-SH-STEEL25','Thép thanh vằn D25 CB500V','tấn',180,17500000) RETURNING id`,
    [tenantId, po1.id, mrLine1.id],
  );
  const grn1 = await one(
    `INSERT INTO goods_receipts (tenant_id, project_id, purchase_order_id, warehouse_id, code, received_date,
       received_by, status, posted_by, posted_at, created_by)
     VALUES ($1,$2,$3,$4,'SH-GRN-001',$5,$6,'POSTED',$7,$8,$9) RETURNING id`,
    [tenantId, projectId, po1.id, wh.id, d(-2), siteId || adminId, procId || adminId, inst(-2), adminId],
  );
  await client.query(
    `INSERT INTO goods_receipt_lines (tenant_id, goods_receipt_id, purchase_order_line_id, qty_received, qty_rejected)
     VALUES ($1,$2,$3,115,0)`,
    [tenantId, grn1.id, poLine1.id],
  );
  await client.query(
    `INSERT INTO inventory_transactions (tenant_id, project_id, warehouse_id, material_code, name_vi, unit,
       txn_type, qty_delta, unit_cost, ref_type, ref_id, txn_date, created_by)
     VALUES ($1,$2,$3,'VT-SH-STEEL25','Thép thanh vằn D25 CB500V','tấn','RECEIPT',115,17500000,'goods_receipt',$4,$5,$6)`,
    [tenantId, projectId, wh.id, grn1.id, d(-2), adminId],
  );

  // PO-002: Chiller overdue/pending
  const mr2 = await one(
    `INSERT INTO material_requests (tenant_id, project_id, zone_id, code, requested_by, need_date,
       priority, status, note, approved_by, approved_at, created_by)
     VALUES ($1,$2,$3,'SH-MR-002',$4,$5,'URGENT','APPROVED',$6,$7,$8,$9) RETURNING id`,
    [tenantId, projectId, zoneIds['HAM-B1'], pmId, d(12), `Từ hồ sơ cung ứng vật tư (upload #${upMatId})`, adminId, inst(-10), adminId],
  );
  const mrLine2 = await one(
    `INSERT INTO material_request_lines (tenant_id, material_request_id, boq_item_id, material_code, name_vi, unit, qty)
     VALUES ($1,$2,$3,'VT-SH-CHILLER','Cụm Chiller giải nhiệt nước 2x650RT','bộ',2) RETURNING id`,
    [tenantId, mr2.id, boqIds['SH-BOQ-03']],
  );
  const po2 = await one(
    `INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, material_request_id, code, order_date,
       expected_date, status, issued_by, issued_at, created_by)
     VALUES ($1,$2,$3,$4,'SH-PO-002',$5,$6,'ISSUED',$7,$8,$9) RETURNING id`,
    [tenantId, projectId, vendorId, mr2.id, d(-9), d(10), procId || adminId, inst(-8), adminId],
  );
  await client.query(
    `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_request_line_id, material_code, name_vi, unit, qty, unit_price)
     VALUES ($1,$2,$3,'VT-SH-CHILLER','Cụm Chiller giải nhiệt nước 2x650RT','bộ',2,4500000000)`,
    [tenantId, po2.id, mrLine2.id],
  );

  for (const m of [
    { zone: 'THAP-A', code: 'VT-SH-STEEL25', name: 'Thép thanh vằn D25 CB500V', pct: 0.64, st: 'IN_TRANSIT', exp: -3, po: 'SH-PO-001' },
    { zone: 'HAM-B1', code: 'VT-SH-CHILLER', name: 'Cụm Chiller giải nhiệt nước 2x650RT', pct: 0.15, st: 'PO_ISSUED', exp: 10, po: 'SH-PO-002' },
    { zone: 'THAP-B', code: 'VT-SH-GLASS', name: 'Kính hộp Low-E Unitized 24mm', pct: 0.55, st: 'DELIVERED', exp: -6, po: 'SH-PO-003' },
  ]) {
    await client.query(
      `INSERT INTO materials (project_id, zone_id, source_sheet, material_code, name_vi, progress_pct,
         request_date_1, delivery_date_1, procurement_status, po_number, expected_delivery_at, upload_id)
       VALUES ($1,$2,'VẬT TƯ SAIGON HORIZON',$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [projectId, zoneIds[m.zone], m.code, m.name, m.pct, d(-20), d(m.exp), m.st, m.po, d(m.exp), upMatId],
    );
  }

  // 9. Daily Reports (last 6 days APPROVED)
  for (let i = 0; i < 6; i++) {
    const off = -5 + i;
    const dr = await one(
      `INSERT INTO daily_reports (project_id, report_date, prepared_by, weather_am, weather_pm,
         work_items_count, manpower_count, materials_count, acceptance_count, status,
         submitted_by, submitted_at, approved_by, approved_at)
       VALUES ($1,$2,'Kỹ sư Hiện trường',$3,$4,$5,$6,0,0,'APPROVED'::workflow_status,$7,$8,$9,$10)
       RETURNING id`,
      [projectId, d(off), 'Nắng ráo', 'Mát', 1, 2, siteId || pmId, inst(off), adminId, inst(off)],
    );
    await client.query(
      `INSERT INTO daily_manpower (daily_report_id, role_code, role_name_vi, headcount, kind)
       VALUES ($1,'THO_KETCAU','Thợ kết cấu & MEP', $2, 'labor'), ($1,'VAN_HANH','Thiết bị & Cẩu tháp', 6, 'equipment')`,
      [dr.id, 38 + (i % 6)],
    );
    const pe1 = await one(
      `INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty,
         status, submitted_by, submitted_at, verified_by, verified_at, created_by)
       VALUES ($1,$2,$3,$4,$5,45,'VERIFIED',$6,$7,$8,$9,$10) RETURNING id`,
      [tenantId, projectId, boqIds['SH-BOQ-04'], actIds['ACT-06'], d(off), siteId || pmId, inst(off), adminId, inst(off), adminId],
    );
    await client.query(
      `INSERT INTO daily_work_items (daily_report_id, ordinal, name_vi, quantity, unit, boq_item_id, activity_id, progress_entry_id)
       VALUES ($1,1,'Lắp vách kính mặt dựng Tháp B',45,'m2',$2,$3,$4)`,
      [dr.id, boqIds['SH-BOQ-04'], actIds['ACT-06'], pe1.id],
    );
  }

  // 10. Trụ cột 4: AP Contracts + Invoices + Payment Requests (PAID + OVERDUE APPROVED + PENDING) & AR Contracts
  const con1 = await one(
    `INSERT INTO contracts (project_id, vendor_id, contract_no, contract_name, signed_date, total_value, status)
     VALUES ($1,$2,'SH-HD-01','Hợp đồng Thi công Kết cấu & MEP Tháp A',$3,28500000000,'ACTIVE'::master_status)
     RETURNING id`,
    [projectId, vendorId, d(-80)],
  );
  const inv1 = await one(
    `INSERT INTO invoices (contract_id, invoice_no, invoice_date, amount, vat_amount, status)
     VALUES ($1,'SH-INV-01',$2,6500000000,0,'APPROVED'::workflow_status) RETURNING id`,
    [con1.id, d(-42)],
  );
  const pr1 = await one(
    `INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, retention_amount, due_date,
       status, approved_by, approved_date, notes, created_by, retention_status, retention_due_date)
     VALUES ($1,'SH-PR-01',$2,6000000000,300000000,$3,'PAID'::workflow_status,$4,$5,$6,$7,'PENDING',$8) RETURNING id`,
    [inv1.id, d(-40), d(-25), ceoId || adminId, d(-37), `Hồ sơ thanh toán Đợt 1 (upload #${upPayId})`, acctId || adminId, d(45)],
  );
  await client.query(
    `INSERT INTO payments (project_id, payment_request_id, contract_no, invoice_no, amount, paid_amount,
       retention_amount, retention_held, vat_amount, due_date, paid_at, status)
     VALUES ($1,$2,'SH-HD-01','SH-INV-01',6000000000,5700000000,300000000,300000000,0,$3,$4,'PAID'::workflow_status)`,
    [projectId, pr1.id, d(-25), inst(-26)],
  );

  // Overdue AP Obligation (triggers Obligations clock + Executive Attention queue!)
  const inv2 = await one(
    `INSERT INTO invoices (contract_id, invoice_no, invoice_date, amount, vat_amount, status)
     VALUES ($1,'SH-INV-02',$2,4200000000,0,'APPROVED'::workflow_status) RETURNING id`,
    [con1.id, d(-18)],
  );
  await client.query(
    `INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, retention_amount, due_date,
       status, approved_by, approved_date, notes, created_by, retention_status)
     VALUES ($1,'SH-PR-02',$2,4200000000,210000000,$3,'APPROVED'::workflow_status,$4,$5,$6,$7,'NOT_APPLICABLE')`,
    [inv2.id, d(-15), d(-7), ceoId || adminId, d(-12), `Hồ sơ thanh toán Đợt 2 quá hạn (upload #${upPayId})`, acctId || adminId],
  );

  // Pending AP Payment Request
  const inv3 = await one(
    `INSERT INTO invoices (contract_id, invoice_no, invoice_date, amount, vat_amount, status)
     VALUES ($1,'SH-INV-03',$2,3100000000,0,'APPROVED'::workflow_status) RETURNING id`,
    [con1.id, d(-4)],
  );
  await client.query(
    `INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, retention_amount, due_date,
       status, notes, created_by, retention_status)
     VALUES ($1,'SH-PR-03',$2,3100000000,155000000,$3,'PENDING'::workflow_status,$4,$5,'NOT_APPLICABLE')`,
    [inv3.id, d(-2), d(8), `Đề nghị thanh toán Đợt 3 (upload #${upPayId})`, acctId || adminId],
  );

  // AR Contracts & Lines
  await client.query(
    `INSERT INTO ar_contracts (project_id, source_sheet, upload_id, ordinal, project_name, client_name,
       contract_value, settled_value, paid_value, remaining_value, invoiced_value, due_now_value, forecast_1, forecast_2, invoice_debt, note)
     VALUES ($1,'AR SAIGON HORIZON',$2,1,'Tổ hợp Tháp Tài chính Saigon Horizon','Tập đoàn Đầu tư Saigon Horizon JSC',
       185000000000,62000000000,48000000000,137000000000,58500000000,10500000000,18000000000,24000000000,10500000000,
       'Đợt 2 đến hạn giải ngân — cần chốt nghiệm thu Tháp A')`,
    [projectId, upPayId],
  );
  await client.query(
    `INSERT INTO ar_lines (project_id, source_sheet, upload_id, kind, ordinal, label, ref_no, ref_date, amount, note)
     VALUES
       ($1,'AR SAIGON HORIZON',$2,'PAID',1,'Tạm ứng & Thanh toán Đợt 1 CĐT','IPC-01',$3,48000000000,'Đã về tài khoản'),
       ($1,'AR SAIGON HORIZON',$2,'INVOICE',2,'Hồ sơ nghiệm thu Đợt 2 (Tháp A + Khối đế)','IPC-02',$4,10500000000,'Đang chờ CĐT giải ngân')`,
    [projectId, upPayId, d(-32), d(-4)],
  );

  // Quality & Drawings & Correspondences
  const qa1 = await one(
    `INSERT INTO qa_inspections (tenant_id, project_id, zone_id, code, title_vi, status, inspected_at, inspector, note, created_by)
     VALUES ($1,$2,$3,'SH-QA-001','Nghiệm thu cốt thép & ống chờ MEP sàn tầng 12 Tháp A','FAILED',$4,'Kỹ sư QA Lê Hoàng','Thiếu thép gia cường lỗ mở trục MEP',$5) RETURNING id`,
    [tenantId, projectId, zoneIds['THAP-A'], d(-4), adminId],
  );
  await client.query(
    `INSERT INTO qa_inspection_items (tenant_id, inspection_id, seq, requirement_vi, result, note, created_by)
     VALUES
       ($1,$2,1,'Kiểm tra khoảng cách cốt thép chủ lớp trên/dưới','PASS','Đạt dung sai ±5mm',$3),
       ($1,$2,2,'Thép gia cường lỗ mở trục đứng MEP theo bản vẽ Shop','FAIL','Chưa lắp đủ thép D16 — đã mở SH-NCR-001',$3)`,
    [tenantId, qa1.id, adminId],
  );
  const qa2 = await one(
    `INSERT INTO qa_inspections (tenant_id, project_id, zone_id, code, title_vi, status, inspected_at, inspector, note, created_by)
     VALUES ($1,$2,$3,'SH-QA-002','Nghiệm thu chống thấm & bệ máy phòng Chiller B1','PASSED',$4,'Kỹ sư QA Lê Hoàng','Đạt yêu cầu thử nước 24h',$5) RETURNING id`,
    [tenantId, projectId, zoneIds['HAM-B1'], d(-10), adminId],
  );
  await client.query(
    `INSERT INTO qa_inspection_items (tenant_id, inspection_id, seq, requirement_vi, result, note, created_by)
     VALUES ($1,$2,1,'Kiểm tra độ kín bề mặt & cổ ống xuyên sàn phòng Chiller','PASS','Không thấm dột sau 24h ngâm thử',$3)`,
    [tenantId, qa2.id, adminId],
  );

  const ds1 = await one(
    `INSERT INTO drawing_sheets (tenant_id, project_id, code, title_vi, discipline, zone_id, status, current_revision_no, created_by)
     VALUES ($1,$2,'SH-DWG-S01','Bản vẽ thi công Trục đứng MEP Tháp A (Tầng 10–20)','MEP',$3,'ACTIVE',1,$4) RETURNING id`,
    [tenantId, projectId, zoneIds['THAP-A'], adminId],
  );
  await client.query(
    `INSERT INTO drawing_revisions (tenant_id, sheet_id, revision_no, rev_label, status, issued_on, issued_by, upload_id, file_hash, file_name, file_size, change_note, submitted_by, created_by)
     VALUES ($1,$2,1,'REV-01','ISSUED',$3,$4,$5,$6,'SH-01-Shopdrawing-Register.xlsx',$7,'Phát hành thi công đợt 1',$8,$9)`,
    [tenantId, ds1.id, d(-18), adminId, upShopId, upShop.stored.hash, upShop.stored.size, pmId, adminId],
  );

  await client.query(
    `INSERT INTO correspondences (tenant_id, project_id, seq, code, kind, direction, subject, body, counterparty_org, counterparty_name, method, status, submittal_id, sent_at, response_due_at, created_by)
     VALUES ($1,$2,1,'SH-CV-001','LETTER','OUT','Công văn đôn đốc phê duyệt bản vẽ Shop trục MEP tầng 12 Tháp A',
       'Kính gửi TVGS khẩn trương phản hồi SH-SUB-01 & SH-RFI-001 để kịp lịch cẩu lắp cụm Chiller.',
       'Tư vấn Giám sát Artelia Việt Nam','Ông Nguyễn Quốc Hùng','EMAIL','SENT',$3,$4,$5,$6)`,
    [tenantId, projectId, subIds['SH-SUB-01'], inst(-3), inst(1), pmId],
  );

  // 11. Quality (NCR + HSE) & Issues
  const ncr1 = await one(
    `INSERT INTO ncrs (tenant_id, project_id, zone_id, code, title_vi, description, severity, status,
       raised_on, due_date, owner_id, root_cause, raised_by, created_by)
     VALUES ($1,$2,$3,'SH-NCR-001','Bố trí cốt thép lỗ mở trục MEP tầng 12 Tháp A thiếu thép gia cường',
       'Phát hiện khi nghiệm thu trước đổ bê tông sàn tầng 12.', 'MAJOR','OPEN',$4,$5,$6,
       'Chưa cập nhật bản vẽ shop Rev 02 ngoài hiện trường.',$7,$8) RETURNING id`,
    [tenantId, projectId, zoneIds['THAP-A'], d(-4), d(-1), pmId, siteId || pmId, adminId],
  );
  await client.query(
    `INSERT INTO ncr_actions (tenant_id, ncr_id, seq, action_vi, responsible, due_date, status, created_by)
     VALUES ($1,$2,1,'Bổ sung thép gia cường D16 theo bản vẽ SH-SUB-01 và mời TVGS nghiệm thu lại','Chỉ huy trưởng Tháp A',$3,'OPEN',$4)`,
    [tenantId, ncr1.id, d(-1), adminId],
  );

  const ncr2 = await one(
    `INSERT INTO ncrs (tenant_id, project_id, zone_id, code, title_vi, description, severity, status,
       raised_on, due_date, owner_id, root_cause, raised_by, closed_at, closed_by, created_by)
     VALUES ($1,$2,$3,'SH-NCR-002','Sai số ke định vị khung nhôm mặt dựng trục C2 Tháp B',
       'Sai lệch ±4mm vượt ngưỡng cho phép ±2mm.','MINOR','CLOSED',$4,$5,$6,
       'Đã hiệu chỉnh bằng máy laser và nghiệm thu đạt.',$7,$8,$9,$10) RETURNING id`,
    [tenantId, projectId, zoneIds['THAP-B'], d(-16), d(-10), pmId, siteId || pmId, inst(-11), adminId, adminId],
  );
  await client.query(
    `INSERT INTO ncr_actions (tenant_id, ncr_id, seq, action_vi, responsible, due_date, status, completed_at, created_by)
     VALUES ($1,$2,1,'Căn chỉnh lại ke định vị và đo kiểm laser 100%','Đội Facade Tháp B',$3,'DONE',$4,$5)`,
    [tenantId, ncr2.id, d(-10), inst(-11), adminId],
  );

  const hse1 = await one(
    `INSERT INTO hse_incidents (tenant_id, project_id, zone_id, code, title_vi, incident_type, severity, status,
       occurred_at, location, description, immediate_action, lost_days, investigator, reported_by, created_by)
     VALUES ($1,$2,$3,'SH-HSE-001','Cảnh báo vận hành cẩu tháp gần vùng gió giật tầng 18 Tháp B',
       'NEAR_MISS','MEDIUM','ACTION',$4,'Sàn tầng 18 Tháp B',
       'Tín hiệu gió giật cấp 6 khi chuẩn bị nâng khung kính Unitized.',
       'Tạm dừng cẩu 2 giờ, neo chằng toàn bộ kiện kính trên sàn công tác.',0,'Kỹ sư HSE Trần Minh',$5,$6) RETURNING id`,
    [tenantId, projectId, zoneIds['THAP-B'], inst(-3), siteId || pmId, adminId],
  );
  await client.query(
    `INSERT INTO hse_actions (tenant_id, incident_id, seq, action_vi, responsible, due_date, status, created_by)
     VALUES ($1,$2,1,'Lắp cảm biến đo tốc độ gió tự động cảnh báo tại cabin cẩu tháp',$3,$4,'OPEN',$5)`,
    [tenantId, hse1.id, 'Đội Thiết bị & HSE', d(3), adminId],
  );

  // Issues (first issue traces upstream to SH-03-TienDo-ThiCong-Master.xlsx)
  await client.query(
    `INSERT INTO issues (tenant_id, project_id, zone_id, source_resource, source_id, title, body, category, severity, status, owner_user_id, due_date)
     VALUES
       ($1,$2,$3,'schedule_item',$11,'Chậm duyệt bản vẽ Shop trục MEP tầng 12 Tháp A làm tắc đường găng Chiller',
        'SH-SUB-01 chờ TVGS quá 9 ngày vì xung đột cao độ dầm D12-A (SH-RFI-001). Nếu không chốt trong 48h, công tác kéo ống và cẩu lắp Chiller SH-PO-002 sẽ trễ dây chuyền.',
        'Hồ sơ & Kỹ thuật','CRITICAL','OPEN',$4,$5),
       ($1,$2,$3,NULL,NULL,'Quá hạn thanh toán Đợt 2 nhà thầu phụ Kết cấu & MEP (SH-PR-02: 4.2 tỷ)',
        'Hồ sơ SH-PR-02 đã duyệt nhưng quá hạn thanh toán 7 ngày; cần đối soát giải ngân Đợt 2 CĐT (IPC-02) để giữ quân số ca đêm.',
        'Thanh toán & Dòng tiền','HIGH','OPEN',$6,$7),
       ($1,$2,$8,NULL,NULL,'Thiếu 65 tấn thép D25 chưa giao đủ theo SH-PO-001',
        'Đã nhập kho 115/180 tấn (SH-GRN-001); cần đốc thúc nhà cung cấp giao 65 tấn còn lại cho sàn tầng 16–18.',
        'Vật tư & Cung ứng','MEDIUM','OPEN',$9,$10)`,
    [tenantId, projectId, zoneIds['THAP-A'], techId || pmId, d(-1), acctId || adminId, d(-2), zoneIds['HAM-B1'], procId || pmId, d(2), String(csiIds[2])],
  );

  return {
    projectId,
    zones: Object.keys(zoneIds).length,
    uploads: 4,
    submittals: Object.keys(submittalSpecs).length,
    activities: actSpecs.length,
    scheduleItems: csiSpecs.length,
    links: 5,
    rfis: 3,
    ncrs: 2,
    hse: 1,
    issues: 3,
  };
}

// ── Ensure all 8 pitch roles exist on any fresh DB (idempotent; never overwrites existing passwords) ──
const PITCH_ROLE_ACCOUNTS = [
  { key: 'ceoId', email: 'ceo@hbg.com', name: 'Trần Minh Khôi (CEO)', role: 'pmo', is_ceo: true },
  { key: 'pmId', email: 'pm@hbg.com', name: 'Nguyễn Quang Huy (PM)', role: 'pm', is_ceo: false },
  { key: 'pmoId', email: 'pmo@hbg.com', name: 'Lê Thảo Vy (PMO)', role: 'pmo', is_ceo: false },
  { key: 'siteId', email: 'site@hbg.com', name: 'Phạm Đức Anh (Kỹ sư hiện trường)', role: 'site', is_ceo: false },
  { key: 'techId', email: 'technical@hbg.com', name: 'Vũ Hoàng Nam (Kỹ thuật Shopdrawing)', role: 'technical', is_ceo: false },
  { key: 'procId', email: 'procurement@hbg.com', name: 'Đặng Thu Hà (Cung ứng & Vật tư)', role: 'procurement', is_ceo: false },
  { key: 'acctId', email: 'accounting@hbg.com', name: 'Bùi Ngọc Lan (Kế toán thanh toán)', role: 'accounting', is_ceo: false },
];

async function ensurePitchUsers(client, tenantId) {
  const pwHash = await bcrypt.hash('admin123', 10);
  const out = {};
  for (const acc of PITCH_ROLE_ACCOUNTS) {
    const existing = await client.query(
      `SELECT id, password_hash FROM users WHERE tenant_id = $1 AND email = $2 ORDER BY id LIMIT 1`,
      [tenantId, acc.email],
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      if (!row.password_hash) {
        await client.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [pwHash, row.id]);
      }
      out[acc.key] = Number(row.id);
    } else {
      const inserted = await client.query(
        `INSERT INTO users (tenant_id, email, name, role, is_ceo, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [tenantId, acc.email, acc.name, acc.role, acc.is_ceo, pwHash],
      );
      out[acc.key] = Number(inserted.rows[0].id);
    }
  }
  return out;
}

// ── Clean Live-Ingest Sandbox Project (`PITCH-LIVE`: 0 rows, ready for live 4-pillar stage upload) ──
async function ensureDemo05Suspension(client, ctx) {
  const { tenantId, ceoId, adminId, pmoId } = ctx;
  const demo05 = (await client.query(
    `SELECT id FROM projects WHERE tenant_id = $1 AND code = 'DEMO-05' LIMIT 1`,
    [tenantId],
  )).rows[0];
  if (!demo05) return null;
  const pid = Number(demo05.id);
  const creatorId = pmoId || adminId;
  const approverId = ceoId || adminId;
  const existing = (await client.query(
    `SELECT id FROM project_suspensions WHERE tenant_id = $1 AND project_id = $2 AND idempotency_key = 'pitch-demo-05-hold-01' LIMIT 1`,
    [tenantId, pid],
  )).rows[0];
  if (existing) return Number(existing.id);
  const ins = (await client.query(
    `INSERT INTO project_suspensions
       (tenant_id, project_id, scope, scope_ids, reason, start_date, expected_duration_days, created_by, approved_by, status, fingerprint, snapshot_id, decision_reason, approved_at, idempotency_key, request_hash)
     VALUES ($1, $2, 'project', '[]'::jsonb, $3, $4, 45, $5, $6, 'ACTIVE', 'pitch-demo-05-fp-v1', NULL, $7, NOW(), 'pitch-demo-05-hold-01', 'pitch-demo-05-hash-v1')
     ON CONFLICT (tenant_id, project_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [
      tenantId,
      pid,
      'Tạm dừng thi công theo yêu cầu đánh giá an toàn đập mùa mưa lũ (bản ghi mẫu demo).',
      d(-18),
      creatorId,
      approverId,
      'Phê duyệt tạm dừng bảo toàn nghĩa vụ bảo lãnh và công nợ hiện hữu.',
    ],
  )).rows[0];
  return ins ? Number(ins.id) : null;
}

async function seedPitchLiveProject(client, ctx) {
  const one = async (sql, p = []) => (await client.query(sql, p)).rows[0];
  const { tenantId, adminId, pmId, siteId, techId, procId, acctId, pmoId, ceoId, hasPolygon } = ctx;

  const proj = await one(
    `INSERT INTO projects (tenant_id, code, name_vi, name_en, start_date, end_date, status, lifecycle_state, pm_user_id)
     VALUES ($1, 'PITCH-LIVE', 'Khu Đô thị Ven Sông — Demo Nạp Dữ Liệu Trực Tiếp', 'Riverside Urban Complex — Live Ingest Demo',
       $2, $3, 'ACTIVE'::master_status, 'ACTIVE', $4)
     RETURNING id`,
    [tenantId, d(-15), d(120), pmId],
  );
  const projectId = Number(proj.id);

  for (const uid of [adminId, ceoId, pmId, pmoId, siteId, procId, acctId, techId].filter(Boolean)) {
    await client.query(
      `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [projectId, uid],
    );
  }

  const liveZones = [
    { code: 'THAP-A', nameVi: 'Tháp A', nameEn: 'Tower A', poly: [{ x: 6, y: 6 }, { x: 46, y: 6 }, { x: 46, y: 46 }, { x: 6, y: 46 }] },
    { code: 'PODIUM', nameVi: 'Khối đế', nameEn: 'Podium', poly: [{ x: 54, y: 6 }, { x: 94, y: 6 }, { x: 94, y: 46 }, { x: 54, y: 46 }] },
    { code: 'HAM-B1', nameVi: 'Tầng hầm B1', nameEn: 'Basement B1', poly: [{ x: 6, y: 54 }, { x: 46, y: 54 }, { x: 46, y: 94 }, { x: 6, y: 94 }] },
    { code: 'MEP', nameVi: 'Hệ thống MEP Trục đứng', nameEn: 'Core MEP', poly: [{ x: 54, y: 54 }, { x: 94, y: 54 }, { x: 94, y: 94 }, { x: 54, y: 94 }] },
  ];
  for (const z of liveZones) {
    if (hasPolygon) {
      await client.query(
        `INSERT INTO zones (project_id, code, name_vi, name_en, polygon) VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [projectId, z.code, z.nameVi, z.nameEn, JSON.stringify(z.poly)],
      );
    } else {
      await client.query(
        `INSERT INTO zones (project_id, code, name_vi, name_en) VALUES ($1,$2,$3,$4)`,
        [projectId, z.code, z.nameVi, z.nameEn],
      );
    }
  }
  return { projectId, zones: liveZones.length };
}

// ── Main ──
async function main() {
  if (packOnly) {
    const res = await generatePitchDemoPack(PACK_DIR);
    console.log(`[pitch-demo-setup] Generated ${res.files.length} validated pitch files in ${res.outDir}:`);
    for (const f of res.files) console.log(`  - ${f.file} (${f.docType}, rows=${f.parsedRows})`);
    process.exit(0);
  }

  if (!process.env.DATABASE_URL) {
    console.error('[pitch-demo-setup] DATABASE_URL is required unless --pack-only is used.');
    process.exit(1);
  }

  const { getOwnerDb, closeDb } = await import('../backend/src/db/index.js');
  if (!process.env.UPLOADS_DIR || process.env.UPLOADS_DIR.startsWith('/app')) {
    process.env.UPLOADS_DIR = join(ROOT, 'backend', 'uploads');
  }
  const ownerDb = getOwnerDb();

  try {
    const admin = await ownerDb.prepare(
      `SELECT id, tenant_id, name FROM users WHERE email = 'admin@hbg.com' ORDER BY id LIMIT 1`,
    ).getAsync();
    if (!admin) {
      throw new Error('admin@hbg.com not found — run setup/init first.');
    }
    const tenantId = Number(admin.tenant_id);

    const existing = await ownerDb.prepare(
      `SELECT id, code FROM projects WHERE tenant_id = ? AND code = 'PITCH-2026' LIMIT 1`,
    ).getAsync(tenantId);
    const existingLive = await ownerDb.prepare(
      `SELECT id, code FROM projects WHERE tenant_id = ? AND code = 'PITCH-LIVE' LIMIT 1`,
    ).getAsync(tenantId);

    if (clean) {
      const client = await ownerDb.getPool().connect();
      try {
        await client.query('BEGIN');
        await client.query(`DELETE FROM project_suspensions WHERE tenant_id = $1 AND idempotency_key = 'pitch-demo-05-hold-01'`, [tenantId]);
        const res = await deletePitchProject(client, tenantId);
        await client.query('COMMIT');
        console.log(`[pitch-demo-setup] --clean complete: removed ${res.deleted} pitch project(s).`);
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
      await closeDb();
      process.exit(0);
    }

    if (existing && existingLive && !force) {
      const packRes = await generatePitchDemoPack(PACK_DIR);
      console.log(`[pitch-demo-setup] PITCH-2026 (id=${existing.id}) & PITCH-LIVE (id=${existingLive.id}) exist. Re-validated ${packRes.files.length} files in ${packRes.outDir}. Use --force to reseed.`);
      await closeDb();
      process.exit(0);
    }

    const client = await ownerDb.getPool().connect();
    let seeded;
    let seededLive;
    try {
      await client.query('BEGIN');
      if ((existing || existingLive) && force) {
        await deletePitchProject(client, tenantId);
      }
      const polyProbe = await client.query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='zones' AND column_name='polygon' LIMIT 1`,
      );
      const roleIds = await ensurePitchUsers(client, tenantId);
      const ctx = {
        tenantId,
        adminId: Number(admin.id),
        ceoId: roleIds.ceoId,
        pmId: roleIds.pmId || Number(admin.id),
        pmoId: roleIds.pmoId,
        siteId: roleIds.siteId,
        procId: roleIds.procId,
        acctId: roleIds.acctId,
        techId: roleIds.techId,
        hasPolygon: polyProbe.rows.length > 0,
      };
      if (force || !existing) seeded = await seedPitchProject(client, ctx);
      else {
        for (const uid of [ctx.adminId, ctx.ceoId, ctx.pmId, ctx.pmoId, ctx.siteId, ctx.procId, ctx.acctId, ctx.techId].filter(Boolean)) {
          await client.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [Number(existing.id), uid]);
        }
        seeded = { projectId: Number(existing.id), reused: true };
      }
      if (force || !existingLive) seededLive = await seedPitchLiveProject(client, ctx);
      else {
        for (const uid of [ctx.adminId, ctx.ceoId, ctx.pmId, ctx.pmoId, ctx.siteId, ctx.procId, ctx.acctId, ctx.techId].filter(Boolean)) {
          await client.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [Number(existingLive.id), uid]);
        }
        seededLive = { projectId: Number(existingLive.id), reused: true };
      }
      const demo05SuspensionId = await ensureDemo05Suspension(client, ctx);
      await client.query('COMMIT');
      seeded.demo05SuspensionId = demo05SuspensionId;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }

    const packRes = await generatePitchDemoPack(PACK_DIR);
    console.log(`[pitch-demo-setup] Seeded successfully (PITCH-2026=${seeded.projectId}, PITCH-LIVE=${seededLive.projectId}, businessToday=${today}):`);
    console.log('  PITCH-2026 coverage:', seeded);
    console.log('  PITCH-LIVE coverage:', seededLive);
    console.log(`[pitch-demo-setup] Generated ${packRes.files.length} validated pitch files in ${packRes.outDir}:`);
    for (const f of packRes.files) {
      console.log(`  - ${f.file} (${f.docType}, parsedRows=${f.parsedRows})`);
    }
    await closeDb();
    process.exit(0);
  } catch (e) {
    console.error('[pitch-demo-setup] ERROR:', e.message);
    await closeDb().catch(() => {});
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
