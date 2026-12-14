// Ingestion: Subcontractor Directory (file: Quy trình thuê thầu phụ, tổ đội.xlsx)
// PG-only. Mô hình A wizard: parse() returns rows, commit() inserts them.
import { getDb } from '../../db/index.js';
import { recordFailure } from './failures.js';
import { readSheet, readWorkbook, toText, findDataStart } from '../../lib/excel.js';
import { norm } from '../../lib/classify.js';

const HEADER_KEYWORDS = ['stt', 'tt', 'no', 'no.'];

function isWorkPackageMatrixSheet(rows, dataStart) {
  for (let r = Math.max(0, dataStart - 3); r < dataStart; r++) {
    const col1 = norm(toText(rows[r]?.[1]));
    if (!col1) continue;
    if (/noi dung cong viec|hang muc cong viec/.test(col1) && !/ten|ho|nha thau|to doi|don vi/.test(col1)) {
      return true;
    }
  }
  return false;
}

function parseRow(row) {
  const name = toText(row[1]);
  if (!name) return null;
  const rawStatus = toText(row[8]);
  // `subcontractors.status` is Postgres enum master_status (ACTIVE/INACTIVE).
  // Many sheets put notes or assigned scope text in col 8, which would fail enum validation.
  const status = rawStatus && /^(ACTIVE|INACTIVE)$/i.test(rawStatus.trim())
    ? rawStatus.trim().toUpperCase()
    : 'ACTIVE';
  return {
    name,
    capability_summary: toText(row[2]),
    status,
    is_internal_team: false,
  };
}

export async function parse(filePath, projectId) {
  const wb = readWorkbook(filePath);
  const sheets = [];
  for (const sheetName of wb.SheetNames) {
    const rows = readSheet(filePath, sheetName);
    const dataStart = findDataStart(rows, { codeCol: 0, nameCol: 1, headerKeywords: HEADER_KEYWORDS, maxScan: 20 });
    if (isWorkPackageMatrixSheet(rows, dataStart)) continue;
    const sheetRows = [];
    for (let r = dataStart; r < rows.length; r++) {
      const parsed = parseRow(rows[r] || []);
      if (parsed) sheetRows.push({ rowIndex: r + 1, ...parsed });
    }
    if (sheetRows.length > 0) sheets.push({ sheet: sheetName, rows: sheetRows });
  }
  return { sheets, totalRows: sheets.reduce((s, x) => s + x.rows.length, 0) };
}

export async function commit(parsed, projectId, tenantId) {
  const db = getDb();
  if (tenantId == null) throw new Error('commit: tenantId required');
  const report = { doc_type: 'subcontractor_directory', ok: 0, errors: 0, items: [] };
  for (const sheet of parsed.sheets) {
    for (const [idx, row] of sheet.rows.entries()) {
      try {
        // `setCols` tường minh: chỉ cập nhật cột thực sự thuộc sheet. `status` là
        // cột vòng đời (xoá mềm đặt `INACTIVE` ở `routes/master-data.js`) nên không
        // được hồi sinh; `is_internal_team` được đặt tay trong ứng dụng.
        await db.upsert('subcontractors',
          { conflictCols: ['tenant_id', 'name'], setCols: ['capability_summary'] },
          { tenant_id: tenantId, name: row.name, capability_summary: row.capability_summary, status: row.status, is_internal_team: row.is_internal_team }
        );
        report.ok++;
      } catch (e) {
        recordFailure(report, { sheet: sheet.sheet, row: row.rowIndex ?? idx + 1, ref: row.name, message: e.message, keep: { name: row.name } });
      }
    }
  }
  return report;
}

export async function ingestSubcontractorDirectory(filePath, projectId, tenantId) {
  const parsed = await parse(filePath, projectId);
  return await commit(parsed, projectId, tenantId);
}
