-- Operational queue only. Immutable cited answers remain in qa_answer_evidence.
CREATE TABLE ai_answer_jobs (
 id bigserial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),user_id integer NOT NULL REFERENCES users(id),auth_version integer NOT NULL,
 request_key text NOT NULL,request jsonb NOT NULL,permission_key text NOT NULL,
 status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','RUNNING','DONE','EXHAUSTED','EXPIRED')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 next_attempt_at timestamptz NOT NULL DEFAULT now()+interval '65 seconds',lease_expires_at timestamptz,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',result jsonb,last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,user_id,request_key)
);
CREATE INDEX answer_jobs_due ON ai_answer_jobs(tenant_id,status,next_attempt_at);
ALTER TABLE ai_answer_jobs ENABLE ROW LEVEL SECURITY;ALTER TABLE ai_answer_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON ai_answer_jobs USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
CREATE FUNCTION answer_job_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=NEW.project_id AND tenant_id=NEW.tenant_id) OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Answer job tenant mismatch';END IF;
 IF TG_OP='UPDATE' AND (NEW.tenant_id,NEW.project_id,NEW.user_id,NEW.auth_version,NEW.request_key,NEW.request) IS DISTINCT FROM (OLD.tenant_id,OLD.project_id,OLD.user_id,OLD.auth_version,OLD.request_key,OLD.request) THEN RAISE EXCEPTION 'Answer job request immutable';END IF;RETURN NEW;
END $$;
CREATE TRIGGER answer_job_guard BEFORE INSERT OR UPDATE ON ai_answer_jobs FOR EACH ROW EXECUTE FUNCTION answer_job_guard();
GRANT SELECT,INSERT,UPDATE,DELETE ON ai_answer_jobs TO pmo_app;GRANT USAGE,SELECT ON SEQUENCE ai_answer_jobs_id_seq TO pmo_app;
GRANT SELECT ON ai_answer_jobs TO pmo_backup;GRANT SELECT ON SEQUENCE ai_answer_jobs_id_seq TO pmo_backup;
