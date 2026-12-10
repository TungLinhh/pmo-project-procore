-- 9999cg_evm_period_close.sql (rank 86)
-- P0-5 (đơn vị đầu): EVM chuẩn + khoá kỳ.
--   schedule_baselines.baseline_type — tầng baseline (CONTRACT mặc định giữ
--     hành vi cũ "1 current/dự án" của restore; các type khác là nhãn cho
--     đợt snapshot sau, không đổi semantics is_current ở lát này).
--   project_period_closes — snapshot PV/EV/AC tại thời điểm đóng kỳ; kỳ đã
--     đóng trả snapshot đã lưu, không tính lại dù dữ liệu nguồn đổi sau đó.
-- AC là tiền đã chi (paid_amount) — gắn nhãn ac_basis ở tầng ứng dụng;
-- đây không phải chi phí phát sinh (không có cost ledger nối khối lượng).

ALTER TABLE schedule_baselines
  ADD COLUMN IF NOT EXISTS baseline_type text NOT NULL DEFAULT 'CONTRACT'
    CHECK (baseline_type IN ('CONTRACT','REBASELINE','WHATIF','CUSTOMER_SIGNOFF'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS schedule_baselines_project_type
  ON schedule_baselines (project_id, baseline_type, version DESC);
--> statement-breakpoint
CREATE TABLE project_period_closes (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  period_end date NOT NULL,
  baseline_id integer REFERENCES schedule_baselines(id),
  pv numeric(18,2),
  ev numeric(18,2),
  ac numeric(18,2),
  bac numeric(18,2),
  cpi numeric(18,6),
  spi numeric(18,6),
  formula_version text NOT NULL DEFAULT 'evm-v1',
  closed_by integer REFERENCES users(id),
  closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, period_end)
);
CREATE INDEX project_period_closes_project
  ON project_period_closes (tenant_id, project_id, period_end DESC);
--> statement-breakpoint
ALTER TABLE project_period_closes ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_period_closes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON project_period_closes
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());
--> statement-breakpoint
CREATE FUNCTION evm_close_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'period close project does not match its tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON project_period_closes
  FOR EACH ROW EXECUTE FUNCTION evm_close_project_guard();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON project_period_closes TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE project_period_closes_id_seq TO pmo_app;
GRANT SELECT ON project_period_closes TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
