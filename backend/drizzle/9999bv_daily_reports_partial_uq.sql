-- Báo cáo ngày đã huỷ (CLOSED) không còn đại diện cho ngày đó.
--
-- `daily_reports_project_date_uq` là unique toàn phần trên
-- (project_id, report_date) nên sau khi huỷ một báo cáo, ngày đó bị khoá vĩnh
-- viễn: POST /api/projects/:id/daily-reports trả lại đúng bản CLOSED và không
-- có cách nào nhập bản mới. Quy trình đã chốt là "sai thì huỷ báo cáo (CLOSED +
-- lý do) rồi nhập bản mới" (routes/daily.js) — unique toàn phần làm quy trình
-- đó bất khả thi trong cùng ngày.
--
-- Bản CLOSED được giữ lại làm lịch sử; chỉ bản còn sống mới chiếm ngày.
DROP INDEX IF EXISTS daily_reports_project_date_uq;
CREATE UNIQUE INDEX daily_reports_project_date_uq
  ON daily_reports (project_id, report_date)
  WHERE status <> 'CLOSED';
