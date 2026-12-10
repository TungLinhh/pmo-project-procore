-- 9999cl_advance_cap.sql (rank 91)
-- P0-2 đơn vị 2: phân loại payment_requests + trần tạm ứng theo legal_regime.
-- kind: PROGRESS (đợt thanh toán thường, mặc định cho mọi dòng cũ/chưa khai),
-- ADVANCE (tạm ứng — tổng amount+retention của các PR ADVANCE còn hiệu lực
-- trên một hợp đồng bị chặn ở 30% giá trị hợp đồng với hợp đồng hậu-01/7/2026,
-- 50% với hợp đồng tiền-mốc; xem route tạo PR trong routes/payment.js),
-- RETENTION_RELEASE (giải phóng bảo lưu — cột tồn tại để ngữ nghĩa đầy đủ,
-- nhưng route tạo PR từ chối kind này: release đi qua
-- POST /payment-requests/:id/retention/release sau khi PAID, tránh đếm trùng).
-- Chỉ thêm cột vào bảng sẵn có: không bảng mới nên không thêm RLS/GRANT.

ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'PROGRESS'
  CHECK (kind IN ('PROGRESS', 'ADVANCE', 'RETENTION_RELEASE'));
