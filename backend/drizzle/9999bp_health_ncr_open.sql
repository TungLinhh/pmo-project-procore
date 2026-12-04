-- Mở rộng metric sức khoẻ cho NCR đang mở.
--
-- Pha 4 thêm bảng `ncrs`; nhưng `health_thresholds` có CHECK chỉ cho 4 metric cũ,
-- nên không thể cấu hình đèn cho NCR. NCR đang mở là tín hiệu chất lượng thật,
-- không phải proxy: đếm dòng OPEN/ACTION/VERIFY của dự án.
--
-- Chỉ nới CHECK, không thêm dòng dữ liệu: ngưỡng mặc định nằm trong
-- `lib/health.js` (1 vàng, 5 đỏ) và chỉ ghi vào bảng khi người dùng đổi.

ALTER TABLE health_thresholds
  DROP CONSTRAINT IF EXISTS health_thresholds_metric_check;

ALTER TABLE health_thresholds
  ADD CONSTRAINT health_thresholds_metric_check
  CHECK (metric IN ('overdue_items', 'approval_pct', 'payment_overdue', 'material_delayed', 'ncr_open'));
