// Generic ingestor for tabular files. PG-only. Mô hình A wizard.
import { getDb } from '../../db/index.js';
import { recordFailure } from './failures.js';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { readSheet, readWorkbook, parseCsvRows, toText, toInt, findDataStart } from '../../lib/excel.js';

const COL_COUNT = 10;
const HEADER_KEYWORDS = ['stt', 'tt', 'no', 'no.'];

function parseRow(row, colCount) {
  const rawStt = toText(row[0]);
  if (!rawStt || !/^\d+$/.test(rawStt)) return null;
  const ordinal = toInt(rawStt);
  if (!ordinal || ordinal <= 0) return null;
  const out = { ordinal };
  for (let c = 0; c < colCount; c++) out[`col_${c + 1}`] = toText(row[c + 1]);
  return out;
}

function parseHeaderlessOrDirectRow(row, ordinal, colCount) {
  const values = [];
  for (let c = 0; c < colCount; c++) values.push(toText(row[c]));
  if (values.every((v) => v == null)) return null;
  const out = { ordinal };
  for (let c = 0; c < colCount; c++) out[`col_${c + 1}`] = values[c];
  return out;
}

export async function parse(filePath, projectId, options = {}) {
  const docType = options.docType || 'generic';
  const sheets = [];
  // CSV: một file = một "sheet" đặt tên theo tên file; cùng luật tìm header
  // và cột với Excel (dòng đầu tiên STT + dữ liệu từ dòng có số thứ tự).
  // Bổ sung Foundry-style fallback: nếu sheet/CSV không dùng cột STT số nguyên
  // ở cột 0 (vd file export hệ thống ngoài bắt đầu bằng mã/tên), tự nhận dòng
  // tiêu đề đầu tiên và gán ordinal tuần tự 1..N để không rơi dữ liệu về 0 dòng.
  const sheetInputs = String(filePath).toLowerCase().endsWith('.csv')
    ? [{ sheetName: basename(filePath).replace(/\.csv$/i, ''), rows: parseCsvRows(readFileSync(filePath, 'utf8')) }]
    : readWorkbook(filePath).SheetNames.map((sheetName) => ({ sheetName, rows: readSheet(filePath, sheetName) }));
  for (const { sheetName, rows } of sheetInputs) {
    if (rows.length < 2) continue;
    let headers = null;
    const sheetRows = [];
    if (rows.length >= 3) {
      const dataStart = findDataStart(rows, { codeCol: 0, nameCol: 1, headerKeywords: HEADER_KEYWORDS, maxScan: 40 });
      for (let r = dataStart; r < rows.length; r++) {
        const parsed = parseRow(rows[r] || [], COL_COUNT);
        if (parsed) sheetRows.push({ rowIndex: r + 1, ...parsed });
      }
      if (sheetRows.length > 0 && dataStart > 0) {
        const hRow = rows[dataStart - 1] || [];
        headers = Array.from({ length: COL_COUNT }, (_, c) => toText(hRow[c + 1])).filter(Boolean);
      }
    }
    if (sheetRows.length === 0) {
      let headerIdx = -1;
      for (let r = 0; r < Math.min(20, rows.length - 1); r++) {
        const row = rows[r] || [];
        const nonEmpty = row.map((v) => toText(v)).filter(Boolean);
        // Skip visual org-chart / diagram sheets for navigator doc types unless
        // columns 0..3 hold a structured table header.
        const isVisualDiagram = (docType === 'file_index' || docType === 'zone_map') && (
          nonEmpty.length < 2 || row.length > 20 || !row.slice(0, 4).some((v) => toText(v))
        );
        if (!isVisualDiagram && nonEmpty.length >= 2) {
          headerIdx = r;
          headers = Array.from({ length: COL_COUNT }, (_, c) => toText(row[c]));
          break;
        }
      }
      if (headerIdx >= 0) {
        let seq = 0;
        for (let r = headerIdx + 1; r < rows.length; r++) {
          const parsed = parseHeaderlessOrDirectRow(rows[r] || [], seq + 1, COL_COUNT);
          if (parsed) {
            seq++;
            sheetRows.push({ rowIndex: r + 1, ...parsed });
          }
        }
      }
    }
    if (sheetRows.length > 0) sheets.push({ sheet: sheetName, ...(headers?.some(Boolean) ? { headers } : {}), rows: sheetRows });
  }
  const totalRows = sheets.reduce((s, x) => s + x.rows.length, 0);
  if (totalRows === 0 && (docType === 'file_index' || docType === 'zone_map')) {
    return {
      docType,
      sheets: [],
      totalRows: 0,
      reference_only: true,
      note: 'Diagram or index file without tabular data rows',
    };
  }
  return { docType, sheets, totalRows };
}

export async function commit(parsed, projectId, options = {}) {
  const db = getDb();
  const docType = parsed.docType || options.docType || 'generic';
  if (parsed.reference_only && (parsed.totalRows ?? 0) === 0) {
    return {
      doc_type: docType,
      ok: 0,
      errors: 0,
      skipped: 'reference',
      items: [],
      note: parsed.note || 'Diagram/index reference file, nothing committed',
    };
  }
  const report = { doc_type: docType, ok: 0, errors: 0, items: [] };
  for (const sheet of parsed.sheets) {
    for (const [idx, row] of sheet.rows.entries()) {
      try {
        const rowData = {
          project_id: projectId, doc_type: docType, source_sheet: sheet.sheet, ordinal: row.ordinal,
          upload_id: options.uploadId ?? null,
        };
        for (let c = 0; c < COL_COUNT; c++) rowData[`col_${c + 1}`] = row[`col_${c + 1}`];
        await db.upsert('generic_sheets',
          { conflictCols: ['project_id', 'doc_type', 'source_sheet', 'ordinal'] },
          rowData
        );
        report.ok++;
      } catch (e) {
        recordFailure(report, { sheet: sheet.sheet, row: row.rowIndex ?? idx + 1, message: e.message });
      }
    }
  }
  return report;
}

export async function ingestGenericTabular(filePath, projectId, options = {}) {
  const parsed = await parse(filePath, projectId, options);
  return await commit(parsed, projectId, options);
}
