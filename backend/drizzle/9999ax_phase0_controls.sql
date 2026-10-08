-- Phase 0: explicit manpower units; legacy values remain unchanged and unassumed.
ALTER TABLE schedule_scenarios ALTER COLUMN target_end_date DROP NOT NULL;
ALTER TABLE manpower_plans ADD COLUMN tenant_id integer REFERENCES tenants(id);
UPDATE manpower_plans m SET tenant_id=p.tenant_id FROM projects p WHERE p.id=m.project_id;
ALTER TABLE manpower_plans ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE manpower_plans ADD COLUMN planned_unit text CHECK (planned_unit IN ('average_daily_workforce','average_daily_equipment','worker_days','equipment_days'));
ALTER TABLE manpower_plans ADD COLUMN working_days numeric CHECK (working_days > 0 AND working_days <= 7);
ALTER TABLE manpower_plans ADD CONSTRAINT manpower_plans_unit_kind_check CHECK (
 planned_unit IS NULL OR (kind='labor' AND planned_unit IN ('average_daily_workforce','worker_days')) OR (kind='equipment' AND planned_unit IN ('average_daily_equipment','equipment_days')));
CREATE FUNCTION phase0_manpower_tenant() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE expected integer;
BEGIN
 SELECT tenant_id INTO expected FROM projects WHERE id=NEW.project_id;
 IF NEW.tenant_id IS NOT NULL AND NEW.tenant_id <> expected THEN RAISE EXCEPTION 'manpower tenant mismatch'; END IF;
 NEW.tenant_id := expected;
 RETURN NEW;
END $$;
CREATE TRIGGER manpower_tenant BEFORE INSERT OR UPDATE ON manpower_plans FOR EACH ROW EXECUTE FUNCTION phase0_manpower_tenant();
DROP POLICY IF EXISTS manpower_plans_tenant_isolation ON manpower_plans;
CREATE POLICY manpower_plans_tenant_isolation ON manpower_plans
 USING (app_tenant_unset() OR tenant_id=app_current_tenant())
 WITH CHECK (app_tenant_unset() OR tenant_id=app_current_tenant());
ALTER TABLE manpower_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE manpower_plans FORCE ROW LEVEL SECURITY;
CREATE INDEX manpower_plans_tenant_project_week_idx ON manpower_plans(tenant_id,project_id,week_start);
GRANT SELECT ON manpower_plans, daily_manpower, schedule_scenarios TO pmo_backup;
