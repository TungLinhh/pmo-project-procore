// QA/QC — pure helpers shared by the inspection and NCR routes.
//
// Tự sinh NCR khi nghiệm thu chuyển FAILED (BACKLOG B1). Ở đây chỉ có phần
// thuần (không DB, không req) để route dễ đọc và để test gọi trực tiếp được:
//   · mã NCR  = NCR-<mã nghiệm thu>-<số thứ tự>, không trùng mã đã có
//   · tiêu đề = nhắc lại mã nghiệm thu để người đọc NCR biết nó từ đâu ra

const MAX_NCR_CODE = 100; // ncrs.code varchar(100)

/**
 * Mã NCR kế tiếp cho một nghiệm thu, tránh các mã đã có trong dự án.
 *
 * Vì sao nhận `existingCodes` thay vì tự đếm: mã NCR do người dùng đặt tay có
 * thể đã trùng mẫu `NCR-<mã nghiệm thu>-1`; đếm số dòng sẽ sinh lại đúng mã đó
 * và insert hỏng vì unique `(project_id, code)`. Tập mã đã có là nguồn đúng.
 *
 * @param {string} inspectionCode
 * @param {string[]} [existingCodes]
 * @returns {string}
 */
export function autoNcrCode(inspectionCode, existingCodes = []) {
  const suffix = String(inspectionCode ?? '').trim() || 'INS';
  // Chừa chỗ cho "-<số>" và giữ dưới giới hạn cột.
  const base = `NCR-${suffix}`.slice(0, MAX_NCR_CODE - 12).replace(/-+$/, '');
  const taken = new Set((existingCodes || []).map((code) => String(code)));
  for (let seq = 1; ; seq += 1) {
    const code = `${base}-${seq}`;
    if (!taken.has(code)) return code;
  }
}

/**
 * Tiêu đề mặc định của NCR tự sinh. Luôn chứa mã nghiệm thu.
 *
 * @param {{ code?: string, title_vi?: string }} inspection
 * @returns {string}
 */
export function autoNcrTitle(inspection) {
  const code = String(inspection?.code ?? '').trim() || '?';
  const title = String(inspection?.title_vi ?? '').trim();
  return title
    ? `NCR tự sinh từ nghiệm thu ${code}: ${title}`
    : `NCR tự sinh từ nghiệm thu ${code}`;
}
