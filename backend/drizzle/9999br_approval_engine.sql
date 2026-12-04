-- Pha 8 — một cơ chế phê duyệt dùng chung cho submittal, MR, PO và NCR.
--
-- approval_chains (0001) chỉ là *cấu hình*. Bảng dưới đây là *lần chạy*:
--   approval_instances — một lần trình duyệt cho một bản ghi
--     -> snapshot cấu hình cấp duyệt tại thời điểm trình (levels jsonb)
--     -> current_level, total_levels, status PENDING/APPROVED/REJECTED/CANCELLED
--   approval_steps     — từng quyết định ở một cấp, một dòng cho mỗi cấp
--
-- Bất biến:
--   - Một bản ghi chỉ có tối đa một instance PENDING (unique partial index);
--     trình lại sau khi bị từ chối/huỷ tạo instance mới, giữ nguyên lịch sử.
--   - Instance đã chạy giữ snapshot levels; sửa approval_chains sau đó không
--     làm đổi instance đang mở.
--   - Bước duyệt unique theo cấp: không duyệt hai lần một cấp.
--   - Dòng bước phải cùng tenant với instance (trigger).

CREATE TABLE approval_instances (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer REFERENCES projects(id) ON DELETE CASCADE,
  resource_type varchar(50) NOT NULL,
  resource_id integer NOT NULL,
  chain_id integer REFERENCES approval_chains(id),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  current_level integer NOT NULL DEFAULT 1 CHECK (current_level >= 1),
  total_levels integer NOT NULL DEFAULT 1 CHECK (total_levels >= 1),
  levels jsonb NOT NULL,
  with_comments boolean NOT NULL DEFAULT false,
  created_by integer REFERENCES users(id),
  started_by integer REFERENCES users(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  closed_by integer REFERENCES users(id),
  closed_at timestamptz,
  close_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Chỉ một lần trình đang mở cho mỗi bản ghi.
CREATE UNIQUE INDEX approval_instances_open_uq
  ON approval_instances (tenant_id, resource_type, resource_id)
  WHERE status = 'PENDING';
CREATE INDEX approval_instances_resource
  ON approval_instances (tenant_id, resource_type, resource_id, id DESC);
CREATE INDEX approval_instances_project_status
  ON approval_instances (project_id, status);

CREATE TABLE approval_steps (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  instance_id integer NOT NULL REFERENCES approval_instances(id) ON DELETE CASCADE,
  level integer NOT NULL CHECK (level >= 1),
  required_role varchar(50),
  decision text NOT NULL
    CHECK (decision IN ('APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED')),
  decided_by integer REFERENCES users(id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  comment text,
  UNIQUE (instance_id, level)
);

-- RLS cùng mẫu `app_tenant_unset() OR tenant_id = app_current_tenant()`.
ALTER TABLE approval_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_instances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON approval_instances
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

ALTER TABLE approval_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_steps FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON approval_steps
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());

-- Bước duyệt phải cùng tenant với instance.
CREATE FUNCTION approval_step_tenant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  SELECT tenant_id INTO h_tenant FROM approval_instances WHERE id = NEW.instance_id;
  IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'approval step does not match its instance tenant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON approval_steps
  FOR EACH ROW EXECUTE FUNCTION approval_step_tenant_guard();

-- Trạng thái PENDING đi kèm current_level hợp lệ; đóng thì phải có thời điểm.
ALTER TABLE approval_instances ADD CONSTRAINT approval_instances_closed_chk
  CHECK (status = 'PENDING' OR closed_at IS NOT NULL);

CREATE FUNCTION approval_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER touch BEFORE UPDATE ON approval_instances
  FOR EACH ROW EXECUTE FUNCTION approval_touch();

-- `pg_dump -Fc` chạy bằng pmo_backup: thiếu grant thì lần sao lưu sau hỏng,
-- dù bảng còn rỗng nên bài test quyền mới là thứ bắt được.
GRANT SELECT ON approval_instances, approval_steps TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
