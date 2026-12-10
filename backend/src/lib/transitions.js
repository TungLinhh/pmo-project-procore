// Single source of truth for status transitions (P3-5a).
// Every route that changes a status must go through checkTransition().
// Illegal jump → { ok:false, error } and the route answers 422.
// (Replaces the inline map in shop.js and the stale maps that lived in
// validation.js — those allowed states the workflow_status enum never had.)
export const TRANSITIONS = {
  shop_drawing: {
    DRAFT: ['SUBMITTED', 'REJECTED'],
    SUBMITTED: ['APPROVED', 'REJECTED'],
    REJECTED: ['SUBMITTED', 'DRAFT'],
    APPROVED: [],
  },
  payment_request: {
    DRAFT: ['PENDING', 'SUBMITTED'],
    PENDING: ['APPROVED', 'REJECTED'],
    SUBMITTED: ['APPROVED', 'REJECTED'],
    APPROVED: ['PAID'],
    REJECTED: ['DRAFT', 'PENDING'],
    PAID: [],
  },
  material_submittal: {
    DRAFT: ['SUBMITTED'],
    SUBMITTED: ['APPROVED', 'REJECTED'],
    REJECTED: ['DRAFT'],
    APPROVED: [],
  },
  // Submittal: quyết định duyệt (APPROVED/APPROVED_WITH_COMMENTS/REJECTED)
  // KHÔNG đi qua transition — phải qua engine bốn mắt `POST /:id/reviews`.
  // Trình lại sau từ chối cũng không đi qua đây: tạo bản sửa mới
  // (`POST /:id/revisions`) để vòng duyệt mới có revision mới.
  submittal: {
    DRAFT: ['INTERNAL_REVIEW', 'SUBMITTED', 'VOID'],
    INTERNAL_REVIEW: ['DRAFT', 'SUBMITTED', 'VOID'],
    SUBMITTED: ['REVIEWING', 'VOID'],
    REVIEWING: ['VOID'],
    REJECTED: ['VOID'],
    APPROVED: ['IFC', 'AS_BUILT', 'VOID'],
    APPROVED_WITH_COMMENTS: ['IFC', 'AS_BUILT', 'VOID'],
    IFC: ['AS_BUILT', 'VOID'],
    AS_BUILT: ['VOID'],
    VOID: [],
  },
  // Báo cáo ngày hiện trường. DRAFT → SUBMITTED → APPROVED/REJECTED; huỷ bằng
  // CLOSED (kèm `void_reason`) vì `workflow_status` không có VOIDED. Khi duyệt,
  // các dòng khối lượng liên kết chuyển VERIFIED; khi huỷ, chúng chuyển VOIDED.
  daily_report: {
    DRAFT: ['SUBMITTED', 'CLOSED'],
    PENDING: ['SUBMITTED', 'APPROVED', 'REJECTED', 'CLOSED'],
    SUBMITTED: ['APPROVED', 'REJECTED', 'CLOSED'],
    REVIEW: ['APPROVED', 'REJECTED', 'CLOSED'],
    REJECTED: ['SUBMITTED', 'CLOSED'],
    APPROVED: ['CLOSED'],
    CLOSED: [],
  },
  // Khối lượng thi công: DRAFT → SUBMITTED → VERIFIED/REJECTED. VERIFIED chỉ
  // được VOID (không sửa), để bảng tiến độ là append-only. Bản ghi bị từ chối
  // được nộp lại sau khi sửa số liệu.
  progress_entry: {
    DRAFT: ['SUBMITTED', 'VOIDED'],
    SUBMITTED: ['VERIFIED', 'REJECTED', 'VOIDED'],
    REJECTED: ['SUBMITTED', 'VOIDED'],
    VERIFIED: ['VOIDED'],
    VOIDED: [],
  },
  // Mua hàng: yêu cầu vật tư → đơn đặt hàng → biên nhận. Huỷ chỉ từ trạng thái
  // chưa phát sinh giao dịch kho; GRN đã POSTED chỉ được VOID (sinh bút toán đảo).
  material_request: {
    DRAFT: ['SUBMITTED', 'CANCELLED'],
    SUBMITTED: ['APPROVED', 'REJECTED', 'CANCELLED'],
    APPROVED: ['ORDERED', 'CLOSED', 'CANCELLED'],
    REJECTED: ['DRAFT', 'SUBMITTED', 'CANCELLED'],
    ORDERED: ['CLOSED'],
    CLOSED: [],
    CANCELLED: [],
  },
  purchase_order: {
    DRAFT: ['ISSUED', 'CANCELLED'],
    ISSUED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'],
    PARTIALLY_RECEIVED: ['RECEIVED', 'CLOSED'],
    RECEIVED: ['CLOSED'],
    CLOSED: [],
    CANCELLED: [],
  },
  goods_receipt: {
    DRAFT: ['POSTED', 'VOIDED'],
    POSTED: ['VOIDED'],
    VOIDED: [],
  },
  // QA/QC: phiếu không phù hợp. Không nhảy thẳng OPEN → CLOSED: phải có hành
  // động khắc phục (ACTION) rồi mới kiểm tra lại (VERIFY). Kiểm tra lại hỏng
  // thì quay về ACTION, không mở phiếu mới.
  ncr: {
    OPEN: ['ACTION', 'VOID'],
    ACTION: ['VERIFY', 'VOID'],
    VERIFY: ['CLOSED', 'ACTION', 'VOID'],
    CLOSED: [],
    VOID: [],
  },
  // AT/VS: sự cố. Đóng chỉ từ ACTION sau khi có nguyên nhân gốc + hành động xong.
  hse_incident: {
    REPORTED: ['INVESTIGATING', 'VOID'],
    INVESTIGATING: ['ACTION', 'VOID'],
    ACTION: ['CLOSED', 'INVESTIGATING', 'VOID'],
    CLOSED: [],
    VOID: [],
  },
  // RFI (P0-3): hỏi → trả lời → đóng; mở lại khi không chấp nhận câu trả lời.
  // Trả lời bắt buộc kèm nội dung (route kiểm), không nằm trong map này.
  rfi: {
    DRAFT: ['OPEN', 'VOID'],
    OPEN: ['ANSWERED', 'VOID'],
    ANSWERED: ['CLOSED', 'OPEN', 'VOID'],
    CLOSED: [],
    VOID: [],
  },
  // Revision bản vẽ: DRAFT → ISSUED (bản cũ tự SUPERSEDED trong cùng tx ở
  // route); ISSUED chỉ xuống SUPERSEDED/VOID, không quay lại DRAFT.
  drawing_revision: {
    DRAFT: ['ISSUED', 'VOID'],
    ISSUED: ['SUPERSEDED', 'VOID'],
    SUPERSEDED: [],
    VOID: [],
  },
  // Sổ văn bản (P0-6): DRAFT -> SENT -> DELIVERED -> ACKNOWLEDGED/REPLIED;
  // REPLIED do route đặt khi có thư trả lời con. VOID từ mọi trạng thái sống.
  correspondence: {
    DRAFT: ['SENT', 'VOID'],
    SENT: ['DELIVERED', 'ACKNOWLEDGED', 'REPLIED', 'VOID'],
    DELIVERED: ['ACKNOWLEDGED', 'REPLIED', 'VOID'],
    ACKNOWLEDGED: ['REPLIED', 'VOID'],
    REPLIED: ['VOID'],
    VOID: [],
  },
  project: {
    ACTIVE: ['CLOSED'],
    CLOSED: ['ACTIVE'],
  },
  sync_item: {
    PENDING: ['RESOLVED'],
    RESOLVED: [],
  },
};

export function checkTransition(resource, from, to) {
  const allowed = TRANSITIONS[resource]?.[from] || [];
  if (!allowed.includes(to)) {
    return { ok: false, error: `Invalid transition: ${from} → ${to} (${resource}). Allowed: ${allowed.join(', ') || 'none'}` };
  }
  return { ok: true };
}

// Tail workflows run after the core approval/payment state and therefore have
// their own fields instead of overloading workflow_status.
export const LIFECYCLE_TRANSITIONS = {
  shop_as_built: { PENDING: ['RECORDED'], RECORDED: [] },
  retention: { PENDING: ['PENDING', 'RELEASED'], RELEASED: [] },
  physical_sample: {
    PENDING: ['ACCEPTED', 'REJECTED'],
    ACCEPTED: ['PENDING', 'REJECTED'],
    REJECTED: ['PENDING', 'ACCEPTED'],
  },
};

export function checkLifecycle(resource, from, to) {
  const allowed = LIFECYCLE_TRANSITIONS[resource]?.[from] || [];
  if (!allowed.includes(to)) return { ok: false, error: `Invalid lifecycle transition: ${from} → ${to} (${resource})` };
  return { ok: true };
}
