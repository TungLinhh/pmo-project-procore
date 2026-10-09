// Progress definitions chung (T12, MET01): date-only, null-safe, scale-aware.
// progress_pct thô có thể 0..1 hoặc 0..100 (sheet tay); null nghĩa là CHƯA BIẾT
// (không đoán 0, không bù trung bình). So sánh ngày bằng chuỗi YYYY-MM-DD —
// không Date.parse/new Date (lệch ngày ở múi giờ dương). Pure, không I/O.
export function normalizeProgress(value) {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  const scaled = parsed > 1 ? parsed / 100 : parsed;
  return Math.max(0, Math.min(1, scaled));
}

export function isCompleteProgress(value) {
  const p = normalizeProgress(value);
  return p != null && p >= 1;
}

export function toDateOnlyT12(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

// Quá hạn: chưa xong (theo tiến độ chuẩn hoá) + hạn (date-only) đã qua + trạng
// thái chưa DONE. Hạn là hôm nay → chưa quá hạn (date-only, không giờ giấc).
export function isOverdueSchedule(row, today) {
  const todayText = toDateOnlyT12(today) || toDateOnlyT12(new Date());
  if (isCompleteProgress(row?.progress_pct)) return false;
  if (String(row?.status || '').toUpperCase() === 'DONE') return false;
  const plan = toDateOnlyT12(row?.plan_end_date);
  if (plan == null) return false;
  return plan < todayText;
}

export function classifyScheduleItem(row, today) {
  const p = normalizeProgress(row?.progress_pct);
  const complete = p != null && p >= 1;
  const unknownProgress = p == null;
  const overdue = isOverdueSchedule(row, today);
  const reasons = [];
  if (unknownProgress) reasons.push('missing progress_pct: unknown, never counted as 0 or imputed');
  if (toDateOnlyT12(row?.plan_end_date) == null) reasons.push('missing plan_end_date: timeliness unknown');
  if (row?.progress_pct != null && row.progress_pct !== '' && Number.isFinite(Number(row.progress_pct)) && Number(row.progress_pct) > 1) {
    reasons.push('progress rescaled 0..100 to 0..1');
  }
  return { complete, overdue, unknownProgress, progress: p, reasons };
}

// Tách đếm hoàn thành (count) khỏi % gia quyền (weighted): trả completed/total
// + danh sách thiếu (không đoán). Weighted % vẫn do metric earned tính riêng.
export function scheduleCompletion(rows, today) {
  const list = rows || [];
  let completed = 0;
  const missing = [];
  list.forEach((r, i) => {
    const c = classifyScheduleItem(r, today);
    if (c.complete) completed++;
    else if (c.unknownProgress) missing.push(i);
  });
  return { completed, total: list.length, missing };
}
