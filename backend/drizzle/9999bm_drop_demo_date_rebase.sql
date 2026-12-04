-- Bảng ghim ngày của dữ liệu demo không còn lý do tồn tại: script dời ngày đã
-- bị xoá cùng toàn bộ seed/demo, và sản phẩm không có dữ liệu mẫu. Giữ bảng lại
-- chỉ khiến người đọc tưởng vẫn còn chế độ demo và khiến `pg_dump`/grant phải
-- quan tâm một bảng không ai ghi.
--
-- `IF EXISTS` để DB cũ (đã chạy 9999av) và DB mới đều hội tụ về cùng schema.
DROP TABLE IF EXISTS demo_date_rebase;
