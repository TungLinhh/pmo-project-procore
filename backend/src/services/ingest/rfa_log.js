// Ingestion: RFA Log (workbook nhật ký trình duyệt của dự án).
// PG-only. Mô hình A wizard: parse() returns rows, commit() inserts them.
import { getDb } from '../../db/index.js';
import { recordFailure } from './failures.js';
import { readSheet, readWorkbook, toText, toInt, toDate, findDataStart } from '../../lib/excel.js';
import { norm } from '../../lib/classify.js';

const HEADER_KEYWORDS = ['stt', 'tt', 'no', 'no.', 'rfa', 'mcr', 'mã'];

// Cột ngày theo vai trò, đọc từ HEADER chứ không theo vị trí.
//
// Bản cũ gán `date_sp/date_pm/date_tp/date_sh` đều từ `row[10]` (và `date_ma` từ
// `row[6]`), nên bốn cột vai trò luôn chứa cùng một ô. Header thật khai báo từng
// cột riêng, nên map theo header là cách duy nhất đúng cho mọi file.
const ROLE_COLS = [
  ['date_ma', /(^|\s)ma(\s|$)/],
  ['date_sp', /(^|\s)sp(\s|$)/],
  ['date_pm', /(^|\s)pm(\s|$)/],
  ['date_tp', /(^|\s)tp(\s|$)/],
  ['date_sh', /(^|\s)sh(\s|$)/],
];

// Dò header (mọi dòng TRƯỚC dòng dữ liệu đầu) để tìm cột ngày của từng vai trò.
// Chỉ nhận ô "trông như cột ngày" (có ngày/date/thời gian) để `Mã` không bị nhầm
// thành vai trò MA. Không thấy cột nào → null, không đoán vị trí.
export function locateRoleColumns(rows, dataStart) {
  const out = {};
  const dateish = (t) => /ngay|date|thoi gian/.test(t);
  for (let r = 0; r < Math.min(dataStart, rows.length); r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const t = norm(row[c]);
      if (!t) continue;
      const role = ROLE_COLS.find(([key, re]) => out[key] == null && re.test(t));
      if (role && dateish(t)) { out[role[0]] = c; continue; }
      if (out.approval_date == null && /phe duyet|approval|approved/.test(t) && !role) out.approval_date = c;
    }
  }
  return out;
}

function parseRow(row, cols) {
  const ordinal = toInt(row[0]);
  const rfaCode = toText(row[1]) || toText(row[2]);
  if (!ordinal || !rfaCode) return null;
  const at = (key) => (cols[key] != null ? toDate(row[cols[key]]) : null);
  return {
    ordinal,
    rfa_code: rfaCode,
    description_vi: toText(row[3]),
    date_ma: at('date_ma'),
    date_sp: at('date_sp'),
    date_pm: at('date_pm'),
    date_tp: at('date_tp'),
    date_sh: at('date_sh'),
    approval_date: at('approval_date'),
  };
}

export async function parse(filePath, projectId) {
  const wb = readWorkbook(filePath);
  const sheets = [];
  for (const sheetName of wb.SheetNames) {
    const rows = readSheet(filePath, sheetName);
    if (rows.length < 5) continue;
    const dataStart = findDataStart(rows, { codeCol: 0, nameCol: 1, headerKeywords: HEADER_KEYWORDS, maxScan: 40 });
    const cols = locateRoleColumns(rows, dataStart);
    const sheetRows = [];
    for (let r = dataStart; r < rows.length; r++) {
      const row = rows[r] || [];
      const parsed = parseRow(row, cols);
      if (parsed) sheetRows.push({ rowIndex: r + 1, ...parsed });
    }
    if (sheetRows.length > 0) sheets.push({ sheet: sheetName, rows: sheetRows });
  }
  return { sheets, totalRows: sheets.reduce((s, x) => s + x.rows.length, 0) };
}

export async function commit(parsed, projectId) {
  const db = getDb();
  const report = { doc_type: 'rfa_log', ok: 0, errors: 0, items: [] };
  for (const sheet of parsed.sheets) {
    for (const [idx, row] of sheet.rows.entries()) {
      try {
        await db.upsert('rfa_log',
          { conflictCols: ['project_id', 'rfa_code'] },
          {
            project_id: projectId, source_sheet: sheet.sheet,
            ordinal: row.ordinal, rfa_code: row.rfa_code, description_vi: row.description_vi,
            date_ma: row.date_ma, date_sp: row.date_sp, date_pm: row.date_pm,
            date_tp: row.date_tp, date_sh: row.date_sh, approval_date: row.approval_date,
          }
        );
        report.ok++;
      } catch (e) {
        recordFailure(report, { sheet: sheet.sheet, row: row.rowIndex ?? idx + 1, ref: row.rfa_code, message: e.message, keep: { code: row.rfa_code } });
      }
    }
  }
  return report;
}

export async function ingestRFALog(filePath, projectId) {
  const parsed = await parse(filePath, projectId);
  return await commit(parsed, projectId);
}
