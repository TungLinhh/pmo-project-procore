-- Payment idempotency khoá theo project thay vì toàn cục (B16).
-- payments_idem_uq UNIQUE(idempotency_key) là unique TOÀN CỤC: hai tenant dùng
-- cùng một key (key do client sinh, ví dụ UUID theo tab) thì tenant B bị 409 dù
-- payment đó là của chính họ. Mỗi payment luôn có project_id (NOT NULL), và mỗi
-- project thuộc ĐÚNG một tenant (projects.tenant_id) ⇒ UNIQUE(project_id,
-- idempotency_key) vừa đủ chặn chéo tenant, vừa cho replay trong cùng tenant.
-- Không thêm cột tenant_id vào payments: đó sẽ là dữ liệu dẫn xuất nhân bản, và
-- AGENTS.md đã chốt không thêm composite FK/unique (id, tenant_id) kiểu đó (FIX-A).
-- Dữ liệu hiện có không thể vi phạm index mới: index cũ toàn cục mạnh hơn
-- (unique trên một cột ⇒ unique trên mọi tập con chứa nó), nên đây là nới rộng.
-- Idempotent: cả hai câu IF EXISTS/IF NOT EXISTS. Chạy trong một implicit
-- transaction của db.exec nên drop+create không để lại trạng thái nửa vời.
DROP INDEX IF EXISTS payments_idem_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS payments_idem_project_uq
  ON payments (project_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
