// Trạng thái nghiệp vụ → tông màu badge dùng chung.
//
// Nhiều màn tự dựng `badge-${status.toLowerCase()}` nhưng CSS chỉ tô màu cho
// `.workflow-*` (global.css). Kết quả: badge trong suốt, mọi trạng thái trông
// giống nhau và người dùng phải đọc từng chữ. Ở đây chỉ ánh xạ sang các tông
// đã có sẵn token màu, không thêm CSS mới.

const WORKFLOW_TONES = {
  // Trạng thái chung
  DRAFT: 'DRAFT',
  PENDING: 'PENDING',
  SUBMITTED: 'SUBMITTED',
  REVIEW: 'REVIEW',
  REVIEWING: 'REVIEW',
  INTERNAL_REVIEW: 'REVIEW',
  APPROVED: 'APPROVED',
  APPROVED_WITH_COMMENTS: 'APPROVED',
  IFC: 'APPROVED',
  PASSED: 'APPROVED',
  POSTED: 'APPROVED',
  DONE: 'DONE',
  PAID: 'PAID',
  RECEIVED: 'DONE',
  AS_BUILT: 'DONE',
  REJECTED: 'REJECTED',
  FAILED: 'REJECTED',
  OVERDUE: 'OVERDUE',
  CLOSED: 'CLOSED',
  VOID: 'CLOSED',
  VOIDED: 'CLOSED',
  CANCELLED: 'CLOSED',
  // Vòng đời riêng của từng module
  ANSWERED: 'DONE',
  ISSUED: 'APPROVED',
  SUPERSEDED: 'CLOSED',
  SENT: 'SUBMITTED',
  DELIVERED: 'REVIEW',
  ACKNOWLEDGED: 'DONE',
  REPLIED: 'DONE',
  ACTIVE: 'DONE',
  OPEN: 'PENDING',
  ACTION: 'REVIEW',
  VERIFY: 'REVIEW',
  REPORTED: 'PENDING',
  INVESTIGATING: 'REVIEW',
  ORDERED: 'REVIEW',
  PARTIALLY_RECEIVED: 'REVIEW',
};

export function workflowTone(status) {
  return WORKFLOW_TONES[String(status || '').toUpperCase()] || null;
}

export function workflowBadge(status) {
  const tone = workflowTone(status);
  return tone ? `badge workflow-${tone}` : 'badge';
}

const SEVERITY_TONES = {
  LOW: 'LOW', MINOR: 'LOW',
  MEDIUM: 'MED', MAJOR: 'MED',
  HIGH: 'HIGH', CRITICAL: 'HIGH',
};

export function severityBadge(severity) {
  const tone = SEVERITY_TONES[String(severity || '').toUpperCase()];
  return tone ? `badge sev-${tone}` : 'badge';
}
