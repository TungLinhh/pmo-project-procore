-- Thi công: BOQ, hoạt động và bản ghi khối lượng — thay mô hình dẹt
-- `construction_schedule_items.progress_pct` (số % tự khai).
--
-- Quy tắc vàng của thiết kế: **tiến độ = khối lượng đã VERIFIED**, không phải
-- phần trăm ai đó gõ vào. Vì vậy khối lượng nằm ở bảng riêng, có người nhập,
-- người duyệt, ngày và trạng thái; bảng BOQ chỉ giữ khối lượng hợp đồng + đơn giá.
--
-- Quan hệ:
--   boq_items 1─n activities
--   boq_items 1─n progress_entries n─1 activities (tùy chọn)
--
-- Bất biến:
--   - `(project_id, code)` unique trên BOQ và hoạt động.
--   - `progress_entries.qty > 0`; dòng đã VERIFIED không sửa nội dung, chỉ VOID.
--   - progress entry và activity phải cùng dự án với BOQ item (trigger).

CREATE TABLE boq_items (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  wbs_id integer REFERENCES wbs(id),
  code varchar(100) NOT NULL,
  description_vi text,
  unit varchar(20),
  contract_qty numeric(18,4) CHECK (contract_qty >= 0),
  unit_rate numeric(18,2) CHECK (unit_rate >= 0),
  note text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE INDEX boq_items_project ON boq_items (tenant_id, project_id, id);

CREATE TABLE activities (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  boq_item_id integer REFERENCES boq_items(id) ON DELETE SET NULL,
  zone_id integer REFERENCES zones(id),
  code varchar(100) NOT NULL,
  name_vi text,
  planned_start date,
  planned_end date,
  duration_days integer CHECK (duration_days > 0),
  status text NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED','IN_PROGRESS','DONE','SUSPENDED')),
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code),
  CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start)
);
CREATE INDEX activities_project_zone ON activities (tenant_id, project_id, zone_id);
CREATE INDEX activities_boq ON activities (boq_item_id) WHERE boq_item_id IS NOT NULL;

CREATE TABLE progress_entries (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  boq_item_id integer NOT NULL REFERENCES boq_items(id),
  activity_id integer REFERENCES activities(id) ON DELETE SET NULL,
  entry_date date NOT NULL,
  qty numeric(18,4) NOT NULL CHECK (qty > 0),
  note text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','VERIFIED','REJECTED','VOIDED')),
  submitted_by integer REFERENCES users(id),
  submitted_at timestamptz,
  verified_by integer REFERENCES users(id),
  verified_at timestamptz,
  rejected_by integer REFERENCES users(id),
  rejected_at timestamptz,
  rejection_reason text,
  voided_by integer REFERENCES users(id),
  voided_at timestamptz,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX progress_entries_project_status ON progress_entries (tenant_id, project_id, status, entry_date DESC, id DESC);
CREATE INDEX progress_entries_boq ON progress_entries (boq_item_id, status);
CREATE INDEX progress_entries_activity ON progress_entries (activity_id) WHERE activity_id IS NOT NULL;

-- RLS theo cùng mẫu `app_tenant_unset() OR tenant_id = app_current_tenant()`.
ALTER TABLE boq_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE boq_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON boq_items
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE activities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON activities
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE progress_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE progress_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON progress_entries
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

-- Chặn liên kết chéo dự án/tenant giữa BOQ, hoạt động và bản ghi khối lượng.
CREATE FUNCTION progress_activity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE boq_project integer; boq_tenant integer; act_project integer; act_boq integer;
BEGIN
  SELECT project_id, tenant_id INTO boq_project, boq_tenant FROM boq_items WHERE id = NEW.boq_item_id;
  IF boq_project IS NULL
     OR boq_project <> NEW.project_id
     OR boq_tenant <> NEW.tenant_id
     OR (NOT app_tenant_unset() AND boq_tenant <> app_current_tenant()) THEN
    RAISE EXCEPTION 'BOQ item does not belong to this project/tenant';
  END IF;
  IF NEW.activity_id IS NOT NULL THEN
    SELECT project_id, boq_item_id INTO act_project, act_boq FROM activities WHERE id = NEW.activity_id;
    IF act_project IS NULL OR act_project <> NEW.project_id
       OR (act_boq IS NOT NULL AND act_boq <> NEW.boq_item_id) THEN
      RAISE EXCEPTION 'Activity does not belong to this project/BOQ item';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_guard BEFORE INSERT OR UPDATE ON progress_entries
  FOR EACH ROW EXECUTE FUNCTION progress_activity_guard();

CREATE FUNCTION activities_boq_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE boq_project integer; boq_tenant integer;
BEGIN
  IF NEW.boq_item_id IS NULL THEN RETURN NEW; END IF;
  SELECT project_id, tenant_id INTO boq_project, boq_tenant FROM boq_items WHERE id = NEW.boq_item_id;
  IF boq_project IS NULL OR boq_project <> NEW.project_id OR boq_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'BOQ item does not belong to this project/tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER boq_guard BEFORE INSERT OR UPDATE ON activities
  FOR EACH ROW EXECUTE FUNCTION activities_boq_guard();

-- updated_at theo cùng kiểu trigger đang dùng trong repo.
CREATE FUNCTION boq_items_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON boq_items FOR EACH ROW EXECUTE FUNCTION boq_items_touch();

CREATE FUNCTION activities_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON activities FOR EACH ROW EXECUTE FUNCTION activities_touch();

CREATE FUNCTION progress_entries_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON progress_entries FOR EACH ROW EXECUTE FUNCTION progress_entries_touch();

GRANT SELECT, INSERT, UPDATE, DELETE ON boq_items TO pmo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON activities TO pmo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON progress_entries TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE boq_items_id_seq TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE activities_id_seq TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE progress_entries_id_seq TO pmo_app;
GRANT SELECT ON boq_items, activities, progress_entries TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
