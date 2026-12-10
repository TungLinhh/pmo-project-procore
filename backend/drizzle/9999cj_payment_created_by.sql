-- 9999cj_payment_created_by.sql (rank 89)
-- Bốn mắt trên chuỗi tiền (audit M5): ghi người tạo payment_request để
-- route duyệt chặn người tạo tự duyệt (admin/CEO miễn trừ như các module
-- khác). Dòng cũ giữ NULL = không áp bốn mắt hồi tố — về 0 sau một vòng đời
-- PR tự nhiên.

ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS created_by integer REFERENCES users(id);
