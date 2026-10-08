-- A request owns alternatives; exactly one may change official records.
CREATE TABLE planner_decision_sets (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 created_by integer NOT NULL REFERENCES users(id),idempotency_key text NOT NULL,request_hash text NOT NULL,fingerprint text NOT NULL,
 status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','APPROVED')),request jsonb NOT NULL,
 explanation jsonb NOT NULL,unavailable jsonb NOT NULL,selected_draft_id integer REFERENCES planner_drafts(id),created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,project_id,idempotency_key)
);
ALTER TABLE planner_drafts DROP CONSTRAINT planner_drafts_status_check;
ALTER TABLE planner_drafts ADD CONSTRAINT planner_drafts_status_check CHECK(status IN ('DRAFT','APPROVED','REJECTED','SUPERSEDED'));
ALTER TABLE planner_drafts ADD COLUMN decision_set_id integer REFERENCES planner_decision_sets(id);
CREATE UNIQUE INDEX planner_one_selected_per_set ON planner_drafts(decision_set_id) WHERE decision_set_id IS NOT NULL AND status='APPROVED';
CREATE INDEX planner_set_members ON planner_drafts(tenant_id,project_id,decision_set_id,id);
-- Explicit signed recovery evidence. App users can read, never self-certify it.
CREATE TABLE planner_recovery_certifications (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 approved_by integer NOT NULL REFERENCES users(id),evidence jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION planner_set_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='planner_drafts' THEN
 IF NEW.decision_set_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM planner_decision_sets s WHERE s.id=NEW.decision_set_id AND s.project_id=NEW.project_id AND s.tenant_id=NEW.tenant_id AND s.created_by=NEW.created_by) THEN RAISE EXCEPTION 'Decision set scope mismatch';END IF;
 END IF;
 IF TG_TABLE_NAME='planner_decision_sets' THEN
 IF NEW.selected_draft_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM planner_drafts d WHERE d.id=NEW.selected_draft_id AND d.decision_set_id=NEW.id AND d.project_id=NEW.project_id AND d.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Selected draft scope mismatch';END IF;
 END IF;
 RETURN NEW;END $$;
CREATE TRIGGER decision_set_scope BEFORE INSERT OR UPDATE ON planner_drafts FOR EACH ROW EXECUTE FUNCTION planner_set_scope_guard();
CREATE TRIGGER decision_selection_scope BEFORE INSERT OR UPDATE ON planner_decision_sets FOR EACH ROW EXECUTE FUNCTION planner_set_scope_guard();
DO $$ DECLARE tab text;BEGIN
 FOREACH tab IN ARRAY ARRAY['planner_decision_sets','planner_recovery_certifications'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tab);
 EXECUTE format('CREATE POLICY tenant_scope ON %I USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant())',tab);
 EXECUTE format('CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION phase1_metric_tenant_guard()',tab);
 EXECUTE format('CREATE TRIGGER history_capture AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION planner_history_capture()',tab);
 EXECUTE format('CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate()',tab);
 END LOOP;END $$;
GRANT SELECT,INSERT,UPDATE ON planner_decision_sets TO pmo_app;
GRANT SELECT ON planner_recovery_certifications TO pmo_app;
GRANT USAGE,SELECT ON SEQUENCE planner_decision_sets_id_seq TO pmo_app;
GRANT SELECT ON planner_decision_sets,planner_recovery_certifications TO pmo_backup;
GRANT SELECT ON SEQUENCE planner_decision_sets_id_seq,planner_recovery_certifications_id_seq TO pmo_backup;
