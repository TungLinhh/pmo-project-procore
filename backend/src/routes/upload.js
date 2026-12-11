// Upload + upload list (inherited from old wizard)

import { Router } from 'express';
import multer from 'multer';
import { decodeUploadNames } from '../lib/upload-names.js';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { storage } from '../lib/storage.js';
import { detectDocType } from '../lib/excel.js';
import { checkProjectAccess } from '../lib/project-access.js';
import { findOrCreateProject, findOrCreateZone } from '../services/ingest/index.js';
import { parse as parseProjectLevel, commit as commitProjectLevel } from '../services/ingest/project_level.js';
import { aggregateRefusal } from '../lib/aggregate-workbook.js';
import { canAccessUpload, canDownloadUploadFile, uploadGlobalRole } from '../lib/upload-access.js';
import { UPLOAD_STATUS, statusFromCounts } from '../lib/upload-status.js';
import { stageFile } from '../lib/stage.js';
import { errorBody } from '../lib/error-body.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

const UPLOAD_FILE_LIMIT = 50 * 1024 * 1024;
const multerUpload = decodeUploadNames(multer({ storage: multer.memoryStorage(), limits: { fileSize: UPLOAD_FILE_LIMIT } }));
// Multer's LIMIT_FILE_SIZE error carries only `code`/`field` — no `limit` — so the
// global error handler in index.js printed "NaNMB" (Math.round(undefined/…)).
// Attach the REAL limit here, where it is configured, instead of guessing there.
const upload = {
  single: (field) => (req, res, next) => multerUpload.single(field)(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') err.limit = UPLOAD_FILE_LIMIT;
    next(err);
  }),
};

router.post('/', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  const { project_code, zone_code, relative_path } = req.body || {};
  // Boundary type check: a repeated multipart field arrives as an array, and
  // passing it straight to SQL turned a client mistake into a 500.
  for (const [field, value] of Object.entries({ project_code, zone_code, relative_path })) {
    if (value != null && typeof value !== 'string') {
      return res.status(400).json({ error: `${field} must be a string` });
    }
  }
  const db = getDb();
  const canCreateProject = ['admin', 'pm'].includes(String(req.user.role || '').toLowerCase());
  if (project_code) {
    const existing = await db.prepare('SELECT id FROM projects WHERE tenant_id = ? AND code = ?').getAsync(req.user.tenant_id, project_code);
    if (!existing && !canCreateProject) return res.status(403).json({ error: 'Only PM/admin can create a project from upload' });
    if (existing && !(await checkProjectAccess(req.user, existing.id))) return res.status(404).json({ error: 'Project not found' });
  }
  try {
    const docType = detectDocType(req.file.originalname);
    // Loại nạp **ngay** chỉ dành cho 3 loại cấp dự án, vì `ingestProjectLevel` chỉ
    // có nhánh thật cho chúng; gọi thẳng với loại khác sẽ rơi vào `else` và ghi
    // nhầm vào `construction_schedule_items` — đúng cái lỗi mà guard này chặn.
    const PROJECT_LEVEL = ['shop_drawing', 'material_supply', 'construction_schedule'];
    // Nhưng **stage không gắn dự án** thì được phép với MỌI loại đã nhận diện được,
    // vì ở nhánh đó không có `else` nào chạy sai: chỉ tạo hàng `STAGED` rồi chờ
    // `configure` (nơi người dùng chọn loại) — đúng như thông điệp `hint` bên dưới
    // và như ý định đã viết ở dòng "project_code is optional" ngay bên dưới.
    //
    // Trước đây guard ở đây chặn luôn cả hai, nên:
    //  • không nạp được báo cáo ngày từ giao diện (`UploadWizard` gọi đúng
    //    `POST /api/upload`), dù `INGESTORS` có `daily_report` và wizard
    //    `configure → preview → commit` chạy được với nó;
    //  • nhập nhiều file / zip cũng chết theo, vì cùng một endpoint.
    // Nghĩa là trong 18 loại tài liệu mà hệ thống hỗ trợ, chỉ 3 loại nạp được.
    // `unknown` chỉ chặn khi **có** `project_code`. Nạp thẳng vào dự án thì loại quyết
    // định `ingestProjectLevel` chạy nhánh nào, nên phải biết loại. Còn stage thì chỉ tạo
    // hàng `STAGED` rồi chờ `configure` — không có nhánh nào chạy sai, và tên không nhận
    // diện được chính là loại việc hàng đợi review sinh ra để xử lý.
    //
    // Trước đây vế `docType === 'unknown'` không phụ thuộc `project_code`, nên `hint` bên
    // dưới mô tả một luồng **không tồn tại** (bỏ `project_code` vẫn 422) ⇒ người dùng bị
    // kẹt, và bài kiểm cũ (`drilldown-lineage`, `p1-generic-rows`) dùng tên như
    // `sched-drill.xlsx` chết 7 khẳng định liên tiếp.
    if (project_code && (docType === 'unknown' || !PROJECT_LEVEL.includes(docType))) {
      return res.status(422).json({
        error: docType === 'unknown'
          ? `Không nhận diện được loại tài liệu từ tên file: "${req.file.originalname}". `
            + 'Đổi tên file theo từ khoá (báo cáo/daily, shop, vật tư, tiến độ…) để nạp thẳng vào dự án, '
            + 'hoặc bỏ `project_code` để stage rồi chọn Loại tài liệu ở /hq/uploads.'
          : `Loại "${docType}" không nạp thẳng vào dự án được — chỉ ${PROJECT_LEVEL.join(', ')} nạp ngay. `
            + 'Bỏ `project_code` để stage rồi chọn loại ở bước kế tiếp.',
        detected_doc_type: docType,
        hint: 'POST /api/upload (không kèm project_code) để stage rồi chọn Loại tài liệu ở /hq/uploads.',
      });
    }
    // Staged record (shared stageFile helper): lets the wizard configure /
    // preview / commit flow work on the same upload, and gives re-uploads
    // (same sha256) a stable identity.
    // project_code is optional: without it the file is staged only (STAGED)
    // for later classification in the wizard/batch review queue.
    // relative_path preserves bulk folder structure for the classifier.
    const project = project_code ? await findOrCreateProject(req.user.tenant_id, project_code, req.body || {}, req.user.id) : null;
    const zone = project && zone_code ? await findOrCreateZone(project.id, zone_code) : null;
    const staged = await stageFile(db, {
      buffer: req.file.buffer, originalname: req.file.originalname, mimetype: req.file.mimetype,
      relativePath: relative_path || null, projectId: project?.id || null, zoneId: zone?.id || null, docType,
      tenantId: req.user.tenant_id, createdBy: req.user.id,
    });
    // Nạp lại đúng bytes của một upload đã SUCCESS: không mở lại, không ghi đè.
    //
    // Chọn 409 thay vì "tạo bản staged mới": `uploads_tenant_hash_idx` UNIQUE
    // (tenant_id, file_hash) không cho dòng thứ hai cùng bytes, và migration nằm
    // ngoài phạm vi sửa. Không bao giờ trả `upload_id` của người khác cho người
    // nạp mới (trước đây họ nhận id đó rồi 404 ở bước configure). Ngoại lệ duy
    // nhất là daily_report, đã được mở lại thành STAGED trong stageFile vì
    // commit của nó tự bảo vệ dữ liệu đã duyệt.
    if (staged.status === UPLOAD_STATUS.SUCCESS) {
      const mine = staged.created_by != null && Number(staged.created_by) === Number(req.user.id);
      return res.status(409).json({
        error: mine
          ? 'File này đã được nạp thành công trước đó. Nạp lại sẽ ghi đè dữ liệu đã sửa trong ứng dụng; hãy xem trong màn nghiệp vụ.'
          : 'File trùng nội dung với một upload đã nạp xong của người khác. Không dùng lại upload đó; hãy nạp bản khác.',
        code: 'UPLOAD_ALREADY_COMMITTED',
        status: staged.status,
        // Chỉ của chính người nạp mới được nêu id; không lộ id của người khác.
        ...(mine ? { upload_id: staged.upload_id } : {}),
      });
    }
    if (!project) {
      return res.status(201).json({
        ok: true, upload_id: staged.upload_id, staged_only: true, status: staged.status,
        project: null, zone: null,
        file: { key: staged.key, file_name: req.file.originalname, size: staged.size, hash: staged.hash },
        message: 'Staged without project. Configure via POST /api/upload/:id/configure or the batch review queue.',
      });
    }
    // Same aggregate gate as the wizard commit path. Without it a rollup
    // workbook uploaded straight into a project was written as detail rows
    // (the 74 duplicate schedule rows came exactly from this file family).
    const outcome = await storage.withTempFile(staged.key, async (fullPath) => {
      const parsed = await parseProjectLevel(fullPath, project.id, { docType });
      const refusal = aggregateRefusal({
        originalFilename: req.file.originalname,
        parsedRows: parsed.totalRows || 0,
        sheetNames: (parsed.sheets || []).map((s) => s.sheet),
      });
      if (refusal) return { refusal };
      return { result: await commitProjectLevel(parsed, project.id, { docType, uploadId: staged.upload_id }) };
    });
    if (outcome.refusal) {
      await db.prepare(
        `UPDATE file_uploads SET status = ?, skip_reason = ?, report_json = ? WHERE id = ?`
      ).runAsync(UPLOAD_STATUS.SKIPPED_REFERENCE, outcome.refusal.reason, JSON.stringify(outcome.refusal), staged.upload_id);
      return res.status(201).json({
        ok: true, upload_id: staged.upload_id, status: UPLOAD_STATUS.SKIPPED_REFERENCE,
        skipped: 'aggregate', reason: outcome.refusal.reason,
        project: { id: project.id, code: project.code }, zone,
        file: { key: staged.key, file_name: req.file.originalname, size: staged.size, hash: staged.hash },
      });
    }
    const result = outcome.result;
    const totalRows = (result.ok || 0) + (result.errors || 0);
    // 0 dòng parse được mà khoá SUCCESS là bắt file chết: configure lại bị
    // 409 vĩnh viễn. Đánh dấu FAILED + 422 như wizard commit (vòng 5 N8).
    if (totalRows === 0) {
      await db.prepare(
        `UPDATE file_uploads SET status = ?, total_rows = 0, ok_rows = 0, error_rows = 0, report_json = ? WHERE id = ?`
      ).runAsync(UPLOAD_STATUS.FAILED, JSON.stringify({ ...result, error: 'NO_ROWS_PARSED' }), staged.upload_id);
      return res.status(422).json({
        error: 'Không parse được dòng dữ liệu nào từ file — kiểm tra lại loại tài liệu hoặc cấu trúc header',
        code: 'NO_ROWS_PARSED',
        upload_id: staged.upload_id,
        project: { id: project.id, code: project.code }, zone,
      });
    }
    const status = statusFromCounts(result.ok, result.errors);
    // staged.id was undefined (stageFile returns upload_id) so this UPDATE
    // matched nothing: the row stayed STAGED even though rows were written,
    // and the same file could be ingested again.
    await db.prepare(
      `UPDATE file_uploads SET status = ?, total_rows = ?, ok_rows = ?, error_rows = ?, report_json = ? WHERE id = ?`
    ).runAsync(status, totalRows, result.ok || 0, result.errors || 0, JSON.stringify(result), staged.upload_id);
    res.status(201).json({
      ok: true, upload_id: staged.upload_id, status,
      project: { id: project.id, code: project.code }, zone,
      file: { key: staged.key, file_name: req.file.originalname, size: staged.size, hash: staged.hash },
      result, total_rows: totalRows, ok_rows: result.ok || 0, error_rows: result.errors || 0,
    });
  } catch (e) {
    // stageFile raises 409 for "same bytes already attached to another
    // project"; hardcoding 500 turned a clear conflict into an internal error
    // and the client showed the message with the wrong severity.
    const status = e.status || 500;
    res.status(status).json(status < 500 ? { error: e.message } : errorBody(e));
  }
});

router.get('/', async (req, res) => {
  const db = getDb();
  const rows = uploadGlobalRole(req.user)
    ? await db.prepare('SELECT * FROM file_uploads ORDER BY created_at DESC LIMIT 100').allAsync()
    : await db.prepare(
      `SELECT f.* FROM file_uploads f
       LEFT JOIN project_members pm ON pm.project_id = f.project_id AND pm.user_id = ?
       WHERE (f.project_id IS NOT NULL AND pm.user_id IS NOT NULL)
          OR (f.project_id IS NULL AND f.created_by = ?)
       ORDER BY f.created_at DESC LIMIT 100`
    ).allAsync(req.user.id, req.user.id);
  res.json(rows);
});

async function findVisibleUpload(user, id) {
  const db = getDb();
  const row = await db.prepare('SELECT * FROM file_uploads WHERE id = ?').getAsync(id);
  return row && await canAccessUpload(user, row) ? row : null;
}

// Single upload row (drill-down source-file lookup).
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be integer' });
  const row = await findVisibleUpload(req.user, id);
  if (!row) return res.status(404).json({ error: 'Upload not found' });
  res.json({
    id: row.id, original_filename: row.original_filename, relative_path: row.relative_path,
    status: row.status, expected_doc_type: row.expected_doc_type, total_rows: row.total_rows,
    ok_rows: row.ok_rows, error_rows: row.error_rows, created_at: row.created_at,
  });
});

// Row-level drill-down for generic ingestors (generic_sheets has no other reader).
// Scoped by the upload's (project_id, expected_doc_type); domain types with
// dedicated tabs (schedule/shop/...) answer 404 with a pointer instead.
router.get('/:id/rows', async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be integer' });
  const up = await findVisibleUpload(req.user, id);
  if (!up) return res.status(404).json({ error: 'Upload not found' });
  if (!up.project_id || !up.expected_doc_type) return res.status(404).json({ error: 'Upload not committed to a project yet' });
  try {
    // Scoped by upload when the writer recorded one. Rows ingested before the
    // column existed carry NULL, and for those we fall back to the project-wide
    // view — but we say so, instead of quietly mixing other files' rows in.
    //
    // Khoá lọc là `up.id`, KHÔNG phải `up.upload_id`: bảng `file_uploads` không có cột
    // `upload_id` nên `up.upload_id` luôn `undefined` ⇒ `byUpload` luôn rỗng ⇒ nhánh
    // "xem theo file" là **code chết** và mọi lần mở chi tiết đều rơi về toàn dự án.
    // Hai lỗi cộng lại (cột này + `generic_sheets.upload_id` luôn NULL vì
    // `services/ingest/index.js` không truyền `uploadId` xuống) khiến 7 loại tài liệu
    // không bao giờ hiện đúng dòng của file đang xem.
    const byUpload = await db.prepare(
      'SELECT source_sheet, ordinal, col_1, col_2, col_3, col_4, col_5, col_6, col_7, col_8, col_9, col_10 FROM generic_sheets WHERE project_id = $1 AND doc_type = $2 AND upload_id = $3 ORDER BY source_sheet, ordinal LIMIT 500'
    ).allAsync(up.project_id, up.expected_doc_type, up.id);
    const scoped = byUpload.length > 0;
    const rows = scoped ? byUpload : await db.prepare(
      'SELECT source_sheet, ordinal, col_1, col_2, col_3, col_4, col_5, col_6, col_7, col_8, col_9, col_10 FROM generic_sheets WHERE project_id = $1 AND doc_type = $2 ORDER BY source_sheet, ordinal LIMIT 500'
    ).allAsync(up.project_id, up.expected_doc_type);
    if (!rows.length) return res.status(404).json({ error: 'Loại này xem ở tab chuyên biệt (Progress/Shop/Materials/Payment)' });
    res.json({
      upload_id: id, doc_type: up.expected_doc_type, count: rows.length, rows,
      scope: scoped ? 'upload' : 'project (file chưa ghi dòng nào — xem toàn dự án)',
    });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});
// Skipped/marker rows carry no content → 404 with the skip reason.
// Download the original staged file (drill-down "view original file" link).
// Skipped/marker rows carry no content → 404 with the skip reason.
router.get('/:id/download', async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be integer' });
  const row = await findVisibleUpload(req.user, id);
  if (!row) return res.status(404).json({ error: 'Upload not found' });
  // File tiền: tải bản gốc cần quyền đọc payment của dự án (audit M9).
  if (!(await canDownloadUploadFile(req.user, row))) return res.status(404).json({ error: 'Upload not found' });
  if (!row.storage_key) return res.status(404).json({ error: row.skip_reason || 'No file content for this upload' });
  if (!(await storage.exists(row.storage_key))) return res.status(404).json({ error: 'File missing from storage' });
  await storage.download(res, row.storage_key, row.original_filename || `upload-${row.id}.xlsx`);
});

export default router;
