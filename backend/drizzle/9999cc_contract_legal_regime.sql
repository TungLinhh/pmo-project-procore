-- 9999cc_contract_legal_regime.sql (rank 82)
-- P0-1 schema (phần cột) + P0-2 đồng hồ nghĩa vụ hợp đồng: chạy hai bộ luật
-- song song theo mốc 01/7/2026 (NĐ 207/210/217-2026 có hiệu lực). Hợp đồng ký
-- trước mốc vẫn theo luật cũ, ký từ mốc theo luật mới — hệ thống không được
-- áp một bộ luật cho mọi hợp đồng. Cột là dữ liệu nên thêm được ngay cả khi
-- bộ mẫu biểu (legal_templates) đang chờ rà soát luật sư (D3=b).
--
-- Backfill suy từ ngày ký / ngày tạo: trước 01/7/2026 -> pre_2026_07, còn lại
-- (kể cả chưa có ngày ký) -> post_2026_07, cũng là DEFAULT khi tạo mới.

ALTER TABLE contracts
  ADD COLUMN IF NOT EXISTS legal_regime VARCHAR(20) NOT NULL DEFAULT 'post_2026_07'
    CHECK (legal_regime IN ('pre_2026_07', 'post_2026_07'));
--> statement-breakpoint
UPDATE contracts
   SET legal_regime = CASE
         WHEN signed_date IS NOT NULL AND signed_date < DATE '2026-07-01' THEN 'pre_2026_07'
         ELSE 'post_2026_07'
       END
 WHERE legal_regime IS DISTINCT FROM CASE
         WHEN signed_date IS NOT NULL AND signed_date < DATE '2026-07-01' THEN 'pre_2026_07'
         ELSE 'post_2026_07'
       END;
--> statement-breakpoint
-- projects.legal_regime: chế độ mặc định của dự án. Hợp đồng vẫn là nơi áp
-- dụng khi tính hạn (hợp đồng trong cùng dự án có thể rơi hai phía mốc).
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS legal_regime VARCHAR(20) NOT NULL DEFAULT 'post_2026_07'
    CHECK (legal_regime IN ('pre_2026_07', 'post_2026_07'));
--> statement-breakpoint
UPDATE projects
   SET legal_regime = CASE
         WHEN created_at IS NOT NULL AND created_at < TIMESTAMP '2026-07-01 00:00:00' THEN 'pre_2026_07'
         ELSE 'post_2026_07'
       END
 WHERE legal_regime IS DISTINCT FROM CASE
         WHEN created_at IS NOT NULL AND created_at < TIMESTAMP '2026-07-01 00:00:00' THEN 'pre_2026_07'
         ELSE 'post_2026_07'
       END;
--> statement-breakpoint
-- Mốc neo đồng hồ thanh toán được chụp lúc tạo payment request (NULL = dòng
-- cũ hoặc chế độ pre giữ hạn nhập tay). Chỉ dòng tạo mới qua route mới có
-- giá trị — không hồi tố tính lại hạn của dòng cũ.
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS due_basis_date DATE;
