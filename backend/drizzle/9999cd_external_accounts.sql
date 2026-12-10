-- 9999cd_external_accounts.sql (rank 83)
-- P0-7 (đơn vị đầu): tài khoản cộng tác viên ngoài có hạn. is_external đánh
-- dấu tài khoản không phải nhân viên nội bộ (nhà thầu/TVGS vào theo dự án
-- được mời); expires_at NULL = không hạn (mọi tài khoản nội bộ hiện tại).
-- Hạn kiểm trong userForToken/rotateRefresh/issueLoginPair — hết hạn thì
-- access token cấp trước hạn chết ngay ở request kế, không chờ hết TTL.
-- Không xóa dòng user/member khi hết hạn: lịch sử duyệt bài và audit còn
-- trỏ tới, chỉ chặn xác thực.

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_external BOOLEAN NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_external_expires_idx
  ON users (tenant_id, expires_at) WHERE is_external;
