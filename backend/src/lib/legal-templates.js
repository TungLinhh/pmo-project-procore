// Bộ mẫu biểu pháp lý (P0-1): mẫu là DỮ LIỆU có version theo legal_regime,
// không phải mã cứng — nghị định mới thành bản ghi mới. Phân giải theo
// code + regime + ngày hiệu lực; mẫu riêng của đơn vị thắng mẫu quốc gia
// (tenant_id NULL). Chỉ mẫu ACTIVE được dùng để in/phát hành: trạng thái đó
// đòi lawyer_opinion_ref (cổng văn bản luật sư, D3=b) ở tầng route ghi.

export const LEGAL_REGIMES = Object.freeze(['pre_2026_07', 'post_2026_07']);
export const LEGAL_TEMPLATE_STATUSES = Object.freeze(['DRAFT', 'LAWYER_REVIEWED', 'ACTIVE', 'RETIRED']);

export const regimeLabelVi = (regime) => (regime === 'pre_2026_07'
  ? 'Hợp đồng ký trước 01/7/2026'
  : 'Hợp đồng ký từ 01/7/2026');

const uniqDay = (v) => {
  if (v == null || v === '') return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

// Mẫu ACTIVE hiệu lực tại asOf (mặc định hôm nay nghiệp vụ do caller truyền
// businessToday()). Trả null khi chưa có mẫu nào qua cổng phát hành — caller
// hiển thị nhãn regime, không bịa tên mẫu.
export async function resolveLegalTemplate(db, { tenantId, code, regime, asOf }) {
  const day = uniqDay(asOf);
  if (!code || !LEGAL_REGIMES.includes(regime) || !day) return null;
  return (await db.prepare(
    `SELECT * FROM legal_templates
     WHERE (tenant_id IS NULL OR tenant_id = ?) AND code = ? AND regime = ?
       AND status = 'ACTIVE'
       AND effective_from <= ?::date AND (effective_to IS NULL OR effective_to > ?::date)
     ORDER BY (tenant_id IS NOT NULL) DESC, version DESC
     LIMIT 1`,
  ).getAsync(tenantId, String(code), regime, day, day)) || null;
}

export function legalLineText(template, regime) {
  const regimeText = regimeLabelVi(regime);
  if (!template) return regimeText;
  return `${regimeText} — mẫu ${template.code} v${template.version}${template.title_vi ? ` (${template.title_vi})` : ''}`;
}
