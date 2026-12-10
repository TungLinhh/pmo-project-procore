// Đồng hồ nghĩa vụ thanh toán hợp đồng (P0-2, NĐ 210/2026): hợp đồng thuộc
// chế độ hậu-01/7/2026 phải thanh toán trong 14 ngày làm việc kể từ mốc neo.
// Mốc neo tự chốt khi chưa có khách thật (quyết định 2026-12-10): ngày nộp hồ
// sơ thanh toán (payment_requests.request_date), thiếu thì ngày hóa đơn
// (invoices.invoice_date) do route chọn. Neo vào ngày duyệt bị loại vì nó cho
// phép kéo dài hạn bằng cách chậm duyệt — đồng hồ phải chạy từ lúc bên có
// nghĩa vụ nhận hồ sơ.
// Ngày làm việc = thứ Hai–Thứ Sáu trừ ngày nghỉ trong site_holidays
// (toàn cục + theo tenant). Hàm tính là thuần trên chuỗi ngày lịch
// YYYY-MM-DD: không dùng Date của máy chủ cho ý nghĩa ngày lịch.
import { parseDateOnly, addDaysStr } from './dates.js';

export const POST_2026_DUE_WORKING_DAYS = 14;

function utcWeekday(parsed) {
  return new Date(Date.UTC(parsed.y, parsed.mo - 1, parsed.d)).getUTCDay();
}

// Cộng n ngày làm việc vào mốc neo: ngày neo không tính, mỗi bước nhảy sang
// ngày lịch tiếp theo và chỉ đếm khi đó là ngày làm việc.
export function computeDueDate(anchorDateStr, { workingDays = POST_2026_DUE_WORKING_DAYS, holidays = [] } = {}) {
  if (!parseDateOnly(typeof anchorDateStr === 'string' ? anchorDateStr : '')) return null;
  const holidaySet = holidays instanceof Set ? holidays : new Set(holidays);
  let current = anchorDateStr.slice(0, 10);
  let left = Number(workingDays);
  if (!Number.isFinite(left) || left < 0) left = POST_2026_DUE_WORKING_DAYS;
  while (left > 0) {
    current = addDaysStr(current, 1);
    const parsed = parseDateOnly(current);
    const wd = utcWeekday(parsed);
    if (wd === 0 || wd === 6 || holidaySet.has(current)) continue;
    left -= 1;
  }
  return current;
}

// Nạp ngày nghỉ theo chân trời tìm kiếm từ mốc neo, không theo giá trị đích
// (đích chưa biết trước khi tính). Quá chân trời không có ngày nghỉ nào được
// nạp thì kết quả vẫn tính được nhưng có thể thiếu ngày nghỉ chưa seed;
// seed hiện có tới cuối 2027 nên mốc neo trong 2026-2027 luôn đủ.
export async function loadSiteHolidays(db, tenantId, fromDateStr, { horizonDays = 120 } = {}) {
  const from = typeof fromDateStr === 'string' ? fromDateStr.slice(0, 10) : null;
  if (!from || !parseDateOnly(from)) return [];
  const to = addDaysStr(from, horizonDays);
  const rows = await db.prepare(
    `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d FROM site_holidays
     WHERE holiday_date >= ? AND holiday_date <= ?
       AND (tenant_id IS NULL OR tenant_id = ?)
     ORDER BY holiday_date`,
  ).allAsync(from, to, tenantId ?? null);
  return rows.map((r) => r.d).filter(Boolean);
}

export async function computeContractDueDate(db, { anchorDate, tenantId } = {}) {
  const holidays = await loadSiteHolidays(db, tenantId, anchorDate);
  return computeDueDate(anchorDate, { holidays });
}
