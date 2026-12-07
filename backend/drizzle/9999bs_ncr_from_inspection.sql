-- NCR tự sinh từ nghiệm thu FAILED (BACKLOG B1).
--
-- Mỗi nghiệm thu chỉ được có một NCR "còn sống". VOID bị loại khỏi index để
-- huỷ phiếu rồi lập lại vẫn được; CLOSED vẫn tính (đã có NCR thì không nhân đôi).
--
-- Index là lưới an toàn cuối cho race giữa hai PATCH đồng thời, không thay cho
-- kiểm tra trong route. Trước khi tạo, đếm dữ liệu cũ: nếu dự án thật đã có hai
-- NCR cho một nghiệm thu thì CREATE INDEX sẽ hỏng giữa migration với thông báo
-- khó hiểu. Ở đây báo rõ inspection nào và bao nhiêu dòng, KHÔNG tự xoá.
DO $$
DECLARE
  dup RECORD;
BEGIN
  SELECT inspection_id, count(*)::int AS n
    INTO dup
    FROM ncrs
   WHERE inspection_id IS NOT NULL
     AND status <> 'VOID'
   GROUP BY inspection_id
  HAVING count(*) > 1
   ORDER BY count(*) DESC, inspection_id
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'ncrs_inspection_auto_uq: inspection_id % có % NCR (không VOID) — dọn bớt trước khi migrate',
      dup.inspection_id, dup.n;
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ncrs_inspection_auto_uq
  ON ncrs (inspection_id)
  WHERE inspection_id IS NOT NULL AND status <> 'VOID';
