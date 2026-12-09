// Trạng thái báo cáo ngày được phép sửa / nạp lại — một nguồn cho cả route
// (routes/daily.js) và đường nạp Excel (services/ingest/daily_report.js).
//
// Vì sao phải dùng chung: route đã khoá báo cáo đã duyệt bằng 409
// DAILY_REPORT_LOCKED, nhưng đường nạp lại file Excel đi thẳng vào upsert và
// DELETE/INSERT các bảng con. Nếu mỗi nơi tự viết danh sách trạng thái thì đường
// nạp file là cửa sau của luật khoá — đúng lỗ D1 đã đo được: nạp lại vào báo
// cáo APPROVED trả 200 và thay toàn bộ dòng con.
export const DAILY_REPORT_EDITABLE_STATUSES = Object.freeze(['DRAFT', 'REJECTED']);

const EDITABLE = new Set(DAILY_REPORT_EDITABLE_STATUSES);

export const isDailyReportEditable = (status) => EDITABLE.has(status);

// Một lỗi 409 duy nhất cho cả hai đường; `code` là hợp đồng API (errorBody giữ
// lại ở 4xx), `status` để route trả đúng 409 thay vì 500.
export function dailyReportLocked(status) {
  return Object.assign(
    new Error(`Báo cáo ngày đang ở trạng thái ${status ?? 'NULL'}; không sửa hoặc nạp lại được. Huỷ báo cáo rồi nhập bản mới.`),
    { status: 409, code: 'DAILY_REPORT_LOCKED' },
  );
}
