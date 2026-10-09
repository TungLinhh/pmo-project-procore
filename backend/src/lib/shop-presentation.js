// Shop read model (T11, SHOP01 + Q1): official status thô là nguồn duy nhất cho
// trạng thái chính thức. Ngày legacy (approval_date/actual_submit_date) chỉ nuôi
// DERIVED presentation (+ conflict) — không bao giờ backfill APPROVED, không ghi DB.
// Pure: không I/O, không Date.now ẩn (today truyền vào để test được).
export const REVIEW_PENDING_STATUSES = ['SUBMITTED', 'REVIEW'];
export const REVIEW_OVERDUE_DAYS = 3;

function daysBefore(dateText, days) {
  const d = new Date(`${dateText}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// Chuẩn hoá date-only, không trôi ngày qua UTC (cột date về Date lúc nửa đêm
// local; toISOString ép UTC sẽ lệch một ngày ở múi giờ dương).
export function toDateOnly(value) {  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export function classifyShopDrawing(row, today) {
  const official = String(row?.status || 'DRAFT').toUpperCase();
  const todayText = toDateOnly(today) || toDateOnly(new Date());
  const planned = toDateOnly(row?.planned_submit_date);
  const actual = toDateOnly(row?.actual_submit_date);
  const approval = toDateOnly(row?.approval_date);
  const hasRound1 = row?.rs1_actual_date != null && toDateOnly(row?.rs1_actual_date) != null;
  const reasons = [];
  if (planned == null) reasons.push('missing planned_submit_date: submission timing unknown, never counted as late');
  if (actual == null && REVIEW_PENDING_STATUSES.includes(official)) {
    reasons.push('missing actual_submit_date: review lateness measured from planned_submit_date');
  }
  // Q1: approval_date legacy mà official không APPROVED là mâu thuẫn trình bày,
  // không phải phê duyệt. Chỉ derived + conflict.
  const approvedSignal = approval != null;
  const conflict = approvedSignal && official !== 'APPROVED';
  const reviewPending = REVIEW_PENDING_STATUSES.includes(official);
  // Chậm trình: có hạn, chưa trình, đã quá hạn — độc lập official (kể cả DRAFT).
  const submissionLate = planned != null && actual == null && planned < todayText;
  // Chậm duyệt: đang chờ duyệt chính thức và ngày trình hiệu dụng quá 3 ngày
  // (cùng ngưỡng với attention "chờ duyệt quá 3 ngày").
  const effectiveSubmit = actual || planned;
  const overdueCutoff = daysBefore(todayText, REVIEW_OVERDUE_DAYS);
  const reviewOverdue = reviewPending && effectiveSubmit != null && effectiveSubmit < overdueCutoff;
  // Revision: đã qua ít nhất một vòng trình lại (rs1 có ngày thực tế).
  const revision = hasRound1;
  return {
    officialStatus: official,
    derived: { reviewPending, submissionLate, reviewOverdue, revision, approvedSignal },
    conflict,
    reasons,
  };
}

// Hàng chờ duyệt chính thức (official SUBMITTED/REVIEW) — dùng cho metric backlog.
export function shopReviewBacklog(rows, today) {
  return (rows || []).filter((r) => classifyShopDrawing(r, today).derived.reviewPending);
}
