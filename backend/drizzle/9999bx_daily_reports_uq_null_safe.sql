-- `daily_reports.status` là cột NULL-được (information_schema:
-- is_nullable=YES, default 'DRAFT'). Vì vậy `status <> 'CLOSED'` trả NULL cho
-- dòng status NULL: dòng đó không khớp partial unique index cũ nên có thể bị
-- nhân bản cho cùng (project_id, report_date), và ON CONFLICT cũng không bao
-- giờ khớp nó.
--
-- Index NULL-safe: `IS DISTINCT FROM 'CLOSED'` đúng cho cả NULL (NULL là khác
-- CLOSED ⇒ dòng NULL vẫn chiếm ngày). Code dùng đúng predicate này ở
-- conflictWhere của db.upsert và ở các truy vấn tìm báo cáo còn sống.
--
-- Trước khi tạo index, đóng các dòng trùng còn sống (chỉ sinh ra được từ lỗ
-- index cũ): giữ dòng có status thật, mới nhất; đóng các dòng còn lại kèm lý
-- do. Không xoá dòng con nào.
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (
    PARTITION BY project_id, report_date
    ORDER BY (status IS NOT NULL) DESC, id DESC
  ) AS rn
  FROM daily_reports
  WHERE status IS DISTINCT FROM 'CLOSED'
)
UPDATE daily_reports d
   SET status = 'CLOSED',
       void_reason = COALESCE(d.void_reason, 'Trùng ngày do status NULL trước 9999bx; đóng bản cũ để tạo unique index NULL-safe')
  FROM ranked r
 WHERE d.id = r.id AND r.rn > 1;

DROP INDEX IF EXISTS daily_reports_project_date_uq;
CREATE UNIQUE INDEX daily_reports_project_date_uq
  ON daily_reports (project_id, report_date)
  WHERE status IS DISTINCT FROM 'CLOSED';
