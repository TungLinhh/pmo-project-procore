-- 9999ch_correspondence.sql (rank 87)
-- P0-6: sổ văn bản đi/đến (correspondence register) + đính kèm bất biến.
--   correspondences — thư độc lập (không bắt buộc dính submittal), đánh số
--     tuần tự trong dự án (seq cấp bằng advisory lock ở route, UNIQUE là
--     lưới), thread trả lời bằng parent_id, vòng đời DRAFT->SENT->
--     DELIVERED->ACKNOWLEDGED/REPLIED, huỷ bằng VOID kèm lý do (không sửa
--     sau gửi — sửa sai bằng void + thư mới, tiền lệ daily_reports).
--   correspondence_files — snapshot đính kèm: upload_id FK + file_hash/
--     storage_key chụp lúc gắn, để bằng chứng còn nguyên ngay cả khi file
--     gốc bị GC. storage-gc.mjs phải có dòng tham chiếu bảng này.
-- submittal_transmittals (9999bj) giữ nguyên: đó là dòng gửi/nhận gắn một
-- submittal, không phải sổ văn bản; không dual-write ở lát này.

CREATE TABLE correspondences (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer NOT NULL REFERENCES projects(id),
  seq integer NOT NULL,
  code varchar(100) NOT NULL,
  kind text NOT NULL DEFAULT 'LETTER' CHECK (kind IN ('LETTER','NOTICE','REPLY','TRANSMITTAL','OTHER')),
  direction text NOT NULL DEFAULT 'OUT' CHECK (direction IN ('OUT','IN')),
  subject text NOT NULL,
  body text,
  counterparty_org text,
  counterparty_name text,
  counterparty_email text,
  method text CHECK (method IS NULL OR method IN ('EMAIL','HAND','POST','PLATFORM','OTHER')),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SENT','DELIVERED','ACKNOWLEDGED','REPLIED','VOID')),
  parent_id integer REFERENCES correspondences(id) ON DELETE SET NULL,
  submittal_id integer REFERENCES submittals(id) ON DELETE SET NULL,
  sent_at timestamptz,
  delivered_at timestamptz,
  acknowledged_at timestamptz,
  acknowledged_by integer REFERENCES users(id),
  proof_no text,
  response_due_at timestamptz,
  void_reason text,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, seq),
  UNIQUE (project_id, code)
);
CREATE INDEX correspondences_project ON correspondences (tenant_id, project_id, status, id DESC);
CREATE INDEX correspondences_parent ON correspondences (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE correspondence_files (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  correspondence_id integer NOT NULL REFERENCES correspondences(id) ON DELETE CASCADE,
  upload_id integer REFERENCES file_uploads(id) ON DELETE SET NULL,
  file_hash varchar(64),
  original_filename text,
  storage_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (correspondence_id, upload_id)
);
CREATE INDEX correspondence_files_corr ON correspondence_files (correspondence_id);

ALTER TABLE correspondences ENABLE ROW LEVEL SECURITY;
ALTER TABLE correspondences FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON correspondences
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE correspondence_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE correspondence_files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON correspondence_files
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

CREATE FUNCTION correspondence_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'correspondence project does not match its tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON correspondences
  FOR EACH ROW EXECUTE FUNCTION correspondence_project_guard();

CREATE FUNCTION correspondence_file_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM correspondences WHERE id = NEW.correspondence_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'correspondence file does not match its header tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON correspondence_files
  FOR EACH ROW EXECUTE FUNCTION correspondence_file_guard();

CREATE FUNCTION correspondence_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON correspondences FOR EACH ROW EXECUTE FUNCTION correspondence_touch();

GRANT SELECT, INSERT, UPDATE, DELETE ON correspondences, correspondence_files TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE correspondences_id_seq, correspondence_files_id_seq TO pmo_app;
GRANT SELECT ON correspondences, correspondence_files TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
