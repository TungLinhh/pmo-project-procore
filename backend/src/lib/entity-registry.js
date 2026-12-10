// Entity registry cho Object Explorer (`/api/entities`).
//
// Đây là nơi DUY NHẤT được gọi tên bảng/cột của các entity mà explorer đọc.
// Route chỉ dùng identifier lấy từ đây — không bao giờ từ query param — nên
// registry này là ranh giới an toàn của tầng SQL.
//
// Tenant scope (đã kiểm chứng với drizzle, KHÔNG phải mọi bảng đều có
// `tenant_id`):
//   · 'direct'  — bảng có cột `tenant_id` riêng (projects, boq_items,
//     activities, submittals, purchase_orders, ncrs, issues).
//   · 'project' — bảng chỉ có `project_id` (zones, daily_reports, contracts):
//     tenant suy qua `projects` (đúng mẫu RLS trong 9999b/9999c).
//   · 'payment' — payment_requests không có cả tenant_id lẫn project_id:
//     tenant suy qua invoices → contracts → projects (đúng chuỗi RLS của nó).
//
// `auditResourceTypes`: writer thật trong routes ghi cả dạng số ít lẫn tên
// bảng (xem chú thích ở db/init.js về resource_type), nên registry liệt kê
// cả hai + giữ các type đo được từ code. Zone không có writer audit nào
// ghi resourceType 'zone'/'zones' (đã grep routes) nên để rỗng — endpoint
// history trả [] thay vì bịa mapping.
//   · payment_request: KHÔNG đưa 'payment' — resourceType đó trỏ tới dòng
//     `payments.id`, không phải payment_requests.id; đưa vào sẽ lẫn id.
//   · submittal: KHÔNG đưa 'submittal_review'/'submittal_revision' — các
//     type đó trỏ tới id của bảng review/revision, không phải submittals.id.

const projectLink = {
  fk: 'project_id',
  toEntity: 'project',
  labelKey: 'g.project',
  labelEn: 'Project',
  labelVi: 'Dự án',
};
const zoneLink = {
  fk: 'zone_id',
  toEntity: 'zone',
  labelKey: 'data.zone',
  labelEn: 'Zone',
  labelVi: 'Khu vực',
};

export const ENTITIES = Object.freeze([
  Object.freeze({
    code: 'project',
    table: 'projects',
    titleColumn: 'name_vi',
    subtitleColumn: 'code',
    group: 'Core',
    groupVi: 'Nền tảng',
    labelEn: 'Projects',
    labelVi: 'Dự án',
    facets: Object.freeze(['status']),
    searchable: Object.freeze(['code', 'name_vi', 'name_en']),
    links: Object.freeze([]),
    auditResourceTypes: Object.freeze(['project', 'projects']),
    tenantScope: 'direct',
    projectFilter: 'self',
  }),
  Object.freeze({
    code: 'zone',
    table: 'zones',
    titleColumn: 'name_vi',
    subtitleColumn: 'code',
    group: 'Core',
    groupVi: 'Nền tảng',
    labelEn: 'Zones',
    labelVi: 'Khu vực',
    facets: Object.freeze([]),
    searchable: Object.freeze(['code', 'name_vi', 'name_en']),
    links: Object.freeze([projectLink]),
    auditResourceTypes: Object.freeze([]),
    tenantScope: 'project',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'boq_item',
    table: 'boq_items',
    titleColumn: 'description_vi',
    subtitleColumn: 'code',
    group: 'Construction',
    groupVi: 'Thi công',
    labelEn: 'BOQ items',
    labelVi: 'Hạng mục BOQ',
    facets: Object.freeze([]),
    searchable: Object.freeze(['code', 'description_vi']),
    links: Object.freeze([projectLink]),
    auditResourceTypes: Object.freeze(['boq_item', 'boq_items']),
    tenantScope: 'direct',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'activity',
    table: 'activities',
    titleColumn: 'name_vi',
    subtitleColumn: 'code',
    group: 'Construction',
    groupVi: 'Thi công',
    labelEn: 'Activities',
    labelVi: 'Hạng mục thi công',
    facets: Object.freeze(['status', 'zone_id']),
    searchable: Object.freeze(['code', 'name_vi']),
    links: Object.freeze([
      projectLink,
      zoneLink,
      {
        fk: 'boq_item_id',
        toEntity: 'boq_item',
        labelEn: 'BOQ item',
        labelVi: 'Mục BOQ',
      },
    ]),
    auditResourceTypes: Object.freeze(['activity', 'activities']),
    tenantScope: 'direct',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'submittal',
    table: 'submittals',
    titleColumn: 'title_vi',
    subtitleColumn: 'code',
    group: 'Submittals',
    groupVi: 'Hồ sơ trình duyệt',
    labelEn: 'Submittals',
    labelVi: 'Hồ sơ trình duyệt',
    facets: Object.freeze(['type', 'status', 'zone_id']),
    searchable: Object.freeze(['code', 'title_vi', 'title_en']),
    links: Object.freeze([projectLink, zoneLink]),
    auditResourceTypes: Object.freeze(['submittal', 'submittals']),
    tenantScope: 'direct',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'purchase_order',
    table: 'purchase_orders',
    titleColumn: 'code',
    group: 'Procurement',
    groupVi: 'Mua hàng',
    labelEn: 'Purchase orders',
    labelVi: 'Đơn đặt hàng',
    facets: Object.freeze(['status', 'vendor_id']),
    searchable: Object.freeze(['code', 'note']),
    // vendor_id/material_request_id trỏ tới bảng không thuộc registry này.
    links: Object.freeze([projectLink]),
    auditResourceTypes: Object.freeze(['purchase_order', 'purchase_orders']),
    tenantScope: 'direct',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'payment_request',
    table: 'payment_requests',
    titleColumn: 'request_no',
    group: 'Payment',
    groupVi: 'Thanh toán',
    labelEn: 'Payment requests',
    labelVi: 'Yêu cầu thanh toán',
    // `kind` có thật: 9999cl_advance_cap.sql thêm text NOT NULL DEFAULT 'PROGRESS'.
    facets: Object.freeze(['status', 'kind']),
    searchable: Object.freeze(['request_no', 'notes']),
    // Không có link trong registry: `invoice_id` trỏ tới invoices (ngoài
    // registry), còn contracts nằm sau invoices — dựng link thẳng
    // invoice_id → contract sẽ sai id. Để [] là trung thực.
    links: Object.freeze([]),
    auditResourceTypes: Object.freeze(['payment_request', 'payment_requests']),
    tenantScope: 'payment',
    projectFilter: 'viaInvoice',
  }),
  Object.freeze({
    code: 'ncr',
    table: 'ncrs',
    titleColumn: 'title_vi',
    subtitleColumn: 'code',
    group: 'Quality',
    groupVi: 'Chất lượng',
    labelEn: 'NCRs',
    labelVi: 'Phiếu không phù hợp',
    facets: Object.freeze(['status', 'severity']),
    searchable: Object.freeze(['code', 'title_vi', 'description']),
    links: Object.freeze([projectLink, zoneLink]),
    auditResourceTypes: Object.freeze(['ncr', 'ncrs']),
    tenantScope: 'direct',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'issue',
    table: 'issues',
    titleColumn: 'title',
    subtitleColumn: 'category',
    group: 'Quality',
    groupVi: 'Chất lượng',
    labelEn: 'Issues',
    labelVi: 'Vấn đề',
    facets: Object.freeze(['status', 'severity', 'category']),
    searchable: Object.freeze(['title', 'body']),
    // source_resource/source_id là polymorphic (không phải FK cứng tới một
    // entity trong registry) nên không dựng link từ đó.
    links: Object.freeze([projectLink, zoneLink]),
    auditResourceTypes: Object.freeze(['issue', 'issues']),
    tenantScope: 'direct',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'daily_report',
    table: 'daily_reports',
    // Không có cột tên: report_date là định danh người dùng nhận ra,
    // source_sheet_name làm subtitle.
    titleColumn: 'report_date',
    subtitleColumn: 'source_sheet_name',
    group: 'Construction',
    groupVi: 'Thi công',
    labelEn: 'Daily reports',
    labelVi: 'Nhật ký hiện trường',
    facets: Object.freeze(['status']),
    searchable: Object.freeze(['source_sheet_name', 'prepared_by', 'report_date']),
    links: Object.freeze([projectLink]),
    auditResourceTypes: Object.freeze(['daily_report', 'daily_reports']),
    tenantScope: 'project',
    projectFilter: 'column',
  }),
  Object.freeze({
    code: 'contract',
    table: 'contracts',
    titleColumn: 'contract_name',
    subtitleColumn: 'contract_no',
    group: 'Core',
    groupVi: 'Nền tảng',
    labelEn: 'Contracts',
    labelVi: 'Hợp đồng',
    facets: Object.freeze(['status']),
    searchable: Object.freeze(['contract_no', 'contract_name']),
    links: Object.freeze([projectLink]),
    auditResourceTypes: Object.freeze(['contract', 'contracts']),
    tenantScope: 'project',
    projectFilter: 'column',
  }),
]);

export const ENTITY_BY_CODE = Object.freeze(
  Object.fromEntries(ENTITIES.map((entity) => [entity.code, entity])),
);

export function entityByCode(code) {
  return ENTITY_BY_CODE[String(code || '')] || null;
}
