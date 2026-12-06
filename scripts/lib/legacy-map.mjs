// Ánh xạ dữ liệu legacy → mô hình v2 (Pha 9).
//
// Hàm thuần, không chạm DB: script chuyển dữ liệu và bài test dùng chung một
// bảng ánh xạ. Giá trị lạ **không** bị đoán — trả `null` kèm lý do để báo cáo
// đếm được, vì đoán trạng thái là cách tạo ra dữ liệu sai mà không ai thấy.
//
// Nguồn legacy:
//   shop_drawings               → submittals + revision + reviews (+ instance)
//   materials                   → material_requests (+ lines), tuỳ chọn PO
//   construction_schedule_items → activities
//   daily_work_items            → progress_entries (chỉ dòng có khối lượng)
//
// Mỗi mapper trả `{ value, reason }`: `reason` khác null nghĩa là không map được
// và `value` là null.

const miss = (reason) => ({ value: null, reason });
const hit = (value) => ({ value, reason: null });

/** workflow_status legacy → trạng thái submittal v2. */
export function mapShopStatus(status) {
  switch (String(status || '').toUpperCase()) {
    case 'DRAFT': return hit('DRAFT');
    case 'PENDING': return hit('SUBMITTED');
    case 'SUBMITTED': return hit('SUBMITTED');
    case 'REVIEW': return hit('REVIEWING');
    case 'OVERDUE': return hit('SUBMITTED');
    case 'APPROVED': return hit('APPROVED');
    case 'REJECTED': return hit('REJECTED');
    default: return miss(`SHOP_STATUS_${status || 'NULL'}`);
  }
}

/**
 * Kết quả duyệt từng cấp của bảng dẹt `bql_l1..l5` → `submittal_reviews.result`.
 * Legacy dùng cả hai bộ mã qua thời gian: P/F/C (mới) và A/R (dữ liệu nhập tay).
 */
export function mapBqlResponse(response) {
  switch (String(response || '').toUpperCase()) {
    case 'P': case 'A': return hit('APPROVED');
    case 'C': return hit('APPROVED_WITH_COMMENTS');
    case 'F': case 'R': return hit('REJECTED');
    default: return miss(`BQL_RESPONSE_${response || 'NULL'}`);
  }
}

/** Các cấp duyệt đã có trong một dòng shop_drawings. */
export function shopDrawingLevels(row) {
  const levels = [];
  const unmapped = [];
  for (let level = 1; level <= 5; level += 1) {
    const response = row[`bql_l${level}_response`];
    if (response == null || response === '') continue;
    const mapped = mapBqlResponse(response);
    if (!mapped.value) {
      unmapped.push({ level, response: String(response), reason: mapped.reason });
      continue;
    }
    levels.push({
      level,
      result: mapped.value,
      reviewed_at: row[`bql_l${level}_date`] || null,
      comment: row[`bql_l${level}_comment`] || null,
    });
  }
  return { levels, unmapped };
}

/**
 * Trạng thái submittal suy ra từ trạng thái legacy + các cấp đã duyệt.
 * Có cấp REJECTED ⇒ REJECTED; có cấp APPROVED_WITH_COMMENTS khi legacy APPROVED
 * ⇒ APPROVED_WITH_COMMENTS, còn lại giữ ánh xạ trực tiếp.
 */
export function submittalStatusFor(row, levels) {
  const base = mapShopStatus(row.status);
  if (!base.value) return base;
  if (levels.some((l) => l.result === 'REJECTED')) return hit('REJECTED');
  if (base.value === 'APPROVED' && levels.some((l) => l.result === 'APPROVED_WITH_COMMENTS')) {
    return hit('APPROVED_WITH_COMMENTS');
  }
  return base;
}

/** Trạng thái yêu cầu vật tư v2 từ `materials.procurement_status`. */
export function mapMaterialStatus(status) {
  switch (String(status || '').toUpperCase()) {
    case 'REQUESTED': return hit('DRAFT');
    case 'MSB_PREPARING': return hit('DRAFT');
    case 'MSB_APPROVED': return hit('APPROVED');
    case 'PO_ISSUED': return hit('ORDERED');
    case 'PRODUCTION': return hit('ORDERED');
    case 'IN_TRANSIT': return hit('ORDERED');
    case 'DELIVERED': return hit('ORDERED');
    case 'ACCEPTED': return hit('ORDERED');
    case 'REJECTED': return hit('REJECTED');
    default: return miss(`MATERIAL_STATUS_${status || 'NULL'}`);
  }
}

/** Trạng thái đơn đặt hàng v2 tương ứng (chỉ khi dòng legacy đã có số PO). */
export function mapMaterialPoStatus(status) {
  switch (String(status || '').toUpperCase()) {
    case 'PO_ISSUED': case 'PRODUCTION': case 'IN_TRANSIT': return hit('ISSUED');
    case 'DELIVERED': return hit('PARTIALLY_RECEIVED');
    case 'ACCEPTED': return hit('RECEIVED');
    default: return miss(`PO_STATUS_${status || 'NULL'}`);
  }
}

/** Trạng thái hoạt động v2 từ `construction_schedule_items.status`. */
export function mapScheduleStatus(status) {
  switch (String(status || '').toUpperCase()) {
    case 'PENDING': case 'NOT_STARTED': return hit('PLANNED');
    case 'IN_PROGRESS': return hit('IN_PROGRESS');
    case 'DONE': case 'COMPLETED': return hit('DONE');
    case 'SUSPENDED': case 'ON_HOLD': case 'HOLD': return hit('SUSPENDED');
    default: return miss(`SCHEDULE_STATUS_${status || 'NULL'}`);
  }
}

/**
 * Trạng thái bản ghi khối lượng v2 từ trạng thái báo cáo ngày.
 * Chỉ báo cáo đã duyệt mới sinh dòng VERIFIED; còn lại là DRAFT để người dùng
 * duyệt lại — không tự nâng thành số liệu chính thức.
 */
export function mapDailyReportStatus(status) {
  switch (String(status || '').toUpperCase()) {
    case 'APPROVED': return hit('VERIFIED');
    case 'SUBMITTED': return hit('SUBMITTED');
    case 'DRAFT': return hit('DRAFT');
    default: return miss(`DAILY_STATUS_${status || 'NULL'}`);
  }
}

/** Mã bản ghi chuyển đổi: giữ được truy vết về id legacy, unique trong dự án. */
export const legacyCode = (prefix, id) => `${prefix}-LEG-${id}`;

/** Cấp duyệt suy ra từ số cấp legacy (1..5) để dựng snapshot instance. */
export function legacyLevels(maxLevel = 5) {
  const n = Math.max(1, Math.min(5, Number(maxLevel) || 1));
  return Array.from({ length: n }, (_, i) => ({ level: i + 1, role: null, label: 'Legacy BQL L' + (i + 1) }));
}
