-- 9999cr_fix_drawing_guard_legal_ck.sql (rank 97)
-- Hai lỗi vòng 5:
-- 1) drawing_revision_sheet_guard (9999ck) đọc NEW.project_id nhưng bảng
--    drawing_revisions không có cột đó -> mọi INSERT kèm upload_id nổ 42703.
--    Project đúng là của SHEET (drawing_sheets.project_id); upload phải
--    thuộc đúng project của sheet.
-- 2) Cổng phát hành D3 ở tầng DB: mẫu ACTIVE/LAWYER_REVIEWED phải có
--    lawyer_opinion_ref — trước đây chỉ route chặn lúc chuyển trạng thái,
--    PATCH xoá opinion sau khi ACTIVE vẫn lọt (vòng 5 N12). Dòng vi phạm
--    sẵn có (nếu DB thật có) hạ về DRAFT thay vì để migration chết.

CREATE OR REPLACE FUNCTION drawing_revision_sheet_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer; sheet_project integer; upload_project integer;
BEGIN
  SELECT tenant_id, project_id INTO h_tenant, sheet_project FROM drawing_sheets WHERE id = NEW.sheet_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'drawing revision sheet does not match its tenant';
  END IF;
  IF NEW.upload_id IS NOT NULL THEN
    SELECT project_id INTO upload_project FROM file_uploads WHERE id = NEW.upload_id;
    IF upload_project IS DISTINCT FROM sheet_project THEN
      RAISE EXCEPTION 'drawing revision upload does not belong to its project';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
UPDATE legal_templates SET status = 'DRAFT'
 WHERE status IN ('ACTIVE', 'LAWYER_REVIEWED') AND lawyer_opinion_ref IS NULL;
--> statement-breakpoint
ALTER TABLE legal_templates
  ADD CONSTRAINT legal_templates_active_opinion_ck
  CHECK (status NOT IN ('ACTIVE', 'LAWYER_REVIEWED') OR lawyer_opinion_ref IS NOT NULL);
