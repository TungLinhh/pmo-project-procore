-- 9999bq_field_input.sql (rank 70)
-- Nhập liệu hiện trường: mỗi dòng khối lượng trong báo cáo ngày gắn với một
-- `progress_entries` (nguồn sự thật của tiến độ), không còn cột `progress_pct`
-- tự khai. Báo cáo ngày có vòng đời DRAFT → SUBMITTED → APPROVED/REJECTED, và
-- huỷ bằng CLOSED kèm lý do (workflow_status không có VOIDED).

ALTER TABLE daily_work_items
  ADD COLUMN IF NOT EXISTS boq_item_id integer REFERENCES boq_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS activity_id integer REFERENCES activities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS progress_entry_id integer REFERENCES progress_entries(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS quantity numeric(18,4),
  ADD COLUMN IF NOT EXISTS unit varchar(20);

ALTER TABLE daily_work_items DROP CONSTRAINT IF EXISTS daily_work_items_quantity_check;
ALTER TABLE daily_work_items
  ADD CONSTRAINT daily_work_items_quantity_check CHECK (quantity IS NULL OR quantity > 0);

CREATE UNIQUE INDEX IF NOT EXISTS daily_work_items_progress_entry_uq
  ON daily_work_items (progress_entry_id) WHERE progress_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS daily_work_items_boq
  ON daily_work_items (boq_item_id) WHERE boq_item_id IS NOT NULL;

ALTER TABLE daily_reports
  ADD COLUMN IF NOT EXISTS submitted_by integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS approved_by integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS voided_by integer REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Lưới an toàn cuối: dòng khối lượng của báo cáo ngày không được trỏ sang BOQ /
-- hoạt động / bản ghi khối lượng của dự án khác. Route đã kiểm tra trước, nhưng
-- trigger bắt cả đường ingest Excel và mọi lời gọi SQL trực tiếp.
CREATE OR REPLACE FUNCTION daily_work_item_project_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  report_project integer;
  ref_project integer;
BEGIN
  SELECT project_id INTO report_project FROM daily_reports WHERE id = NEW.daily_report_id;
  IF report_project IS NULL THEN
    RAISE EXCEPTION 'daily report % not found', NEW.daily_report_id;
  END IF;

  IF NEW.boq_item_id IS NOT NULL THEN
    SELECT project_id INTO ref_project FROM boq_items WHERE id = NEW.boq_item_id;
    IF ref_project IS DISTINCT FROM report_project THEN
      RAISE EXCEPTION 'BOQ item % does not belong to report project %', NEW.boq_item_id, report_project;
    END IF;
  END IF;

  IF NEW.activity_id IS NOT NULL THEN
    SELECT project_id INTO ref_project FROM activities WHERE id = NEW.activity_id;
    IF ref_project IS DISTINCT FROM report_project THEN
      RAISE EXCEPTION 'activity % does not belong to report project %', NEW.activity_id, report_project;
    END IF;
  END IF;

  IF NEW.progress_entry_id IS NOT NULL THEN
    SELECT project_id INTO ref_project FROM progress_entries WHERE id = NEW.progress_entry_id;
    IF ref_project IS DISTINCT FROM report_project THEN
      RAISE EXCEPTION 'progress entry % does not belong to report project %', NEW.progress_entry_id, report_project;
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS daily_work_item_project_guard ON daily_work_items;
CREATE TRIGGER daily_work_item_project_guard
  BEFORE INSERT OR UPDATE OF daily_report_id, boq_item_id, activity_id, progress_entry_id
  ON daily_work_items
  FOR EACH ROW EXECUTE FUNCTION daily_work_item_project_guard();
