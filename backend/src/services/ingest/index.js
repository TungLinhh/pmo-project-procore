// Ingestion router — dispatches by doc_type
// Each ingestor now exposes parse() (read file → rows) and commit() (rows → DB).
// ingest() is a backward-compatible wrapper that calls parse() then commit().
//
// Wizard flow (Mô hình A):
//   1. POST /api/upload         → upload file, returns upload_id
//   2. POST /api/upload/:id/configure → set project_id, zone_id, doc_type
//   3. POST /api/upload/:id/preview   → returns parsed rows (no DB writes)
//   4. POST /api/upload/:id/commit    → actually inserts the rows
import { ingestDailyReport } from './daily_report.js';
import { ingestBusinessProcess } from './business_process.js';
import { ingestShopDrawing } from './shop_drawing.js';
import { ingestConstructionSchedule } from './construction_schedule.js';
import { ingestMaterialSupply } from './material_supply.js';
import { ingestSubcontractorDirectory } from './subcontractor_directory.js';
import { ingestResourceDirectory } from './resource_directory.js';
import { ingestRFALog } from './rfa_log.js';
import { ingestGenericTabular } from './generic_tabular.js';
import { ingestProjectLevel } from './project_level.js';
import { getDb } from '../../db/index.js';

export const GENERIC_TYPES = new Set(['manpower_master_plan', 'shop_master', 'work_management', 'other_approved', 'file_index', 'zone_map', 'payment_progress']);
const PROJECT_LEVEL_TYPES = new Set(['construction_schedule', 'shop_drawing', 'material_supply']);

// Map doc_type → { parse(filePath, opts), commit(parsed, opts) }
import { parse as parseDailyReport, commit as commitDailyReport } from './daily_report.js';
import { parse as parseBusinessProcess, commit as commitBusinessProcess } from './business_process.js';
import { parse as parseShopDrawing, commit as commitShopDrawing } from './shop_drawing.js';
import { parse as parseConstructionSchedule, commit as commitConstructionSchedule } from './construction_schedule.js';
import { parse as parseMaterialSupply, commit as commitMaterialSupply } from './material_supply.js';
import { parse as parseSubcontractorDirectory, commit as commitSubcontractorDirectory } from './subcontractor_directory.js';
import { parse as parseResourceDirectory, commit as commitResourceDirectory } from './resource_directory.js';
import { parse as parseRFALog, commit as commitRFALog } from './rfa_log.js';
import { parse as parseGenericTabular, commit as commitGenericTabular } from './generic_tabular.js';
import { parse as parseProjectLevel, commit as commitProjectLevel } from './project_level.js';
import { parse as parseSpAp, commit as commitSpAp } from './sp_ap.js';
import { parse as parsePaymentAr, commit as commitPaymentAr } from './payment_ar.js';

import * as qualityImport from './data_quality.js';
export const INGESTORS = {
  data_quality: qualityImport,
  daily_report: {
    parse: (fp, opts) => parseDailyReport(fp, opts.projectId),
    commit: (parsed, opts) => commitDailyReport(parsed, opts.projectId),
  },
  business_process: {
    parse: (fp, opts) => parseBusinessProcess(fp, opts.tenantId, opts.processCode || 'project_execution'),
    commit: (parsed, opts) => commitBusinessProcess(parsed, opts.tenantId, opts.processCode || 'project_execution'),
  },
  shop_drawing: {
    parse: (fp, opts) => parseShopDrawing(fp, opts.projectId, opts.zoneCode),
    commit: (parsed, opts) => commitShopDrawing(parsed, opts.projectId, opts.zoneCode, opts.uploadId),
  },
  construction_schedule: {
    parse: (fp, opts) => parseConstructionSchedule(fp, opts.projectId, opts.zoneCode),
    commit: (parsed, opts) => commitConstructionSchedule(parsed, opts.projectId, opts.zoneCode, opts.uploadId),
  },
  material_supply: {
    parse: (fp, opts) => parseMaterialSupply(fp, opts.projectId, opts.zoneCode),
    commit: (parsed, opts) => commitMaterialSupply(parsed, opts.projectId, opts.zoneCode, opts.uploadId),
  },
  subcontractor_directory: {
    parse: (fp, opts) => parseSubcontractorDirectory(fp, opts.projectId),
    commit: (parsed, opts) => commitSubcontractorDirectory(parsed, opts.projectId, opts.tenantId),
  },
  resource_directory: {
    parse: (fp, opts) => parseResourceDirectory(fp, opts.tenantId),
    commit: (parsed, opts) => commitResourceDirectory(parsed, opts.tenantId),
  },
  rfa_log: {
    parse: (fp, opts) => parseRFALog(fp, opts.projectId),
    commit: (parsed, opts) => commitRFALog(parsed, opts.projectId),
  },
  // Supplier-AP: same register grain as material_supply + payment columns.
  // The ONLY ingestor writing money tables (contracts/invoices/PRs/payments).
  supplier_payment: {
    parse: (fp, opts) => parseSpAp(fp, opts.projectId, opts.zoneCode),
    commit: (parsed, opts) => commitSpAp(parsed, opts.projectId, opts.zoneCode, opts.uploadId),
  },
  // AR (phải thu từ CĐT): writes ONLY ar_contracts/ar_lines, never AP tables.
  payment_ar: {
    parse: (fp, opts) => parsePaymentAr(fp, opts.projectId),
    commit: (parsed, opts) => commitPaymentAr(parsed, opts.projectId, opts.zoneCode, opts.uploadId),
  },
};

for (const t of GENERIC_TYPES) {
  // Phải truyền `uploadId` (và `zoneCode`) xuống. Trước đây chỉ `{ docType: t }` nên
  // `opts.uploadId` luôn `undefined` ⇒ `generic_tabular.js:45` ghi
  // `upload_id: null` cho **mọi** dòng. Hậu quả đo được ở `routes/upload.js:141`:
  // nhánh lọc theo `upload_id` là code chết, nên 7 loại tài liệu này luôn rơi về
  // chế độ "xem toàn dự án" — mở chi tiết một file lại thấy dòng của **file khác**
  // trộn vào, không phải vì người dùng chọn sai mà vì hệ thống không biết dòng đó
  // thuộc file nào.
  INGESTORS[t] = {
    parse: (fp, opts) => parseGenericTabular(fp, opts.projectId, { docType: t, uploadId: opts.uploadId }),
    commit: (parsed, opts) => commitGenericTabular(parsed, opts.projectId, { docType: t, uploadId: opts.uploadId }),
  };
}

// Reference-only stub: work-breakdown navigators (SƠ ĐỒ CÂY) carry data in
// drawing shapes, not cells — nothing to parse. parse() succeeds with zero
// rows so the file is *classified*, commit() reports a skip (not a failure)
// so the review queue shows SKIPPED_REFERENCE with a reason.
INGESTORS.work_breakdown = {
  parse: async (fp, opts) => ({ zone: null, sheets: [], totalRows: 0, reference_only: true, note: 'Drawing-shapes only, no cell data' }),
  commit: async (parsed, opts) => ({ ok: 0, errors: 0, skipped: 'reference', items: [], note: 'Reference file, nothing committed' }),
};

// Backward-compatible: parse + commit in one call
export async function ingest(filePath, docType, opts) {
  const i = INGESTORS[docType];
  if (!i) {
    if (PROJECT_LEVEL_TYPES.has(docType)) {
      // Project-level: parse each sheet, return parsed per sheet
      return await ingestProjectLevel.parse(filePath, opts.projectId, { docType });
    }
    throw new Error(`Doc type '${docType}' not yet supported. Add an ingestor.`);
  }
  const parsed = await i.parse(filePath, opts);
  return await i.commit(parsed, opts);
}

export async function findOrCreateProject(tenantId, projectCode, extra = {}, createdBy = null) {
  const db = getDb();
  const read = () => db.prepare('SELECT id, code FROM projects WHERE tenant_id = ? AND code = ?').getAsync(tenantId, projectCode);
  let project = await read();
  let created = false;
  if (!project) {
    // ON CONFLICT thay vì để unique index ném 23505: hai request song song cùng
    // mã thì kẻ thua trước đây nhận 500 kèm thông điệp thô của Postgres.
    // DO NOTHING trả 0 dòng khi thua; đọc lại để lấy dòng của kẻ thắng.
    const r = await db.prepare(`
      INSERT INTO projects (tenant_id, code, name_vi, name_en, package, rev_prefix)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, code) DO NOTHING
      RETURNING id
    `).getAsync(tenantId, projectCode, extra.name_vi || projectCode, extra.name_en || null, extra.package || null, extra.rev_prefix || null);
    if (r) {
      project = { id: Number(r.id), code: projectCode };
      created = true;
    } else {
      project = await read();
    }
    // The creator must be able to READ the project right after creating it:
    // checkProjectAccess() requires a project_members row for non-global roles,
    // so a PM who created the project via upload got 404 on the next screen.
    // Chỉ gán khi chính lời gọi này tạo dòng: gán cho dự án có sẵn sẽ cho bất kỳ
    // ai đoán đúng mã tự gia nhập.
    if (created && createdBy != null && project) {
      await db.prepare('INSERT INTO project_members (project_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING')
        .runAsync(project.id, createdBy);
    }
  }
  return project;
}

export async function findOrCreateZone(projectId, zoneCode, zoneName = null) {
  const db = getDb();
  const code = String(zoneCode).trim();
  if (!code) return null;
  // Tra cứu **không phân biệt hoa thường**, và chỉ tạo khi không mơ hồ.
  //
  // `zones_project_code_idx` là unique nhưng **phân biệt hoa thường**, nên `b1` và
  // `B1` cùng tạo được ⇒ cùng một khu vực vật lý thành hai zone. Hậu quả đo được ở
  // `bim.js:50-53` (chính file đó ghi rõ): `GET /projects/:id/otd`
  // (`routes/otd.js:66 GROUP BY zone_id, z.code`) ra hai dòng trùng `zone_code`, và
  // truy vấn của `bim.js` (`UPPER(code) = UPPER(?) … count(*) = 1`) từ chối gắn model
  // vào cả hai.
  const read = () => db.prepare(
    'SELECT id, code FROM zones WHERE project_id = ? AND UPPER(code) = UPPER(?)',
  ).getAsync(projectId, code);
  let zone = await read();
  if (!zone) {
    // Cùng lý do với findOrCreateProject: hai request song song cùng mã zone
    // trước đây để 23505 nổi lên thành 500. DO NOTHING rồi đọc lại.
    const r = await db.prepare(`
      INSERT INTO zones (project_id, code, name_vi, name_en) VALUES (?, ?, ?, ?)
      ON CONFLICT (project_id, code) DO NOTHING
      RETURNING id
    `).getAsync(projectId, code, zoneName || code, zoneName || code);
    zone = r ? { id: Number(r.id), code } : await read();
  }
  return zone;
}
