-- 9999cp_legal_templates.sql (rank 95)
-- P0-1 phần schema còn thiếu: bộ mẫu biểu pháp lý là DỮ LIỆU có version
-- (code, version, effective_from..to, biến thay thế, văn bản quy phạm),
-- không phải mã cứng — nghị định sau thành bản ghi mới, không thành sprint.
-- Nội dung từng mẫu chỉ được phát hành (status='ACTIVE') khi có ý kiến luật
-- sư bằng văn bản (D3=b): cột lawyer_opinion_ref là cổng đó ở tầng ứng dụng,
-- và route cấm ACTIVE khi trống. tenant_id NULL = mẫu quốc gia dùng chung,
-- có giá trị = mẫu riêng của đơn vị (được ưu tiên khi phân giải).

CREATE TABLE legal_templates (
  id serial PRIMARY KEY,
  tenant_id integer REFERENCES tenants(id),
  code varchar(100) NOT NULL,
  regime varchar(20) NOT NULL CHECK (regime IN ('pre_2026_07', 'post_2026_07')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  effective_from date NOT NULL,
  effective_to date,
  title_vi text NOT NULL,
  body_template text,
  variables jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_ref text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'LAWYER_REVIEWED', 'ACTIVE', 'RETIRED')),
  lawyer_opinion_ref text,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE UNIQUE INDEX legal_templates_tenant_code_version_uq
  ON legal_templates (tenant_id, code, version) NULLS NOT DISTINCT;
CREATE INDEX legal_templates_resolve_idx
  ON legal_templates (code, regime, effective_from DESC);
--> statement-breakpoint
ALTER TABLE legal_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON legal_templates
  USING (app_tenant_unset() OR tenant_id IS NULL OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON legal_templates TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE legal_templates_id_seq TO pmo_app;
GRANT SELECT ON legal_templates TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
