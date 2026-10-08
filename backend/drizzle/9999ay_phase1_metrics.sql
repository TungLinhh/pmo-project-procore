-- Phase 1 facts and manual norms. No business weights, calendars or norms are seeded.
CREATE TABLE project_metric_policies (
 project_id integer PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 tenant_id integer NOT NULL REFERENCES tenants(id),
 working_weekdays integer[],
 calendar_source text,
 owner_id integer REFERENCES users(id),
 baseline_id integer REFERENCES schedule_baselines(id),
 planned_curve_approved boolean NOT NULL DEFAULT false,
 dataset_scope text NOT NULL DEFAULT 'UNKNOWN' CHECK(dataset_scope IN ('UNKNOWN','DEMO_SNAPSHOT','PARTIAL_CLIENT','FULL_CLIENT')),
 dataset_note text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(working_weekdays IS NULL OR (cardinality(working_weekdays)>0 AND working_weekdays <@ ARRAY[1,2,3,4,5,6,7]))
);
CREATE TABLE activity_metric_inputs (
 id serial PRIMARY KEY,
 tenant_id integer NOT NULL REFERENCES tenants(id),
 project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 schedule_item_id integer NOT NULL UNIQUE REFERENCES construction_schedule_items(id) ON DELETE CASCADE,
 department_id integer REFERENCES departments(id),
 is_leaf boolean NOT NULL,
 weight numeric CHECK(weight > 0),
 weight_status text NOT NULL DEFAULT 'ASSUMED' CHECK(weight_status IN ('APPROVED','ASSUMED')),
 weight_signed_by integer REFERENCES users(id),
 quantity numeric CHECK(quantity >= 0), unit text, trade text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(weight_status <> 'APPROVED' OR weight_signed_by IS NOT NULL)
);
CREATE TABLE manual_productivity_norms (
 id serial PRIMARY KEY,
 tenant_id integer NOT NULL REFERENCES tenants(id),
 project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 trade text NOT NULL CHECK(length(trim(trade))>0),
 unit text NOT NULL CHECK(length(trim(unit))>0),
 output_per_worker_day numeric NOT NULL CHECK(output_per_worker_day>0),
 source_tag text NOT NULL CHECK(source_tag IN ('RECORDED','USER_ENTERED','ASSUMED')),
 confidence text NOT NULL CHECK(confidence IN ('High','Medium','Low')),
 owner_id integer NOT NULL REFERENCES users(id),
 source_note text,
 version integer NOT NULL CHECK(version>0),
 created_by integer NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,trade,unit,version)
);
CREATE INDEX activity_metric_inputs_tenant_project ON activity_metric_inputs(tenant_id,project_id,department_id);
CREATE INDEX manual_productivity_norms_tenant_project ON manual_productivity_norms(tenant_id,project_id,trade,unit,version DESC);
CREATE FUNCTION phase1_metric_tenant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_tenant integer;
BEGIN
 SELECT tenant_id INTO parent_tenant FROM projects WHERE id=NEW.project_id;
 IF parent_tenant IS DISTINCT FROM NEW.tenant_id THEN RAISE EXCEPTION 'Metric tenant mismatch'; END IF;
 IF TG_TABLE_NAME='activity_metric_inputs' THEN
  IF NOT EXISTS(SELECT 1 FROM construction_schedule_items WHERE id=NEW.schedule_item_id AND project_id=NEW.project_id) THEN RAISE EXCEPTION 'Metric activity project mismatch'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER policy_metric_tenant BEFORE INSERT OR UPDATE ON project_metric_policies FOR EACH ROW EXECUTE FUNCTION phase1_metric_tenant_guard();
CREATE TRIGGER input_metric_tenant BEFORE INSERT OR UPDATE ON activity_metric_inputs FOR EACH ROW EXECUTE FUNCTION phase1_metric_tenant_guard();
CREATE TRIGGER norm_metric_tenant BEFORE INSERT OR UPDATE ON manual_productivity_norms FOR EACH ROW EXECUTE FUNCTION phase1_metric_tenant_guard();
ALTER TABLE project_metric_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_metric_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY project_metric_policies_tenant ON project_metric_policies USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
ALTER TABLE activity_metric_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_metric_inputs FORCE ROW LEVEL SECURITY;
CREATE POLICY activity_metric_inputs_tenant ON activity_metric_inputs USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
ALTER TABLE manual_productivity_norms ENABLE ROW LEVEL SECURITY;
ALTER TABLE manual_productivity_norms FORCE ROW LEVEL SECURITY;
CREATE POLICY manual_productivity_norms_tenant ON manual_productivity_norms USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
GRANT SELECT,INSERT,UPDATE,DELETE ON project_metric_policies,activity_metric_inputs TO pmo_app;
GRANT SELECT,INSERT ON manual_productivity_norms TO pmo_app;
GRANT USAGE,SELECT ON SEQUENCE activity_metric_inputs_id_seq,manual_productivity_norms_id_seq TO pmo_app;
GRANT SELECT ON project_metric_policies,activity_metric_inputs,manual_productivity_norms TO pmo_backup;

-- Missing measurements remain NULL, not fabricated zero productivity evidence.
ALTER TABLE work_item_productivity ALTER COLUMN planned_headcount DROP NOT NULL, ALTER COLUMN planned_headcount DROP DEFAULT,
 ALTER COLUMN actual_headcount DROP NOT NULL, ALTER COLUMN actual_headcount DROP DEFAULT,
 ALTER COLUMN planned_output DROP NOT NULL, ALTER COLUMN planned_output DROP DEFAULT,
 ALTER COLUMN actual_output DROP NOT NULL, ALTER COLUMN actual_output DROP DEFAULT;
