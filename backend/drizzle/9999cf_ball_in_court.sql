-- 9999cf_ball_in_court.sql (rank 85)
-- P0-4 (đơn vị đầu, submittals): "banh đang ở sân ai" được ghi thành cột thay
-- vì suy ra rải rác. current_holder_role là role của cấp duyệt đang chờ
-- (snapshot levels của approval_instances — không truy vấn lại chain cấu
-- hình); current_holder_id chỉ khi một người cụ thể đang giữ (người tạo khi
-- hồ sơ còn ở phía trình). due_at = holder_since + 3 ngày cho stint chờ
-- duyệt — cùng mốc TVGS đã vận hành (routes/jobs.js TVGS_REVIEW_DAYS),
-- không phải 14 ngày của data-quality (chính sách khác, giữ nguyên).
-- escalated_at đã có từ 9999bw: reset mỗi stint mới ở route.

ALTER TABLE submittals ADD COLUMN IF NOT EXISTS current_holder_id integer REFERENCES users(id);
--> statement-breakpoint
ALTER TABLE submittals ADD COLUMN IF NOT EXISTS current_holder_role varchar(50);
--> statement-breakpoint
ALTER TABLE submittals ADD COLUMN IF NOT EXISTS holder_since timestamptz;
--> statement-breakpoint
ALTER TABLE submittals ADD COLUMN IF NOT EXISTS due_at timestamptz;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS submittals_holder_idx
  ON submittals (tenant_id, current_holder_id, due_at) WHERE due_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS submittals_due_idx
  ON submittals (tenant_id, due_at) WHERE due_at IS NOT NULL;
--> statement-breakpoint
-- Holder phải cùng tenant với hồ sơ (chặn ghi chéo dù RLS che đọc).
CREATE FUNCTION ball_in_court_holder_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  IF NEW.current_holder_id IS NOT NULL THEN
    SELECT tenant_id INTO h_tenant FROM users WHERE id = NEW.current_holder_id;
    IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
      RAISE EXCEPTION 'submittal holder does not match its tenant';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ball_in_court_guard BEFORE INSERT OR UPDATE ON submittals
  FOR EACH ROW EXECUTE FUNCTION ball_in_court_holder_guard();
--> statement-breakpoint
-- Backfill: stint đang chờ duyệt lấy role từ instance PENDING hiện tại;
-- stint phía trình do người tạo giữ, chưa có đồng hồ.
UPDATE submittals s
   SET current_holder_role = inst.levels -> (inst.current_level - 1) ->> 'role',
       holder_since = COALESCE(s.submitted_at, s.created_at),
       due_at = COALESCE(s.submitted_at, s.created_at) + interval '3 days'
  FROM (
    SELECT DISTINCT ON (resource_id) resource_id, levels, current_level
      FROM approval_instances
     WHERE resource_type = 'submittal' AND status = 'PENDING'
     ORDER BY resource_id, id DESC
  ) inst
 WHERE inst.resource_id = s.id
   AND s.status IN ('SUBMITTED', 'REVIEWING');
--> statement-breakpoint
UPDATE submittals s
   SET current_holder_id = s.created_by, holder_since = s.created_at
 WHERE s.status IN ('DRAFT', 'INTERNAL_REVIEW', 'REJECTED')
   AND s.current_holder_id IS NULL;
