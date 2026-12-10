-- T58: FK ghép `(id, tenant_id)` cho vòng workers ↔ teams.
--
-- Hai FK đơn cột cũ (`workers.team_id → teams(id)`) không biết `tenant_id`, nên
-- một worker của tenant A vẫn trỏ được vào team của tenant B (lớp kiểm ở route
-- chỉ chặn đường HTTP, không chặn SQL/import/seed). Cùng lý do với
-- `teams.lead_worker_id → workers(id)`.
--
-- ĐO TRƯỚC KHI THÊM (2026-12-10):
--   DB vận hành pmo @127.0.0.1:5433 (chỉ SELECT):
--     workers=8, teams=4
--     workers.team_id chéo tenant = 0
--     teams.lead_worker_id chéo tenant = 0
--     team_id không tồn tại = 0, lead_worker_id không tồn tại = 0
--   DB scratch do with-test-db dựng (pmo_test_<nonce>, init.js sạch):
--     workers=0, teams=0, cả bốn phép đếm = 0 (bảng rỗng)
--   ⇒ không có dòng nào bị FK mới từ chối; thêm ràng buộc là an toàn.
--
-- VÌ SAO `NO ACTION` CHỨ KHÔNG `SET NULL`:
--   `ON DELETE SET NULL` trên FK ghép đặt NULL **mọi** cột tham chiếu, nhưng
--   `tenant_id` là NOT NULL ở cả workers lẫn teams ⇒ xoá team sẽ hỏng vì cố đặt
--   tenant_id = NULL. Dùng NO ACTION, đúng bằng hành vi của FK đơn cột cũ
--   (`workers_team_id_teams_id_fk` cũng NO ACTION): xoá team còn worker tham
--   chiếu vẫn bị chặn, không đổi ngữ nghĩa xoá ngoài phạm vi việc này.
--
-- VÌ SAO DEFERRABLE INITIALLY DEFERRED:
--   workers và teams tham chiếu vòng nhau. Seed/import hợp lệ chèn team có
--   `lead_worker_id` trước khi worker tồn tại (hoặc ngược lại) trong CÙNG một
--   transaction; kiểm ngay từng câu sẽ chặn oan. Deferred chỉ kiểm lúc COMMIT.
--   Lưu ý: `ON DELETE`/`ON UPDATE` không bao giờ bị hoãn, chỉ phép kiểm bị hoãn.
--
-- Idempotent. Rank 79.

CREATE UNIQUE INDEX IF NOT EXISTS workers_id_tenant_uq ON workers (id, tenant_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS teams_id_tenant_uq ON teams (id, tenant_id);
--> statement-breakpoint
ALTER TABLE workers DROP CONSTRAINT IF EXISTS workers_team_tenant_fk;
--> statement-breakpoint
ALTER TABLE workers ADD CONSTRAINT workers_team_tenant_fk
  FOREIGN KEY (team_id, tenant_id) REFERENCES teams (id, tenant_id)
  ON DELETE NO ACTION
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE teams DROP CONSTRAINT IF EXISTS teams_lead_worker_tenant_fk;
--> statement-breakpoint
ALTER TABLE teams ADD CONSTRAINT teams_lead_worker_tenant_fk
  FOREIGN KEY (lead_worker_id, tenant_id) REFERENCES workers (id, tenant_id)
  ON DELETE NO ACTION
  DEFERRABLE INITIALLY DEFERRED;
