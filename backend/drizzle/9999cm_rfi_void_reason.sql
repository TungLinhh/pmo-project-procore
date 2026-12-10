-- 9999cm_rfi_void_reason.sql (rank 91)
-- Lý do huỷ RFI phải được lưu (trước đây UI thu lý do nhưng backend bỏ qua,
-- người dùng tưởng đã ghi). VOID theo transitions rfi; route bắt buộc
-- reason khi chuyển VOID như correspondence.

ALTER TABLE rfis ADD COLUMN IF NOT EXISTS void_reason text;
