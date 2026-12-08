-- TVGS escalation cho `submittals` v2.
--
-- Vì sao: cron `routes/jobs.js:runTvgsEscalation` chỉ đọc `material_submittals`
-- (bảng legacy) nên dự án đã chuyển sang `submittals` v2 không bao giờ được
-- escalate. v2 không có cột hạn TVGS riêng: hạn tương đương là mốc 3 ngày kể
-- từ lúc trình (`COALESCE(submitted_at, created_at)`), đúng quy tắc hàng chờ
-- "Cần xử lý" (`lib/attention.js`). Chỉ cần lưu `escalated_at` để chạy lại
-- trong cùng ngày không sinh trùng thông báo.
ALTER TABLE submittals ADD COLUMN IF NOT EXISTS escalated_at timestamptz;
CREATE INDEX IF NOT EXISTS submittals_escalated_at_idx
  ON submittals (escalated_at) WHERE escalated_at IS NOT NULL;
