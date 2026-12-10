-- 9999ce_rfi_drawing_register.sql (rank 84)
-- P0-3: RFI + sổ bản vẽ theo revision.
--   rfis              — phiếu hỏi đáp kỹ thuật, đánh số tuần tự trong dự án
--                       (seq cấp trong transaction có advisory lock ở route;
--                       UNIQUE(project_id, seq) là lưới cuối, số VOID không
--                       bao giờ tái dùng — MAX(seq) tính cả VOID)
--   drawing_sheets    — một tờ bản vẽ, code do người dùng đặt (số bản vẽ có
--                       sẵn trong hồ sơ thiết kế), UNIQUE trong dự án
--   drawing_revisions — mỗi lần phát hành/thay đổi của một tờ; tối đa một
--                       bản ISSUED mỗi tờ (partial unique), file_hash là
--                       snapshot sha256 lúc gắn (bằng chứng bất biến)
-- tenant_id trực tiếp trên mọi bảng (mẫu 9999bo) + guard trigger chống lệch
-- tenant với cha. Không nối approval engine ở lát này: trả lời RFI không
-- phải quyết định duyệt, và submittals.type='RFI' cũ (loại hồ sơ trình
-- duyệt) là khái niệm khác — rfis liên kết tới submittal bằng FK tuỳ chọn.

CREATE TABLE drawing_sheets (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  code varchar(100) NOT NULL,
  title_vi text,
  title_en text,
  discipline varchar(50),
  zone_id integer REFERENCES zones(id),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','VOID')),
  current_revision_no integer NOT NULL DEFAULT 0,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code)
);
CREATE INDEX drawing_sheets_project ON drawing_sheets (tenant_id, project_id, code);

CREATE TABLE drawing_revisions (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  sheet_id integer NOT NULL REFERENCES drawing_sheets(id) ON DELETE CASCADE,
  revision_no integer NOT NULL CHECK (revision_no >= 1),
  rev_label varchar(50),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ISSUED','SUPERSEDED','VOID')),
  issued_on date,
  issued_by integer REFERENCES users(id),
  upload_id integer REFERENCES file_uploads(id) ON DELETE SET NULL,
  file_hash varchar(64),
  file_name text,
  file_size bigint,
  change_note text,
  submitted_by integer REFERENCES users(id),
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sheet_id, revision_no)
);
CREATE INDEX drawing_revisions_sheet ON drawing_revisions (tenant_id, sheet_id, revision_no DESC);
CREATE UNIQUE INDEX drawing_revisions_one_issued_uq
  ON drawing_revisions (sheet_id) WHERE status = 'ISSUED';

-- RLS theo mẫu app_tenant_unset() OR tenant_id = app_current_tenant().
CREATE TABLE rfis (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  seq integer NOT NULL,
  code varchar(100) NOT NULL,
  title_vi text NOT NULL,
  question text NOT NULL,
  answer text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','OPEN','ANSWERED','CLOSED','VOID')),
  discipline varchar(50),
  zone_id integer REFERENCES zones(id),
  work_item_id integer REFERENCES work_items(id),
  drawing_revision_id integer REFERENCES drawing_revisions(id) ON DELETE SET NULL,
  submittal_id integer REFERENCES submittals(id) ON DELETE SET NULL,
  respondent_id integer REFERENCES users(id),
  due_on date,
  escalated_at timestamptz,
  submitted_at timestamptz,
  answered_at timestamptz,
  answered_by integer REFERENCES users(id),
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, seq),
  UNIQUE (project_id, code)
);
CREATE INDEX rfis_project_status ON rfis (tenant_id, project_id, status, id DESC);
CREATE INDEX rfis_drawing_revision ON rfis (drawing_revision_id) WHERE drawing_revision_id IS NOT NULL;
CREATE INDEX rfis_submittal ON rfis (submittal_id) WHERE submittal_id IS NOT NULL;


ALTER TABLE rfis ENABLE ROW LEVEL SECURITY;
ALTER TABLE rfis FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON rfis
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE drawing_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE drawing_sheets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON drawing_sheets
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE drawing_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE drawing_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON drawing_revisions
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

-- Chặn dòng con lệch tenant với cha (project/sheet).
CREATE FUNCTION rfi_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'rfi project does not match its tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON rfis
  FOR EACH ROW EXECUTE FUNCTION rfi_project_guard();
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON drawing_sheets
  FOR EACH ROW EXECUTE FUNCTION rfi_project_guard();

CREATE FUNCTION drawing_revision_sheet_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM drawing_sheets WHERE id = NEW.sheet_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'drawing revision sheet does not match its tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON drawing_revisions
  FOR EACH ROW EXECUTE FUNCTION drawing_revision_sheet_guard();

CREATE FUNCTION rfi_drawing_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON rfis FOR EACH ROW EXECUTE FUNCTION rfi_drawing_touch();
CREATE TRIGGER touch BEFORE UPDATE ON drawing_sheets FOR EACH ROW EXECUTE FUNCTION rfi_drawing_touch();
CREATE TRIGGER touch BEFORE UPDATE ON drawing_revisions FOR EACH ROW EXECUTE FUNCTION rfi_drawing_touch();

GRANT SELECT, INSERT, UPDATE, DELETE ON rfis, drawing_sheets, drawing_revisions TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE rfis_id_seq, drawing_sheets_id_seq, drawing_revisions_id_seq TO pmo_app;
GRANT SELECT ON rfis, drawing_sheets, drawing_revisions TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
