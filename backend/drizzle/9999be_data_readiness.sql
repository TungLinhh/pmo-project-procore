CREATE TABLE data_readiness_drafts (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 created_by integer NOT NULL REFERENCES users(id),approved_by integer REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('DEPARTMENT_MAPPING','DATA_QUALITY')),
 status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','APPROVED','REJECTED')),
 fingerprint text NOT NULL,idempotency_key text NOT NULL,request_hash text NOT NULL,
 rows jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),decided_at timestamptz,decision_reason text,
 UNIQUE(tenant_id,project_id,idempotency_key)
);
CREATE INDEX readiness_project ON data_readiness_drafts(tenant_id,project_id,id DESC);
ALTER TABLE data_readiness_drafts ENABLE ROW LEVEL SECURITY;ALTER TABLE data_readiness_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON data_readiness_drafts USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
CREATE FUNCTION readiness_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=NEW.project_id AND tenant_id=NEW.tenant_id) OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.created_by AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Readiness tenant mismatch';END IF;
 IF TG_OP='UPDATE' AND (OLD.status<>'DRAFT' OR (to_jsonb(NEW)-ARRAY['status','approved_by','decided_at','decision_reason'])<>(to_jsonb(OLD)-ARRAY['status','approved_by','decided_at','decision_reason'])) THEN RAISE EXCEPTION 'Readiness draft immutable';END IF;RETURN NEW;
END $$;
CREATE TRIGGER readiness_guard BEFORE INSERT OR UPDATE ON data_readiness_drafts FOR EACH ROW EXECUTE FUNCTION readiness_guard();
CREATE TRIGGER history_capture AFTER INSERT OR UPDATE ON data_readiness_drafts FOR EACH ROW EXECUTE FUNCTION planner_history_capture();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON data_readiness_drafts FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
GRANT SELECT,INSERT,UPDATE ON data_readiness_drafts TO pmo_app;GRANT USAGE,SELECT ON SEQUENCE data_readiness_drafts_id_seq TO pmo_app;
GRANT SELECT ON data_readiness_drafts TO pmo_backup;GRANT SELECT ON SEQUENCE data_readiness_drafts_id_seq TO pmo_backup;
