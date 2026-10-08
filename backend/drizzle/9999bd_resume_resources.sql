CREATE TABLE planner_resource_inputs (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 activity_id integer NOT NULL REFERENCES construction_schedule_items(id),norm_id integer NOT NULL REFERENCES manual_productivity_norms(id),
 current_daily_workers numeric CHECK(current_daily_workers>=0),max_daily_workers numeric NOT NULL CHECK(max_daily_workers>0),
 remobilization_days integer NOT NULL CHECK(remobilization_days>=0),ramp_up_days integer NOT NULL CHECK(ramp_up_days>=0),ramp_up_factor numeric NOT NULL CHECK(ramp_up_factor>0 AND ramp_up_factor<=1),
 equipment jsonb,source_tag text NOT NULL CHECK(source_tag IN ('RECORDED','USER_ENTERED')),source_note text NOT NULL,
 status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','APPROVED')),created_by integer NOT NULL REFERENCES users(id),approved_by integer REFERENCES users(id),approved_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX planner_resource_lookup ON planner_resource_inputs(tenant_id,project_id,activity_id,id DESC);
ALTER TABLE planner_resource_inputs ENABLE ROW LEVEL SECURITY;ALTER TABLE planner_resource_inputs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON planner_resource_inputs USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
CREATE FUNCTION planner_resource_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND OLD.status='APPROVED' THEN RAISE EXCEPTION 'Certified resource inputs immutable; create new version';END IF;
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=NEW.project_id AND tenant_id=NEW.tenant_id) OR NOT EXISTS(SELECT 1 FROM construction_schedule_items WHERE id=NEW.activity_id AND project_id=NEW.project_id) OR NOT EXISTS(SELECT 1 FROM manual_productivity_norms WHERE id=NEW.norm_id AND project_id=NEW.project_id AND tenant_id=NEW.tenant_id AND source_tag<>'ASSUMED') THEN RAISE EXCEPTION 'Resource source scope or provenance invalid';END IF;RETURN NEW;
END $$;
CREATE TRIGGER resource_guard BEFORE INSERT OR UPDATE ON planner_resource_inputs FOR EACH ROW EXECUTE FUNCTION planner_resource_guard();
CREATE TRIGGER history_capture AFTER INSERT OR UPDATE ON planner_resource_inputs FOR EACH ROW EXECUTE FUNCTION planner_history_capture();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON planner_resource_inputs FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
GRANT SELECT,INSERT,UPDATE ON planner_resource_inputs TO pmo_app;GRANT USAGE,SELECT ON SEQUENCE planner_resource_inputs_id_seq TO pmo_app;
GRANT SELECT ON planner_resource_inputs TO pmo_backup;GRANT SELECT ON SEQUENCE planner_resource_inputs_id_seq TO pmo_backup;
