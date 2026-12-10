-- 9999co_baseline_items_v2.sql (rank 94)
-- Baseline lịch cho dự án v2: snapshot schedule_baseline_items trước đây
-- khoá cứng schedule_item_id -> construction_schedule_items (legacy), nên
-- planner/pillar-sim chỉ chạy được trên bảng legacy dù thi hành đã đọc
-- activities. Nới FK đó và ghi rõ nguồn của từng dòng snapshot
-- ('legacy' | 'v2' — id khi source='v2' là activities.id). Dòng cũ giữ
-- nguyên ý nghĩa legacy nhờ DEFAULT.

ALTER TABLE schedule_baseline_items DROP CONSTRAINT IF EXISTS schedule_baseline_items_schedule_item_id_fkey;
--> statement-breakpoint
ALTER TABLE schedule_baseline_items ADD COLUMN IF NOT EXISTS item_source text NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
ALTER TABLE schedule_baseline_items ADD CONSTRAINT schedule_baseline_items_source_ck CHECK (item_source IN ('legacy', 'v2'));
