-- 9999cn_contract_end_date.sql (rank 93)
-- Đồng hồ hạn hợp đồng (attention nhóm mới): contracts chưa có ngày kết
-- thúc nên không cảnh báo được hợp đồng sắp hết hạn bằng chứng bảo lãnh /
-- nghĩa vụ còn treo. Cột này nhập tay qua API tạo/sửa hợp đồng; NULL =
-- chưa khai, nhóm cảnh báo bỏ qua.

ALTER TABLE contracts ADD COLUMN IF NOT EXISTS end_date DATE;
