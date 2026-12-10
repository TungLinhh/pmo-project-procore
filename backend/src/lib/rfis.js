// RFI + sổ bản vẽ (P0-3) — thuần: hằng số trạng thái và mã số tuần tự.
// Số RFI cấp trong transaction có advisory lock ở route (routes/rfis.js);
// hàm này chỉ định dạng để test thuần gọi trực tiếp được.

export const RFI_STATUSES = ['DRAFT', 'OPEN', 'ANSWERED', 'CLOSED', 'VOID'];

export const DRAWING_REVISION_STATUSES = ['DRAFT', 'ISSUED', 'SUPERSEDED', 'VOID'];

export function rfiCode(seq) {
  return `RFI-${String(Number(seq)).padStart(4, '0')}`;
}
