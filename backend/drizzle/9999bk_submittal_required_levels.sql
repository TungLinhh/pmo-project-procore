-- Số cấp duyệt tối thiểu của một submittal. Mặc định 1 để hệ thống dùng được
-- ngay; dự án nhiều cấp đặt 2..N mà không phải sửa schema.
ALTER TABLE submittals
  ADD COLUMN IF NOT EXISTS required_levels integer NOT NULL DEFAULT 1
  CHECK (required_levels >= 1);
