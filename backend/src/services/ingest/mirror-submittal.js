// Song sinh submittal v2 cho ingestor legacy (shop_drawing, material_supply).
//
// Vì sao: upload Excel vẫn ghi shop_drawings/materials (legacy) trong khi màn
// v2 chỉ đọc submittals — file nạp xong "biến mất" khỏi màn hình mới (vòng 5
// §2.2). Ghi thêm một dòng submittals tương ứng ngay trong cùng commit: cùng
// upload_id để lineage truy ngược được. setCols cố ý KHÔNG gồm status —
// sheet là nguồn của dữ liệu trong sheet, vòng đời/duyệt là của ứng dụng
// (cùng nguyên tắc setCols tường minh ở hai ingestor gốc).
async function resolveCreatedBy(db, tenantId) {
  const admin = await db.prepare(
    "SELECT id FROM users WHERE tenant_id = ? ORDER BY (role = 'admin') DESC, id LIMIT 1",
  ).getAsync(tenantId);
  return admin?.id ?? null;
}

export async function mirrorSubmittal(db, {
  projectId, zoneId = null, type, code, titleVi = null, titleEn = null,
  status = 'DRAFT', submittedAt = null, approvedAt = null, uploadId = null,
}) {
  const proj = await db.prepare('SELECT tenant_id FROM projects WHERE id = ?').getAsync(projectId);
  if (!proj?.tenant_id || !code) return null;
  const createdBy = await resolveCreatedBy(db, proj.tenant_id);
  if (!createdBy) return null;
  const submitted = status !== 'DRAFT';
  const res = await db.upsert('submittals', {
    conflictCols: ['project_id', 'code'],
    setCols: ['zone_id', 'title_vi', 'title_en', 'upload_id', 'submitted_at', 'approved_at', 'current_revision_no'],
  }, {
    tenant_id: proj.tenant_id, project_id: projectId, zone_id: zoneId, type,
    code: String(code).slice(0, 100), title_vi: titleVi, title_en: titleEn,
    status, current_revision_no: submitted ? 1 : 0,
    submitted_at: submittedAt, approved_at: approvedAt,
    upload_id: uploadId, created_by: createdBy,
  });
  const submittalId = res?.lastInsertRowid;
  if (submitted && submittalId) {
    await db.prepare(
      `INSERT INTO submittal_revisions (submittal_id, revision_no, submitted_at, submitted_by, note)
       VALUES (?, 1, ?, ?, 'imported')
       ON CONFLICT (submittal_id, revision_no) DO NOTHING`,
    ).runAsync(submittalId, submittedAt, createdBy);
  }
  return submittalId ?? null;
}
