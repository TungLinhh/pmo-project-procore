-- 9999cq_zone_polygon.sql (rank 96)
-- Hình học mặt bằng theo khu vực: mảng toạ độ cục bộ {x,y} trong 0..100
-- trên mặt bằng hiện trường. NULL = chưa khai hình học (UI xếp ô dự phòng).

ALTER TABLE zones ADD COLUMN IF NOT EXISTS polygon jsonb;
--> statement-breakpoint
ALTER TABLE zones ADD CONSTRAINT zones_polygon_ck CHECK (
  polygon IS NULL
  OR (CASE WHEN jsonb_typeof(polygon) = 'array'
           THEN jsonb_array_length(polygon) >= 3
           ELSE false END)
);
