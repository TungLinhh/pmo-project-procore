-- 9999ck_audit_hardening.sql (rank 90)
-- Sửa sau audit toàn hệ thống 2026-12-10:
-- 1. submittals.tvgs_escalated_at tách khỏi escalated_at (ball-in-court):
--    hai job leo thang dùng chung một cột khiến chúng gửi trùng hoặc triệt
--    tiêu thông báo của nhau.
-- 2. Mở rộng tenant-guard cho các FK mới đợt cc-ci (trước đây chỉ kiểm
--    cha trực tiếp): liên kết xuyên tenant qua FK phụ bị chặn ở tầng DB.
-- 3. ai_decisions là nhật ký append-only: thu hồi UPDATE/DELETE của pmo_app.

ALTER TABLE submittals ADD COLUMN IF NOT EXISTS tvgs_escalated_at timestamptz;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION rfi_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer; h_project integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'rfi project does not match its tenant';
  END IF;
  IF NEW.zone_id IS NOT NULL THEN
    SELECT project_id INTO h_project FROM zones WHERE id = NEW.zone_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'rfi zone does not belong to its project';
    END IF;
  END IF;
  IF NEW.work_item_id IS NOT NULL THEN
    SELECT project_id INTO h_project FROM work_items WHERE id = NEW.work_item_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'rfi work item does not belong to its project';
    END IF;
  END IF;
  IF NEW.submittal_id IS NOT NULL THEN
    SELECT project_id INTO h_project FROM submittals WHERE id = NEW.submittal_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'rfi submittal does not belong to its project';
    END IF;
  END IF;
  IF NEW.drawing_revision_id IS NOT NULL THEN
    SELECT s.project_id INTO h_project
      FROM drawing_revisions r JOIN drawing_sheets s ON s.id = r.sheet_id
     WHERE r.id = NEW.drawing_revision_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'rfi drawing revision does not belong to its project';
    END IF;
  END IF;
  IF NEW.respondent_id IS NOT NULL THEN
    SELECT tenant_id INTO h_tenant FROM users WHERE id = NEW.respondent_id;
    IF h_tenant IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'rfi respondent does not match its tenant';
    END IF;
  END IF;
  IF NEW.answered_by IS NOT NULL THEN
    SELECT tenant_id INTO h_tenant FROM users WHERE id = NEW.answered_by;
    IF h_tenant IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'rfi answered_by does not match its tenant';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION drawing_sheet_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer; h_project integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'drawing sheet project does not match its tenant';
  END IF;
  IF NEW.zone_id IS NOT NULL THEN
    SELECT project_id INTO h_project FROM zones WHERE id = NEW.zone_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'drawing sheet zone does not belong to its project';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tenant_guard ON drawing_sheets;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON drawing_sheets
  FOR EACH ROW EXECUTE FUNCTION drawing_sheet_project_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION drawing_revision_sheet_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer; h_project integer;
BEGIN
  SELECT tenant_id, project_id INTO h_tenant, h_project FROM drawing_sheets WHERE id = NEW.sheet_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'drawing revision sheet does not match its tenant';
  END IF;
  IF NEW.upload_id IS NOT NULL THEN
    SELECT project_id INTO h_project FROM file_uploads WHERE id = NEW.upload_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'drawing revision upload does not belong to its project';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION correspondence_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer; h_project integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'correspondence project does not match its tenant';
  END IF;
  IF NEW.parent_id IS NOT NULL THEN
    SELECT project_id INTO h_project FROM correspondences WHERE id = NEW.parent_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'correspondence parent does not belong to its project';
    END IF;
  END IF;
  IF NEW.submittal_id IS NOT NULL THEN
    SELECT project_id INTO h_project FROM submittals WHERE id = NEW.submittal_id;
    IF h_project IS DISTINCT FROM NEW.project_id THEN
      RAISE EXCEPTION 'correspondence submittal does not belong to its project';
    END IF;
  END IF;
  IF NEW.acknowledged_by IS NOT NULL THEN
    SELECT tenant_id INTO h_tenant FROM users WHERE id = NEW.acknowledged_by;
    IF h_tenant IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'correspondence acknowledged_by does not match its tenant';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ai_decision_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  IF NEW.project_id IS NOT NULL THEN
    SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
    IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
      RAISE EXCEPTION 'ai decision project does not match its tenant';
    END IF;
  END IF;
  SELECT tenant_id INTO h_tenant FROM users WHERE id = NEW.user_id;
  IF h_tenant IS DISTINCT FROM NEW.tenant_id THEN
    RAISE EXCEPTION 'ai decision user does not match its tenant';
  END IF;
  IF NEW.evidence_id IS NOT NULL THEN
    SELECT tenant_id INTO h_tenant FROM qa_answer_evidence WHERE id = NEW.evidence_id;
    IF h_tenant IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'ai decision evidence does not match its tenant';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON ai_decisions FROM pmo_app;
