// Project report workbook (SRS FR-1.9, Excel — GĐ1 "Nên có").
// Một workbook / 1 dự án, 6 sheets từ rows thật (không bịa số):
//   Tong_quan (meta + health + gates), Shopdrawing, Vat_tu, Trinh_duyet_MSB,
//   Thi_cong, Thanh_toan (tái dùng buildApLedger).
// Giới hạn 5000 dòng/sheet để chặn bộ nhớ. Tên sheet ASCII an toàn Excel.
import { needSync } from './optional-dep.js';
const XLSX = needSync('xlsx');
import { getDb } from '../db/index.js';
import { businessToday } from './dates.js';
import { getProjectHealth } from './health.js';
import { getPillarGates } from './pillar-gates.js';
import { collectV2Metrics } from './control-v2.js';
import { normalizeProgress } from './progress-presentation.js';
import {
  readMaterialSubmittals, readProcurementLines, readProgressActivities, readShopSubmittals,
} from './source-of-truth.js';
// buildApLedger import động trong hàm (tránh vòng tĩnh với routes/export.js).

const MAX_ROWS = 5000;
// `Date` từ DB là instant (hoặc DATE ở nửa đêm địa phương): xuất ngày lịch ở
// MÚI GIỜ NGHIỆP VỤ, không phải ngày UTC của tiến trình. `toISOString()` ở
// +07 biến 01/03 thành 28/02 trong workbook (BUG_REPORT_ROUND3 7.7).
const norm = (v) => {
  if (v == null || v === '') return '';
  return v instanceof Date ? (businessToday(v) || '') : String(v);
};
// progress_pct thô có hai thang (0..1 legacy, 0..100 v2); chuẩn hoá tại biên
// nguồn rồi in một thang % duy nhất.
const pct = (v) => {
  const p = normalizeProgress(v);
  return p == null ? '' : Math.round(p * 1000) / 10;
};

function sheet(rows, headerVI, headerEN = null) {
  // SRS Ngon ngu: kien truc du lieu ho tro song ngu — dong 1 tieu de VI,
  // dong 2 tieu de EN (doi tac/nha dau tu nuoc ngoai). Ledger Thanh_toan giu
  // nguyen (cot snake_case EN on dinh byte cho ERP doi chieu).
  const data = rows.slice(0, MAX_ROWS).map((r) => headerVI.map((h) => r[h] ?? ''));
  const aoa = headerEN ? [headerVI, headerEN, ...data] : [headerVI, ...data];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = headerVI.map((h) => ({ wch: Math.min(42, Math.max(String(h).length + 2, 14)) }));
  return ws;
}

const EN = {
  overview: ['Item', 'Value'],
  shop: ['Drawing code', 'Name', 'Zone', 'Status', 'Planned submit', 'Actual submit', 'Approved date'],
  mats: ['Material code', 'Name', 'Zone', 'Progress %', 'Delivery date (lot 1)'],
  msb: ['MSB code', 'Status', 'SLA', 'TVGS deadline', 'Submitted date', 'Approved date'],
  sched: ['Item', 'Zone', 'Progress %', 'Status', 'Planned start', 'Planned finish', 'Actual finish'],
};

export async function buildProjectReport(projectId, { includePayments = true } = {}) {
  const db = getDb();
  // Cùng quy tắc chọn nguồn với health/gate: dự án có dòng v2 thì sheet chi
  // tiết đọc v2, chưa có mới đọc bảng legacy. Không cộng gộp hai nguồn.
  const v2 = await collectV2Metrics(projectId);
  const resolved = v2.sources.resolved;
  const [proj, shopRaw, matsRaw, msbRaw, schedRaw] = await Promise.all([
    db.prepare('SELECT code, name_vi, name_en, package, status, tenant_id FROM projects WHERE id = ?').getAsync(projectId),
    readShopSubmittals(projectId, db, resolved),
    readProcurementLines(projectId, db, resolved),
    readMaterialSubmittals(projectId, db, resolved),
    readProgressActivities(projectId, db, resolved),
  ]);
  // Chuẩn hoá adapter về đúng shape các sheet đang đọc (hợp đồng cột giữ nguyên).
  const shop = shopRaw.map((r) => ({
    drawing_code: r.code, name_vi: r.title, status: r.status, zone: r.zone,
    planned_submit_date: r.planned_date, actual_submit_date: r.submitted_at, approval_date: r.approved_at,
  }));
  const mats = matsRaw.map((r) => ({
    material_code: r.code, name_vi: r.name, zone: r.zone,
    progress_pct: r.progress_pct, delivery_date_1: r.actual_date,
  }));
  const msb = msbRaw.map((r) => ({
    submittal_code: r.code, status: r.status,
    sla_deadline: r.sla_deadline ?? r.due_date ?? null, supervisor_deadline: r.supervisor_deadline ?? null,
    submitted_date: r.submitted_at, approved_date: r.approved_at,
  }));
  const sched = schedRaw.map((r) => ({
    name_vi: r.name, zone: r.zone, progress_pct: r.progress_pct, status: r.status,
    plan_start_date: r.planned_start, plan_end_date: r.planned_end, actual_end_date: r.actual_date,
  }));
  if (!proj) return null;
  const tenantId = proj.tenant_id ?? null;
  const [gatesReal, healthReal, exp] = await Promise.all([
    tenantId != null ? getPillarGates(tenantId, projectId) : null,
    tenantId != null ? getProjectHealth(tenantId, projectId, v2) : null,
    import('../routes/export.js'),
  ]);

  const wb = XLSX.utils.book_new();
  const overview = [
    { 'Hạng mục': 'Mã dự án', 'Giá trị': proj.code },
    { 'Hạng mục': 'Tên dự án', 'Giá trị': proj.name_vi || '' },
    { 'Hạng mục': 'Tên EN', 'Giá trị': proj.name_en || '' },
    { 'Hạng mục': 'Gói thầu', 'Giá trị': proj.package || '' },
    { 'Hạng mục': 'Trạng thái', 'Giá trị': proj.status || '' },
    { 'Hạng mục': 'Xuất lúc', 'Giá trị': new Date().toISOString() },
    { 'Hạng mục': 'Sức khỏe tổng thể', 'Giá trị': healthReal?.overall || '' },
    { 'Hạng mục': 'Nguồn shop', 'Giá trị': v2.sources.shop },
    { 'Hạng mục': 'Nguồn vật tư', 'Giá trị': v2.sources.material },
    { 'Hạng mục': 'Nguồn tiến độ', 'Giá trị': v2.sources.progress },
  ];
  for (const [pillar, s] of Object.entries(healthReal?.signals || {})) {
    overview.push({ 'Hạng mục': `Đèn ${pillar}`, 'Giá trị': `${s.level} (${s.value ?? 'chưa có dữ liệu'}, ngưỡng V ${s.yellow_at} / Đ ${s.red_at})` });
  }
  for (const g of gatesReal?.gates || []) {
    overview.push({ 'Hạng mục': `Gate ${g.id} ${g.from}→${g.to}`, 'Giá trị': `${g.state} (${g.metric_value}% / ngưỡng ${g.threshold_pct}%)` });
  }
  XLSX.utils.book_append_sheet(wb, sheet(overview, ['Hạng mục', 'Giá trị'], EN.overview), 'Tong_quan');
  XLSX.utils.book_append_sheet(wb, sheet(shop.map((r) => ({
    'Mã BV': r.drawing_code, 'Tên': r.name_vi, 'Zone': r.zone, 'Trạng thái': r.status,
    'KH trình': norm(r.planned_submit_date), 'TT trình': norm(r.actual_submit_date), 'Ngày duyệt': norm(r.approval_date),
  })), ['Mã BV', 'Tên', 'Zone', 'Trạng thái', 'KH trình', 'TT trình', 'Ngày duyệt'], EN.shop), 'Shopdrawing');
  XLSX.utils.book_append_sheet(wb, sheet(mats.map((r) => ({
    'Mã VT': r.material_code, 'Tên': r.name_vi, 'Zone': r.zone,
    'Tiến độ %': pct(r.progress_pct), 'Ngày về (đợt 1)': norm(r.delivery_date_1),
  })), ['Mã VT', 'Tên', 'Zone', 'Tiến độ %', 'Ngày về (đợt 1)'], EN.mats), 'Vat_tu');
  XLSX.utils.book_append_sheet(wb, sheet(msb.map((r) => ({
    'Mã MSB': r.submittal_code, 'Trạng thái': r.status, 'SLA': norm(r.sla_deadline),
    'Hạn TVGS': norm(r.supervisor_deadline), 'Ngày trình': norm(r.submitted_date), 'Ngày duyệt': norm(r.approved_date),
  })), ['Mã MSB', 'Trạng thái', 'SLA', 'Hạn TVGS', 'Ngày trình', 'Ngày duyệt'], EN.msb), 'Trinh_duyet_MSB');
  XLSX.utils.book_append_sheet(wb, sheet(sched.map((r) => ({
    'Hạng mục': r.name_vi, 'Zone': r.zone, 'Tiến độ %': pct(r.progress_pct), 'Trạng thái': r.status,
    'KH bắt đầu': norm(r.plan_start_date), 'KH xong': norm(r.plan_end_date), 'TT xong': norm(r.actual_end_date),
  })), ['Hạng mục', 'Zone', 'Tiến độ %', 'Trạng thái', 'KH bắt đầu', 'KH xong', 'TT xong'], EN.sched), 'Thi_cong');
  // Auth M1: sheet Thanh_toan chỉ khi người xuất đọc được payment (route
  // gate schedule.read) — không có quyền thì sheet rỗng thay vì sổ AP.
  const ledger = includePayments && exp ? await exp.buildApLedger(projectId) : [];
  const AP_LEDGER_COLS = exp?.AP_LEDGER_COLS?.length ? exp.AP_LEDGER_COLS : Object.keys(ledger[0] || {});
  XLSX.utils.book_append_sheet(wb, sheet(ledger, AP_LEDGER_COLS), 'Thanh_toan');
  return { wb, code: proj.code };
}
