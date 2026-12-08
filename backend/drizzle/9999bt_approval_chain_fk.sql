-- Xoá chain cấu hình không được kéo theo lịch sử duyệt.
--
-- Instance đã giữ snapshot `levels` từ lúc trình, nên vẫn duyệt tiếp được khi
-- `chain_id` về NULL. FK cũ (NO ACTION) làm DELETE /api/approval-chains/:id
-- trả 500 (23503) ngay khi đã có instance tham chiếu.
ALTER TABLE approval_instances DROP CONSTRAINT IF EXISTS approval_instances_chain_id_fkey;
--> statement-breakpoint
ALTER TABLE approval_instances ADD CONSTRAINT approval_instances_chain_id_fkey
  FOREIGN KEY (chain_id) REFERENCES approval_chains(id) ON DELETE SET NULL;
