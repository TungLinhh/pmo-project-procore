// Shared file staging: buffer → disk + file_uploads row (STAGED or SKIPPED_*).
// Used by single upload, batch/zip intake, and (later) the classifier.
import { saveFile } from './storage.js';
import { UPLOAD_STATUS } from './upload-status.js';

// Loại upload được phép "mở lại" khi nạp lại đúng bytes của một upload đã SUCCESS.
//
// Vì sao chỉ daily_report: commit của nó đã tự bảo vệ dữ liệu đã duyệt (báo cáo
// APPROVED bị chặn `DAILY_REPORT_LOCKED`, dòng đã có progress_entry được giữ -
// đo bằng `daily-reupload-guard.mjs`), nên nạp lại là thao tác hợp lệ. Các
// ingestor còn lại upsert thẳng và sẽ ghi đè dữ liệu người dùng đã sửa tay.
//
// Không thể tạo dòng staged MỚI cho cùng bytes: `uploads_tenant_hash_idx`
// UNIQUE (tenant_id, file_hash) là index đầy đủ, và migration nằm ngoài phạm vi
// sửa. Vì vậy loại không mở lại được trả nguyên trạng SUCCESS để route trả 409,
// chứ không âm thầm dùng lại dòng đó rồi báo "STAGED".
const REOPENABLE_ON_REUPLOAD = new Set(['daily_report']);

export async function stageFile(db, {
  buffer, originalname, mimetype = null, relativePath = null,
  projectId = null, zoneId = null, docType = null,
  status = null, skipReason = null, tenantId = null, createdBy = null,
} = {}) {
  if (!buffer?.length) throw new Error('Empty file buffer');
  if (tenantId == null) throw new Error('stageFile: tenantId required');
  const saved = await saveFile(buffer, originalFilename(originalname));
  // Kiểm tra sớm để trả 409 với thông điệp rõ ràng. KHÔNG phải chốt an toàn: giữa
  // SELECT này và INSERT bên dưới, request khác có thể gắn file vào dự án khác —
  // nên `DO UPDATE` còn phải có `WHERE` chặn (đã thêm). Nếu `WHERE` chặn thì
  // `RETURNING id` rỗng, và ta báo 409 y như nhánh này.
  const existing = await db.prepare(
    'SELECT id, project_id, status, expected_doc_type, created_by, storage_key, file_size FROM file_uploads WHERE tenant_id = ? AND file_hash = ?',
  ).getAsync(tenantId, saved.hash);
  if (existing?.project_id && projectId && Number(existing.project_id) !== Number(projectId)) {
    throw Object.assign(new Error('identical file is already attached to another project'), { status: 409 });
  }
  // Dòng SUCCESS của người khác: không cập nhật metadata của nó rồi đưa id cho
  // người nạp mới (họ sẽ 404 ở bước configure vì không có quyền). Trả nguyên dòng
  // để route tự quyết định 409; `key` vẫn là file thật để các caller cũ (BIM) đọc được.
  if (existing?.status === UPLOAD_STATUS.SUCCESS && existing.created_by != null && createdBy != null
      && Number(existing.created_by) !== Number(createdBy)) {
    return {
      upload_id: existing.id, key: existing.storage_key, size: existing.file_size, hash: saved.hash,
      status: existing.status, created_by: existing.created_by,
      expected_doc_type: existing.expected_doc_type, owned_by_another_user: true,
    };
  }
  const row = await db.prepare(`
    INSERT INTO file_uploads (tenant_id, project_id, zone_id, original_filename, relative_path, storage_key, file_size, file_hash, mime_type, expected_doc_type, status, skip_reason, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, file_hash) DO UPDATE SET
      project_id = COALESCE(EXCLUDED.project_id, file_uploads.project_id),
      zone_id = COALESCE(EXCLUDED.zone_id, file_uploads.zone_id),
      original_filename = EXCLUDED.original_filename,
      relative_path = COALESCE(file_uploads.relative_path, EXCLUDED.relative_path),
      storage_key = EXCLUDED.storage_key,
      file_size = EXCLUDED.file_size, mime_type = EXCLUDED.mime_type,
      expected_doc_type = COALESCE(EXCLUDED.expected_doc_type, file_uploads.expected_doc_type),
      -- SUCCESS là trạng thái đã tiêu thụ dữ liệu. Chỉ mở lại khi loại file cho phép
      -- (xem REOPENABLE_ON_REUPLOAD ở trên); còn lại giữ nguyên để không có lần
      -- commit thứ hai nào ghi đè dữ liệu đã sửa tay.
      status = CASE
        WHEN file_uploads.status = '${UPLOAD_STATUS.SUCCESS}'
          AND file_uploads.expected_doc_type IN (${[...REOPENABLE_ON_REUPLOAD].map((t) => `'${t.replace(/'/g, "''")}'`).join(', ')})
          AND (EXCLUDED.expected_doc_type IS NULL
               OR EXCLUDED.expected_doc_type IN (${[...REOPENABLE_ON_REUPLOAD].map((t) => `'${t.replace(/'/g, "''")}'`).join(', ')}))
          THEN EXCLUDED.status
        WHEN file_uploads.status = '${UPLOAD_STATUS.SUCCESS}' THEN file_uploads.status
        ELSE EXCLUDED.status
      END,
      skip_reason = EXCLUDED.skip_reason
    WHERE file_uploads.project_id IS NULL
       OR EXCLUDED.project_id IS NULL
       OR file_uploads.project_id = EXCLUDED.project_id
    RETURNING id, status, created_by, expected_doc_type
  `).getAsync(
    tenantId, projectId, zoneId, originalname, relativePath, saved.key, saved.size,
    saved.hash, mimetype, docType, status || UPLOAD_STATUS.STAGED, skipReason, createdBy,
  );
  if (!row) {
    // Chỉ xảy ra khi `WHERE` của `DO UPDATE` chặn: file đã bị gắn vào dự án khác
    // trong khoảng thời gian giữa SELECT và INSERT. Không có `row` ⇒ không có thay
    // đổi nào được ghi — trả 409 y như ca kiểm tra sớm ở trên.
    throw Object.assign(new Error('identical file is already attached to another project'), { status: 409 });
  }
  return {
    upload_id: row.id, key: saved.key, size: saved.size, hash: saved.hash,
    status: row.status, created_by: row.created_by, expected_doc_type: row.expected_doc_type,
  };
}

function originalFilename(name) {
  const base = String(name || 'upload.bin').split(/[\\/]/).pop() || 'upload.bin';
  return base;
}
