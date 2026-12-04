// Submittal v2 — pure helpers.
//
// Trạng thái sau mỗi lần review do engine dùng chung quyết định
// (`lib/approvals.js:submittalStatusFor`, Pha 8); file này giữ danh mục hợp lệ
// và cửa sổ trạng thái cho phép sửa/tạo bản sửa.

export const SUBMITTAL_STATUSES = [
  'DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING',
  'APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED', 'IFC', 'AS_BUILT', 'VOID',
];

export const SUBMITTAL_TYPES = [
  'SHOP_DRAWING', 'MATERIAL', 'METHOD_STATEMENT', 'RFI', 'SAMPLE', 'MOCKUP', 'AS_BUILT',
];

export const REVIEW_RESULTS = ['APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED'];

/** Bản sửa được phép tạo khi submittal đang ở các trạng thái này. */
export const REVISABLE_FROM = new Set(['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING', 'REJECTED', 'APPROVED_WITH_COMMENTS']);

/** Có được ghi review cho bản sửa hiện tại không. */
export const REVIEWABLE_FROM = new Set(['SUBMITTED', 'REVIEWING']);
