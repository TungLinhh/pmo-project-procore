-- 9999ca_daily_reports_status_not_null.sql (rank 80)
-- `daily_reports.status` được tạo NULL-được (0000_naive_nick_fury.sql:154) và
-- 9999bx chỉ làm index NULL-safe, không đụng tới dòng NULL. Hệ quả đo được:
-- dòng NULL vẫn chiếm ngày, POST cùng ngày trả lại chính nó, PATCH 409 và void
-- 422 INVALID_TRANSITION (transitions.daily_report không có khoá NULL). Migration
-- này đưa cột về đúng mô hình: mọi dòng có trạng thái, mỗi ngày một báo cáo sống.

-- 1. Backfill. Dòng có dấu hiệu đã huỷ (voided_at/voided_by/void_reason) giữ là
--    CLOSED để không biến báo cáo đã huỷ thành DRAFT sửa được; còn lại là DRAFT
--    (đúng default của cột và là trạng thái route coi là sửa được). Idempotent:
--    lần chạy sau không còn dòng NULL nên UPDATE khớp 0 dòng.
UPDATE daily_reports
   SET status = CASE
         WHEN voided_at IS NOT NULL OR voided_by IS NOT NULL OR void_reason IS NOT NULL
           THEN 'CLOSED'::workflow_status
         ELSE 'DRAFT'::workflow_status
       END
 WHERE status IS NULL;

-- 2. Dedupe theo (project_id, report_date): giữ bản mới nhất (id lớn nhất), đóng
--    các bản cũ đúng như route void (daily.js): CLOSED + voided_at + void_reason,
--    không xoá dòng. 9999bx chỉ đóng rn>1 mà không set voided_at nên bản bị đóng
--    trông như báo cáo đang mở trong lịch sử. voided_by để NULL vì migration
--    không có người thao tác; route void mới có req.user.
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (
    PARTITION BY project_id, report_date
    ORDER BY id DESC
  ) AS rn
  FROM daily_reports
  WHERE status IS DISTINCT FROM 'CLOSED'
)
UPDATE daily_reports d
   SET status = 'CLOSED'::workflow_status,
       voided_at = COALESCE(d.voided_at, now()),
       void_reason = COALESCE(d.void_reason, 'Trùng ngày; đóng bản cũ để giữ một báo cáo sống mỗi ngày (9999ca)')
  FROM ranked r
 WHERE d.id = r.id AND r.rn > 1;

-- 3. Default + NOT NULL. SET DEFAULT idempotent (cột đã có default 'DRAFT' từ 0000).
ALTER TABLE daily_reports ALTER COLUMN status SET DEFAULT 'DRAFT'::workflow_status;
ALTER TABLE daily_reports ALTER COLUMN status SET NOT NULL;

-- 4. Index một phần: CLOSED không chiếm ngày. Giữ đúng dạng NULL-safe
--    `IS DISTINCT FROM 'CLOSED'` (không phải `<>`) vì ON CONFLICT của
--    db.upsert/ingest suy ra arbiter index bằng chính biểu thức đó
--    (services/ingest/daily_report.js); `<>` cho 42P10 "no unique or exclusion
--    constraint matching the ON CONFLICT specification". Sau SET NOT NULL hai
--    dạng tương đương về nghĩa, nhưng chỉ dạng này khớp được. IF NOT EXISTS nên
--    DB đã qua 9999bx giữ nguyên index, còn DB bị dựng lại index thì tạo lại.
CREATE UNIQUE INDEX IF NOT EXISTS daily_reports_project_date_uq
  ON daily_reports (project_id, report_date)
  WHERE status IS DISTINCT FROM 'CLOSED';
