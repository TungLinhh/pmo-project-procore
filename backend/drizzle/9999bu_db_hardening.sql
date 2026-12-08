-- Đợt 8 (33+34): index thiếu + tách RLS site_holidays theo lệnh.
--
-- 33. audit_log bị Seq Scan khi lọc tenant + sắp created_at (đo: 33.334 dòng
--     bị lọc, 4,5 s owner / 10,2 s app). Các bảng con báo cáo ngày cũng thiếu
--     index trên FK daily_report_id (đo: 19.800 dòng bị lọc, 1,36 s).
-- 34. site_holidays trước đây chỉ có MỘT policy cho mọi lệnh: USING cho phép
--     đọc dòng global nên DELETE dùng luôn USING đó → tenant xoá được lịch
--     global (đo: DELETE 20), và UPDATE chiếm được dòng global (đo: UPDATE 20).
--     Tách SELECT / INSERT / UPDATE / DELETE: chỉ SELECT thấy dòng global;
--     ghi chỉ trên dòng của chính tenant. Dòng global do seed quản lý.
--
-- Idempotent. Rank 74.

-- 33. Index
CREATE INDEX IF NOT EXISTS audit_log_tenant_created_idx
  ON audit_log (tenant_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_acceptance_report_idx
  ON daily_acceptance (daily_report_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_infos_report_idx
  ON daily_infos (daily_report_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_materials_report_idx
  ON daily_materials (daily_report_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_recommendations_report_idx
  ON daily_recommendations (daily_report_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_safety_report_idx
  ON daily_safety (daily_report_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS daily_work_items_report_idx
  ON daily_work_items (daily_report_id);
--> statement-breakpoint

-- 34. RLS site_holidays: đọc thấy global, ghi chỉ dòng của mình.
DROP POLICY IF EXISTS site_holidays_tenant_isolation ON site_holidays;
--> statement-breakpoint
DROP POLICY IF EXISTS site_holidays_read ON site_holidays;
--> statement-breakpoint
DROP POLICY IF EXISTS site_holidays_insert ON site_holidays;
--> statement-breakpoint
DROP POLICY IF EXISTS site_holidays_update ON site_holidays;
--> statement-breakpoint
DROP POLICY IF EXISTS site_holidays_delete ON site_holidays;
--> statement-breakpoint
CREATE POLICY site_holidays_read ON site_holidays FOR SELECT
  USING (app_tenant_unset() OR tenant_id IS NULL OR tenant_id = app_current_tenant());
--> statement-breakpoint
CREATE POLICY site_holidays_insert ON site_holidays FOR INSERT
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());
--> statement-breakpoint
CREATE POLICY site_holidays_update ON site_holidays FOR UPDATE
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());
--> statement-breakpoint
CREATE POLICY site_holidays_delete ON site_holidays FOR DELETE
  USING (app_tenant_unset() OR tenant_id = app_current_tenant());
