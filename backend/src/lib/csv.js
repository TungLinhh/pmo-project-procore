// CSV cell escaping + chống formula injection, dùng chung cho MỌI chỗ xuất CSV
// (audit export, AP ledger, ERP push, data-readiness gaps).
//
// Vì sao: Excel/Google Sheets thực thi ô bắt đầu bằng `=`, `+`, `-`, `@`
// (và tab/CR đứng đầu) như công thức. Một vendor_name `=HYPERLINK(...)` trong
// file CSV xuất ra là một lỗ injection vào máy người mở file. Prefix `'` biến
// ô thành text; Excel hiểu dấu nháy đứng đầu là "ép kiểu text".
//
// Quy ước: escape theo RFC 4180 (bọc nháy khi có , " \n \r) và prefix `'`
// TRƯỚC khi bọc nháy, để dữ liệu gốc vẫn đọc lại được (chỉ thêm một ký tự).

const FORMULA_START = /^[=+\-@\t\r]/;
import { localDateStr } from './dates.js';

/**
 * @param {unknown} v giá trị ô (Date → YYYY-MM-DD, object → JSON, null → '')
 * @param {{alwaysQuote?: boolean}} [opts] alwaysQuote cho nơi cũ luôn bọc nháy
 * @returns {string} ô CSV an toàn
 */
export function csvCell(v, { alwaysQuote = false } = {}) {
  if (v == null) return '';
  const s = v instanceof Date
    ? localDateStr(v)
    : typeof v === 'object'
      ? JSON.stringify(v)
      : String(v);
  const guarded = FORMULA_START.test(s) ? `'${s}` : s;
  return alwaysQuote || /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function csvLine(values, opts) {
  return values.map((v) => csvCell(v, opts)).join(',');
}
