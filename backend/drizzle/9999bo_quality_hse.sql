-- QA/QC & AT/VS: danh mục kiểm tra, NCR (không phù hợp) và sự cố an toàn.
--
-- Mở rộng `qa_inspections` (9999ac) bằng các bảng con thay vì nhồi cột:
--   qa_inspection_items  — từng yêu cầu kiểm tra + kết quả PASS/FAIL/NA
--   ncrs                 — phiếu không phù hợp, sinh từ nghiệm thu FAIL
--     ncr_actions        — hành động khắc phục, có người chịu trách nhiệm/hạn
--   hse_incidents        — sự cố AT/VS: tai nạn, near-miss, thiệt hại, môi trường
--     hse_actions        — hành động khắc phục/phòng ngừa
--
-- Bất biến:
--   - Mã NCR/sự cố unique trong dự án.
--   - Dòng con phải cùng tenant với chứng từ cha (trigger).
--   - Không đóng NCR/sự cố khi chưa có nguyên nhân gốc và ít nhất một hành
--     động đã xong (route kiểm; DB chỉ giữ CHECK trạng thái).
--   - Xoá mềm bằng VOID, không xoá lịch sử.

CREATE TABLE qa_inspection_items (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  inspection_id integer NOT NULL REFERENCES qa_inspections(id) ON DELETE CASCADE,
  seq integer NOT NULL DEFAULT 0,
  requirement_vi text NOT NULL,
  result text NOT NULL DEFAULT 'PENDING' CHECK (result IN ('PENDING','PASS','FAIL','NA')),
  note text,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (inspection_id, seq)
);
CREATE INDEX qa_inspection_items_inspection ON qa_inspection_items (inspection_id, seq);

CREATE TABLE ncrs (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  zone_id integer REFERENCES zones(id),
  inspection_id integer REFERENCES qa_inspections(id),
  code varchar(100) NOT NULL,
  title_vi text NOT NULL,
  description text,
  severity text NOT NULL DEFAULT 'MINOR' CHECK (severity IN ('MINOR','MAJOR','CRITICAL')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACTION','VERIFY','CLOSED','VOID')),
  raised_on date NOT NULL DEFAULT CURRENT_DATE,
  due_date date,
  owner_id integer REFERENCES users(id),
  root_cause text,
  raised_by integer REFERENCES users(id),
  closed_at timestamptz,
  closed_by integer REFERENCES users(id),
  void_reason text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE INDEX ncrs_project_status ON ncrs (tenant_id, project_id, status, due_date, id DESC);
CREATE INDEX ncrs_inspection ON ncrs (inspection_id) WHERE inspection_id IS NOT NULL;
CREATE INDEX ncrs_zone ON ncrs (zone_id) WHERE zone_id IS NOT NULL;

CREATE TABLE ncr_actions (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  ncr_id integer NOT NULL REFERENCES ncrs(id) ON DELETE CASCADE,
  seq integer NOT NULL DEFAULT 0,
  action_vi text NOT NULL,
  responsible text,
  due_date date,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DONE')),
  completed_at timestamptz,
  note text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ncr_id, seq)
);
CREATE INDEX ncr_actions_ncr ON ncr_actions (ncr_id, seq);

CREATE TABLE hse_incidents (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  zone_id integer REFERENCES zones(id),
  code varchar(100) NOT NULL,
  title_vi text NOT NULL,
  incident_type text NOT NULL DEFAULT 'NEAR_MISS'
    CHECK (incident_type IN ('INJURY','NEAR_MISS','PROPERTY_DAMAGE','ENVIRONMENT','OTHER')),
  severity text NOT NULL DEFAULT 'LOW' CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  status text NOT NULL DEFAULT 'REPORTED' CHECK (status IN ('REPORTED','INVESTIGATING','ACTION','CLOSED','VOID')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  location text,
  description text,
  immediate_action text,
  lost_days integer NOT NULL DEFAULT 0 CHECK (lost_days >= 0),
  investigator text,
  root_cause text,
  reported_by integer REFERENCES users(id),
  closed_at timestamptz,
  closed_by integer REFERENCES users(id),
  void_reason text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE INDEX hse_incidents_project_status ON hse_incidents (tenant_id, project_id, status, occurred_at DESC, id DESC);
CREATE INDEX hse_incidents_zone ON hse_incidents (zone_id) WHERE zone_id IS NOT NULL;

CREATE TABLE hse_actions (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  incident_id integer NOT NULL REFERENCES hse_incidents(id) ON DELETE CASCADE,
  seq integer NOT NULL DEFAULT 0,
  action_vi text NOT NULL,
  responsible text,
  due_date date,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DONE')),
  completed_at timestamptz,
  note text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (incident_id, seq)
);
CREATE INDEX hse_actions_incident ON hse_actions (incident_id, seq);

-- RLS theo cùng mẫu `app_tenant_unset() OR tenant_id = app_current_tenant()`.
ALTER TABLE qa_inspection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE qa_inspection_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON qa_inspection_items
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE ncrs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ncrs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON ncrs
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE ncr_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ncr_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON ncr_actions
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE hse_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE hse_incidents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON hse_incidents
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE hse_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hse_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON hse_actions
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

-- Chặn dòng con lệch tenant với chứng từ cha.
CREATE FUNCTION quality_inspection_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM qa_inspections WHERE id = NEW.inspection_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'inspection item does not match its header tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON qa_inspection_items
  FOR EACH ROW EXECUTE FUNCTION quality_inspection_item_guard();

CREATE FUNCTION quality_ncr_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM ncrs WHERE id = NEW.ncr_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'NCR action does not match its header tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON ncr_actions
  FOR EACH ROW EXECUTE FUNCTION quality_ncr_action_guard();

CREATE FUNCTION quality_hse_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM hse_incidents WHERE id = NEW.incident_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'HSE action does not match its header tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON hse_actions
  FOR EACH ROW EXECUTE FUNCTION quality_hse_action_guard();

-- NCR phải thuộc đúng dự án của nghiệm thu được liên kết.
CREATE FUNCTION quality_ncr_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p integer;
BEGIN
  IF NEW.inspection_id IS NOT NULL THEN
    SELECT project_id INTO p FROM qa_inspections WHERE id = NEW.inspection_id;
    IF p IS NULL OR p <> NEW.project_id THEN
      RAISE EXCEPTION 'NCR inspection does not belong to the NCR project';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_guard BEFORE INSERT OR UPDATE ON ncrs
  FOR EACH ROW EXECUTE FUNCTION quality_ncr_project_guard();

CREATE FUNCTION quality_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON qa_inspection_items FOR EACH ROW EXECUTE FUNCTION quality_touch();
CREATE TRIGGER touch BEFORE UPDATE ON ncrs FOR EACH ROW EXECUTE FUNCTION quality_touch();
CREATE TRIGGER touch BEFORE UPDATE ON ncr_actions FOR EACH ROW EXECUTE FUNCTION quality_touch();
CREATE TRIGGER touch BEFORE UPDATE ON hse_incidents FOR EACH ROW EXECUTE FUNCTION quality_touch();
CREATE TRIGGER touch BEFORE UPDATE ON hse_actions FOR EACH ROW EXECUTE FUNCTION quality_touch();

GRANT SELECT, INSERT, UPDATE, DELETE ON qa_inspection_items, ncrs, ncr_actions,
  hse_incidents, hse_actions TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE qa_inspection_items_id_seq, ncrs_id_seq,
  ncr_actions_id_seq, hse_incidents_id_seq, hse_actions_id_seq TO pmo_app;
GRANT SELECT ON qa_inspection_items, ncrs, ncr_actions, hse_incidents, hse_actions TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
