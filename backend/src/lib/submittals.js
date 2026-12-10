// Submittal v2 — pure helpers.
//
// Trạng thái sau mỗi lần review do engine dùng chung quyết định
// (`lib/approvals.js:submittalStatusFor`, Pha 8); file này giữ danh mục hợp lệ
// và cửa sổ trạng thái cho phép sửa/tạo bản sửa.

export const SUBMITTAL_TYPES = [
  'SHOP_DRAWING', 'MATERIAL', 'METHOD_STATEMENT', 'RFI', 'SAMPLE', 'MOCKUP', 'AS_BUILT',
];

export const REVIEW_RESULTS = ['APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED'];

/** Bản sửa được phép tạo khi submittal đang ở các trạng thái này. */
export const REVISABLE_FROM = new Set(['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING', 'REJECTED', 'APPROVED_WITH_COMMENTS']);

/** Có được ghi review cho bản sửa hiện tại không. */
export const REVIEWABLE_FROM = new Set(['SUBMITTED', 'REVIEWING']);

/**
 * P0-4 ball-in-court: suy ra (holder, hạn) cho một "stint" (khoảng một người/
 * một hàng chờ giữ hồ sơ) từ trạng thái + instance duyệt đang mở. Thuần —
 * route gọi trong transaction và ghi thẳng các cột này.
 * SUBMITTED/REVIEWING: hàng chờ theo role của cấp hiện tại (snapshot
 * `levels[current_level-1].role`, có thể null khi không cấu hình chain),
 * hạn = now + reviewDays (mặc định 3, cùng mốc TVGS).
 * Trạng thái kết thúc: không ai giữ, không hạn.
 * Còn lại (DRAFT/INTERNAL_REVIEW/REJECTED): người tạo giữ, chưa chạy đồng hồ.
 */
export function holderStint({ status, instance = null, createdBy = null, now = new Date(), reviewDays = 3 } = {}) {
  const since = (now instanceof Date ? now : new Date(now)).toISOString();
  if (status === 'SUBMITTED' || status === 'REVIEWING') {
    const lvl = Array.isArray(instance?.levels) ? instance.levels[(Number(instance.current_level) || 1) - 1] : null;
    const due = new Date(new Date(since).getTime() + Number(reviewDays || 3) * 86400000).toISOString();
    return { current_holder_id: null, current_holder_role: lvl?.role ?? null, holder_since: since, due_at: due, escalated_at: null };
  }
  if (['APPROVED', 'APPROVED_WITH_COMMENTS', 'IFC', 'AS_BUILT', 'VOID'].includes(status)) {
    return { current_holder_id: null, current_holder_role: null, holder_since: null, due_at: null, escalated_at: null };
  }
  return { current_holder_id: createdBy, current_holder_role: null, holder_since: since, due_at: null, escalated_at: null };
}
