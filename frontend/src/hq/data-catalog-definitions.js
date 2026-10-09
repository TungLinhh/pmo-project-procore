export const DATASETS = [
  { id: 'projects', title: 'data.projects', description: 'data.projects_desc', icon: 'projects', action: '/hq', statusFilter: true, columns: [
    ['code', 'data.code', 'code'], ['name_vi', 'data.project_name', 'name'], ['status', 'data.status', 'status'], ['start_date', 'data.start_date', 'start', 'date'], ['end_date', 'data.end_date', 'end', 'date'], ['package', 'data.package'],
  ] },
  { id: 'schedule', title: 'data.schedule', description: 'data.schedule_desc', icon: 'calendar', action: '/hq/progress', statusFilter: true, columns: [
    ['code', 'data.code', 'code'], ['name_vi', 'data.activity', 'name'], ['zone_code', 'data.zone', 'zone'], ['status', 'data.status', 'status'], ['progress_pct', 'data.progress', 'progress'], ['plan_start_date', 'data.plan_start', 'start', 'date'], ['plan_end_date', 'data.plan_end', 'end', 'date'], ['plan_duration_days', 'data.duration', null, 'days'],
  ] },
  { id: 'work-items', title: 'data.work_items', description: 'data.work_items_desc', icon: 'progress', action: '/hq/progress', columns: [
    ['code', 'data.code', 'code'], ['name_vi', 'data.activity', 'name'], ['item_type', 'data.item_type'], ['unit', 'data.unit'], ['planned_qty', 'data.planned_qty', null, 'number'], ['actual_qty', 'data.actual_qty', null, 'number'], ['progress_pct', 'data.progress', 'progress'],
  ] },
  { id: 'shop-drawings', title: 'data.shop', description: 'data.shop_desc', icon: 'shop', action: '/hq/shop', statusFilter: true, columns: [
    ['code', 'data.code', 'code'], ['name_vi', 'data.drawing_name', 'name'], ['status', 'data.status', 'status'], ['zone_code', 'data.zone', 'zone'], ['planned_submit_date', 'data.planned_submit', 'planned', 'date'], ['actual_submit_date', 'data.actual_submit', 'submitted', 'date'],
  ] },
  { id: 'materials', title: 'data.materials', description: 'data.materials_desc', icon: 'materials', action: '/hq/materials', columns: [
    ['code', 'data.code', 'code'], ['name_vi', 'data.material_name', 'name'], ['zone_code', 'data.zone', 'zone'], ['progress_pct', 'data.progress', 'progress'], ['delivery_date_4', 'data.delivery_date', 'delivery', 'date'],
  ] },
  { id: 'payments', title: 'data.payments', description: 'data.payments_desc', icon: 'payment', action: '/hq/payment', export: 'payments', statusFilter: true, columns: [
    ['code', 'data.request_code', 'code'], ['invoice_no', 'data.invoice', null], ['contract_no', 'data.contract', null], ['status', 'data.status', 'status'], ['amount', 'data.amount', 'amount', 'currency'], ['due_date', 'data.due_date', 'due', 'date'],
  ] },
  { id: 'manpower', title: 'data.manpower', description: 'data.manpower_desc', icon: 'manpower', action: '/hq/manpower', statusFilter: true, columns: [
    ['report_date', 'data.report_date', 'date', 'date'], ['role_name_vi', 'data.role', 'role'], ['headcount', 'data.headcount', 'headcount', 'number'], ['report_status', 'data.status', 'status'], ['notes', 'data.notes'],
  ] },
  { id: 'daily-reports', title: 'data.daily_reports', description: 'data.daily_reports_desc', icon: 'audit', action: '/field/daily-report', statusFilter: true, columns: [
    ['report_date', 'data.report_date', 'date', 'date'], ['source_sheet_name', 'data.source', null], ['status', 'data.status', 'status'], ['prepared_by', 'data.prepared_by'], ['work_items_count', 'data.work_items', null, 'number'], ['manpower_count', 'data.manpower', null, 'number'], ['materials_count', 'data.materials_count', null, 'number'], ['acceptance_count', 'data.acceptances', null, 'number'],
  ] },
  { id: 'departments', title: 'data.departments', description: 'data.departments_desc', icon: 'building', action: '/hq/settings/catalogs', columns: [
    ['code', 'data.code', 'code'], ['name_vi', 'data.department_name', 'name'], ['parent_name', 'data.parent_department', 'parent'], ['created_at', 'data.created', 'created', 'date'],
  ] },
  { id: 'department-mappings', title: 'data.department_mappings', description: 'data.department_mappings_desc', icon: 'bp', action: '/hq/data-readiness', columns: [
    ['activity_code', 'data.activity_code', 'code'], ['name_vi', 'data.activity', 'name'], ['department_code', 'data.department', 'department'], ['quantity', 'data.quantity', null, 'number'], ['unit', 'data.unit'], ['weight', 'data.weight', null, 'number'], ['trade', 'data.trade'],
  ] },
  { id: 'data-quality', title: 'data.quality', description: 'data.quality_desc', icon: 'check', action: '/hq/data-readiness', export: 'quality', columns: [
    ['record_type', 'data.record_type', null, 'recordType'], ['record_id', 'data.record_id', 'record_id', 'number'], ['activity_code', 'data.activity_code', 'activity_code'], ['gaps', 'data.missing_fields', null, 'gaps'],
  ] },
  { id: 'uploads', title: 'data.uploads', description: 'data.uploads_desc', icon: 'upload', action: '/hq/uploads', statusFilter: true, columns: [
    ['original_filename', 'data.file', 'name'], ['expected_doc_type', 'data.document_type', 'type'], ['status', 'data.status', 'status'], ['total_rows', 'data.rows', null, 'number'], ['ok_rows', 'data.rows_ready', null, 'number'], ['error_rows', 'data.rows_error', null, 'number'], ['created_at', 'data.created', 'created', 'date'],
  ] },
  { id: 'bim-models', title: 'data.bim', description: 'data.bim_desc', icon: 'folder', action: '/hq/bim', statusFilter: true, columns: [
    ['original_filename', 'data.file', 'name'], ['zone_code', 'data.zone', 'zone'], ['status', 'data.status', 'status'], ['file_size', 'data.file_size', null, 'bytes'], ['created_at', 'data.created', 'created', 'date'],
  ] },
];

export const DATASET_BY_ID = Object.fromEntries(DATASETS.map((dataset) => [dataset.id, dataset]));

export function dataTableForPath(pathname) {
  const match = pathname.match(/^\/hq\/data\/tables\/([^/]+)\/?$/);
  return match ? DATASET_BY_ID[decodeURIComponent(match[1])] || null : null;
}

export function dataPageLabelForPath(pathname) {
  const table = dataTableForPath(pathname);
  if (table) return table.title;
  const routes = [
    ['/hq/uploads', 'nav.uploads'], ['/hq/data-readiness', 'readiness.title'],
    // T36: /hq/otd là Hiệu suất đúng hạn thuộc Tiến độ — nhãn data-quality cũ sai.
    // i18n ngoài phạm vi nên dùng nav.progress có sẵn (trang có breadcrumb riêng).
    ['/hq/bim', 'nav.bim'], ['/hq/otd', 'nav.progress'], ['/hq/projects/', 'data.projects'],
  ];
  return routes.find(([prefix]) => pathname === prefix || pathname.startsWith(prefix))?.[1] || null;
}
