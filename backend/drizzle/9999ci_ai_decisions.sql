-- 9999ci_ai_decisions.sql (rank 88)
-- P0-8 (đơn vị đầu): nhật ký quyết định AI + công tắc tắt AI theo tenant.
--   tenants.ai_enabled — công tắc DB (admin/CEO bật/tắt qua route có audit);
--     env AI_MODEL_OFF vẫn là break-glass toàn cục ở tầng provider.
--   ai_decisions — mỗi lần /ask (metric hoặc documents) ghi một dòng:
--     ANSWERED (có citation), REFUSED (không đủ dữ liệu), BLOCKED (bị tắt
--     bởi công tắc tenant). evidence_id nối qa_answer_evidence (bằng chứng
--     bất biến đã có từ 9999az); ai_calls chỉ là telemetry chi phí, không
--     thay bảng này.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_enabled BOOLEAN NOT NULL DEFAULT true;
--> statement-breakpoint
CREATE TABLE ai_decisions (
  id bigserial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  project_id integer REFERENCES projects(id),
  user_id integer NOT NULL REFERENCES users(id),
  question text NOT NULL,
  intent text,
  outcome text NOT NULL CHECK (outcome IN ('ANSWERED','REFUSED','BLOCKED')),
  citations_count integer NOT NULL DEFAULT 0,
  evidence_id bigint REFERENCES qa_answer_evidence(id),
  provider text,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_decisions_tenant_created ON ai_decisions (tenant_id, created_at DESC);
CREATE INDEX ai_decisions_project ON ai_decisions (tenant_id, project_id, created_at DESC);
--> statement-breakpoint
ALTER TABLE ai_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON ai_decisions
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());
--> statement-breakpoint
CREATE FUNCTION ai_decision_project_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h_tenant integer;
BEGIN
  IF NEW.project_id IS NOT NULL THEN
    SELECT tenant_id INTO h_tenant FROM projects WHERE id = NEW.project_id;
    IF h_tenant IS NULL OR h_tenant <> NEW.tenant_id THEN
      RAISE EXCEPTION 'ai decision project does not match its tenant';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON ai_decisions
  FOR EACH ROW EXECUTE FUNCTION ai_decision_project_guard();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_decisions TO pmo_app;
GRANT USAGE, SELECT ON SEQUENCE ai_decisions_id_seq TO pmo_app;
GRANT SELECT ON ai_decisions TO pmo_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
