-- Submittal v2 — entity thật thay cho cột dẹt `shop_drawings.bql_l1..l5`.
--
-- Vì sao: mỗi bản vẽ cũ chỉ chứa được 5 cấp duyệt và một trạng thái; không có
-- bảng revision/review/transmittal nên không biểu diễn được vòng đời thật:
-- trình → nội bộ → TVGS → từ chối → bản sửa → duyệt → IFC → as-built.
--
-- Quan hệ:
--   submittals 1─n submittal_revisions 1─n submittal_reviews
--   submittals 1─n submittal_transmittals
--
-- Bất biến:
--   - `submittals.current_revision_no` = số bản sửa mới nhất (0 = chưa có).
--   - `(submittal_id, revision_no)` unique: một chuỗi tuyến tính, không nhánh.
--   - `(revision_id, level)` unique: mỗi cấp duyệt một dòng.
--   - Bản sửa đã có review thì không sửa nội dung; sửa bằng bản sửa mới.

CREATE TABLE submittals (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  zone_id integer REFERENCES zones(id),
  work_item_id integer REFERENCES work_items(id),
  type text NOT NULL CHECK (type IN (
    'SHOP_DRAWING','MATERIAL','METHOD_STATEMENT','RFI','SAMPLE','MOCKUP','AS_BUILT'
  )),
  code varchar(100) NOT NULL,
  title_vi text,
  title_en text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT','INTERNAL_REVIEW','SUBMITTED','REVIEWING',
    'APPROVED','APPROVED_WITH_COMMENTS','REJECTED','IFC','AS_BUILT','VOID'
  )),
  current_revision_no integer NOT NULL DEFAULT 0,
  submitted_at timestamptz,
  approved_at timestamptz,
  ifc_at timestamptz,
  as_built_at timestamptz,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE INDEX submittals_project_status ON submittals (tenant_id, project_id, status, id DESC);
CREATE INDEX submittals_work_item ON submittals (work_item_id) WHERE work_item_id IS NOT NULL;

CREATE TABLE submittal_revisions (
  id serial PRIMARY KEY,
  submittal_id integer NOT NULL REFERENCES submittals(id) ON DELETE CASCADE,
  revision_no integer NOT NULL CHECK (revision_no >= 1),
  files jsonb NOT NULL DEFAULT '[]'::jsonb,
  note text,
  submitted_at timestamptz,
  submitted_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submittal_id, revision_no)
);

CREATE TABLE submittal_reviews (
  id serial PRIMARY KEY,
  revision_id integer NOT NULL REFERENCES submittal_revisions(id) ON DELETE CASCADE,
  level integer NOT NULL CHECK (level >= 1),
  reviewer_id integer REFERENCES users(id),
  result text NOT NULL CHECK (result IN ('APPROVED','APPROVED_WITH_COMMENTS','REJECTED')),
  comment text,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (revision_id, level)
);
CREATE INDEX submittal_reviews_reviewer ON submittal_reviews (reviewer_id, reviewed_at DESC);

CREATE TABLE submittal_transmittals (
  id serial PRIMARY KEY,
  submittal_id integer NOT NULL REFERENCES submittals(id) ON DELETE CASCADE,
  revision_id integer REFERENCES submittal_revisions(id) ON DELETE SET NULL,
  direction text NOT NULL CHECK (direction IN ('OUT','IN')),
  counterparty text NOT NULL,
  sent_at timestamptz,
  received_at timestamptz,
  files jsonb NOT NULL DEFAULT '[]'::jsonb,
  note text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX submittal_transmittals_submittal ON submittal_transmittals (submittal_id, id DESC);

-- RLS: cùng mẫu `app_tenant_unset() OR tenant_id = app_current_tenant()`.
ALTER TABLE submittals ENABLE ROW LEVEL SECURITY;
ALTER TABLE submittals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON submittals
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

-- Bảng con không có tenant_id: kiểm qua cha bằng trigger, để RLS ở cha không
-- bị vô hiệu bởi một dòng con trỏ sang dự án tenant khác.
CREATE FUNCTION submittal_child_tenant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_tenant integer;
BEGIN
  SELECT tenant_id INTO parent_tenant FROM submittals WHERE id = NEW.submittal_id;
  IF parent_tenant IS NULL OR (NOT app_tenant_unset() AND parent_tenant <> app_current_tenant()) THEN
    RAISE EXCEPTION 'Submittal tenant mismatch';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE submittal_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE submittal_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON submittal_revisions
  USING (app_tenant_unset() OR EXISTS (
    SELECT 1 FROM submittals s WHERE s.id = submittal_revisions.submittal_id
  ))
  WITH CHECK (app_tenant_unset() OR EXISTS (
    SELECT 1 FROM submittals s WHERE s.id = submittal_revisions.submittal_id
  ));
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON submittal_revisions
  FOR EACH ROW EXECUTE FUNCTION submittal_child_tenant_guard();

ALTER TABLE submittal_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE submittal_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON submittal_reviews
  USING (app_tenant_unset() OR EXISTS (
    SELECT 1 FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id
    WHERE r.id = submittal_reviews.revision_id
  ))
  WITH CHECK (app_tenant_unset() OR EXISTS (
    SELECT 1 FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id
    WHERE r.id = submittal_reviews.revision_id
  ));

ALTER TABLE submittal_transmittals ENABLE ROW LEVEL SECURITY;
ALTER TABLE submittal_transmittals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON submittal_transmittals
  USING (app_tenant_unset() OR EXISTS (
    SELECT 1 FROM submittals s WHERE s.id = submittal_transmittals.submittal_id
  ))
  WITH CHECK (app_tenant_unset() OR EXISTS (
    SELECT 1 FROM submittals s WHERE s.id = submittal_transmittals.submittal_id
  ));
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON submittal_transmittals
  FOR EACH ROW EXECUTE FUNCTION submittal_child_tenant_guard();

-- updated_at theo cùng kiểu trigger đang dùng trong repo.
CREATE FUNCTION submittals_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER touch BEFORE UPDATE ON submittals FOR EACH ROW EXECUTE FUNCTION submittals_touch();

GRANT SELECT, INSERT, UPDATE, DELETE ON submittals TO pmo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON submittal_revisions TO pmo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON submittal_reviews TO pmo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON submittal_transmittals TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE submittals_id_seq TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE submittal_revisions_id_seq TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE submittal_reviews_id_seq TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE submittal_transmittals_id_seq TO pmo_app;
GRANT SELECT ON submittals, submittal_revisions, submittal_reviews, submittal_transmittals TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
