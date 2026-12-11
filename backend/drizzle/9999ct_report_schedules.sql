-- 9999ct_report_schedules.sql (rank 99)
-- Lịch snapshot điều hành: mỗi dự án một lịch (weekday ISO 1=T2..7=CN, hour
-- theo giờ VN) để job chụp snapshot project_history và thông báo người tạo.
-- Snapshot là bản ghi trạng thái tại thời điểm chạy — màn hình sống vẫn là
-- nguồn chính, lịch chỉ giúp phát hành đúng nhịp cho lãnh đạo.

CREATE TABLE report_schedules (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  hour integer NOT NULL DEFAULT 8 CHECK (hour BETWEEN 0 AND 23),
  enabled boolean NOT NULL DEFAULT true,
  last_sent_date date,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, project_id)
);
CREATE INDEX report_schedules_due_idx ON report_schedules (enabled, weekday, hour) WHERE enabled;
--> statement-breakpoint
ALTER TABLE report_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON report_schedules
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());
--> statement-breakpoint
CREATE FUNCTION report_schedule_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'report schedule project does not match its tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON report_schedules
  FOR EACH ROW EXECUTE FUNCTION report_schedule_project_guard();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON report_schedules TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE report_schedules_id_seq TO pmo_app;
GRANT SELECT ON report_schedules TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
