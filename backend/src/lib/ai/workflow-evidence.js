// Workflow facts are built from the same authorized snapshot as metrics. Text
// describing next steps is application policy, not a model-invented decision.
import { isCompleteProgress } from '../progress-presentation.js';
import { classifySubmittal } from '../source-of-truth.js';
export function workflowIntent(question) {
  const q = String(question).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
  if (/bi gi|can ai.*kiem tra|who.*check|what happened/.test(q)) return 'issue_workflow';
  if (/retention|giu lai|bao hanh|payment request|ke toan/.test(q)) return 'payment_workflow';
  if (/(?:shopdrawing|shop drawing).*(?:bi tra|dang cho|can xu ly)|downstream/.test(q)) return 'shop_workflow';
  if (/\bmsb\b|procurement|dieu kien giao/.test(q)) return 'material_workflow';
  if (/site can|an toan|hom nay.*lam gi/.test(q)) return 'site_workflow';
  if (/gate|can.*xu ly truoc/.test(q)) return 'gate_workflow';
  if (/ban dieu hanh.*quyet dinh|quyet dinh.*dong tien/.test(q)) return 'decision_workflow';
  if (/bao cao.*ban dieu hanh|viec qua han/.test(q)) return 'report_workflow';
  return null;
}
export function workflowEvidence({ projectId, schedule, issues, shops, materials, submittals, requests, asOf }) {
  const record = (type, row, text, activityId = null) => ({ source_id: `${type}:${row.id}`, resource_type: type, resource_id: row.id, project_id: projectId, activity_id: activityId, text });
  // metrics/service.js chọn đúng một nguồn cho mỗi miền và không trộn hai nguồn.
  // Nhánh v2 chiếu cột có tên (không có `project_id`); nhánh legacy trả nguyên
  // dòng `SELECT *`. Citation phải mang resource_type của bảng v2 để revision tra
  // đúng (project-events.sourceTables), không trả revision của dòng legacy trùng id.
  const v2Row = (row) => !Object.hasOwn(row, 'project_id');
  const scheduleType = (row) => v2Row(row) ? 'activity' : 'schedule_item';
  const shopType = (row) => v2Row(row) ? 'submittal' : 'shop_drawing';
  const msbType = (row) => v2Row(row) ? 'material_submittal_v2' : 'material_submittal';
  return [
    ...schedule.filter(r => !isCompleteProgress(r.progress_pct) && r.plan_end_date && String(r.plan_end_date instanceof Date ? [r.plan_end_date.getFullYear(),String(r.plan_end_date.getMonth()+1).padStart(2,'0'),String(r.plan_end_date.getDate()).padStart(2,'0')].join('-') : r.plan_end_date).slice(0,10) < asOf).map(r => record(scheduleType(r), r, `Hạng mục ${r.name_vi || r.id}: quá hạn kế hoạch, chưa hoàn tất. Gate tiến độ cần PM xác minh điều kiện đầu vào và chốt kế hoạch xử lý; đưa vào báo cáo Ban điều hành.`, r.id)),
    ...issues.filter(r => !['CLOSED','RESOLVED'].includes(r.status)).map(r => record('issue', r, `Vấn đề ${r.title}: ${r.body || ''}. Trạng thái ${r.status}; cần người phụ trách xác minh và xử lý trước khi đóng.`, r.source_resource === 'schedule_item' ? Number(r.source_id) : null)),
    ...shops.filter(r => { const c = classifySubmittal(r); return c.isPending || c.phase === 'rejected'; }).map(r => record(shopType(r), r, `Shopdrawing ${r.drawing_code}, ${r.name_vi || ''}: ${r.status}. ${r.status === 'REJECTED' ? `Bị trả: ${r.rejected_reason || 'chưa ghi lý do'}. Kỹ thuật cần sửa và trình duyệt lại.` : 'Đang chờ hoàn tất duyệt; Kỹ thuật cần kiểm tra hồ sơ và người duyệt.'} Chưa được coi là đã mở điều kiện downstream.`)),
    ...submittals.filter(r => { const c = classifySubmittal(r); return c.isPending || c.phase === 'rejected'; }).map(r => record(msbType(r), r, `MSB ${r.submittal_code}: ${r.status}. Vật tư chưa đủ điều kiện giao theo phê duyệt MSB; Procurement cần hoàn tất hồ sơ và chuyển người có thẩm quyền duyệt.`, r.schedule_item_id || null)),
    ...materials.filter(r => !r.delivery_date_1).map(r => record('material', r, `Vật tư ${r.material_code || ''}, ${r.name_vi || ''}: chưa có ngày giao được ghi nhận. Site và Procurement cần xác minh khả năng giao và hạng mục bị ảnh hưởng; không suy ra đã giao từ dữ liệu trống.`)),
    ...requests.filter(r => r.status === 'APPROVED' || !['NOT_APPLICABLE','RELEASED'].includes(r.retention_status)).map(r => record('payment_request', r, `Payment request ${r.request_no}: ${r.status}. ${r.status === 'APPROVED' ? 'Đã duyệt; Kế toán cần đối chiếu bằng chứng chi trước khi xác nhận thanh toán.' : 'Theo dõi theo trạng thái hồ sơ.'} Retention giữ lại: ${r.retention_status || 'chưa ghi trạng thái'}; kiểm tra điều kiện và hạn hoàn trả bảo hành, không tự giải ngân.`)),
  ];
}
const types = {
  issue_workflow: ['issue'], payment_workflow: ['payment_request'],
  shop_workflow: ['shop_drawing','submittal'],
  material_workflow: ['material_submittal','material_submittal_v2','material'],
  site_workflow: ['material','material_submittal','material_submittal_v2','issue','schedule_item','activity'],
  gate_workflow: ['schedule_item','activity','issue','shop_drawing','submittal','material_submittal','material_submittal_v2'],
  decision_workflow: ['schedule_item','activity','issue','payment_request'],
  report_workflow: ['schedule_item','activity','issue','shop_drawing','submittal','material_submittal','material_submittal_v2'],
};
export function recordsForWorkflow(records, intent) {
  return records.filter(r => types[intent]?.includes(r.resource_type));
}
export function workflowSummary(intent, locale, hasRecords) {
  if (!hasRecords) return locale === 'en' ? 'Insufficient recorded workflow evidence for this question.' : 'Không đủ dữ liệu nghiệp vụ đã ghi nhận để trả lời câu hỏi này.';
  const titles = {
    issue_workflow: ['Vấn đề đã ghi nhận và việc cần người phụ trách xác minh.', 'Recorded issues and verification needed from their responsible owners.'],
    payment_workflow: ['Thanh toán và retention cần Kế toán kiểm tra.', 'Payment and retention for Accounting review.'],
    shop_workflow: ['Shopdrawing cần Kỹ thuật xử lý và duyệt.', 'Shop drawings for Technical review and approval.'],
    material_workflow: ['MSB và điều kiện giao vật tư cần Procurement xử lý.', 'MSB and material delivery conditions for Procurement review.'],
    site_workflow: ['Vật tư, hạng mục và rủi ro cần Site xác minh hôm nay.', 'Materials, activities and risks for Site verification today.'],
    gate_workflow: ['Gate và hạng mục cần PM xác minh trước.', 'Gates and activities for PM verification.'],
    decision_workflow: ['Dự án đang chọn: bằng chứng cần Ban điều hành xem xét quyết định. Chưa so sánh với các dự án khác.', 'Selected project: evidence for executive decision review. Other projects have not been compared.'],
    report_workflow: ['Các việc quá hạn và bằng chứng cần đưa vào báo cáo Ban điều hành.', 'Overdue work and evidence for the executive report.'],
  };
  return titles[intent][locale === 'en' ? 1 : 0];
}
