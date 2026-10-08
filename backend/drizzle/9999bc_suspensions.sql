ALTER TABLE projects ADD COLUMN lifecycle_state text NOT NULL DEFAULT 'ACTIVE' CHECK(lifecycle_state IN ('ACTIVE','SUSPENDED','RESUMING'));
CREATE TABLE project_suspensions (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 scope text NOT NULL CHECK(scope IN ('project','zone','package')),scope_ids jsonb NOT NULL DEFAULT '[]',
 reason text NOT NULL CHECK(length(trim(reason))>0),start_date date NOT NULL,expected_duration_days integer CHECK(expected_duration_days>=0),
 created_by integer NOT NULL REFERENCES users(id),approved_by integer REFERENCES users(id),
 status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','ACTIVE','RELEASED','REJECTED')),
 fingerprint text NOT NULL,snapshot_id bigint REFERENCES project_history_snapshots(id),reference_rates jsonb,
 resume_draft_id integer REFERENCES planner_drafts(id),decision_reason text,created_at timestamptz NOT NULL DEFAULT now(),approved_at timestamptz,released_at timestamptz,
 idempotency_key text NOT NULL,request_hash text NOT NULL,UNIQUE(tenant_id,project_id,idempotency_key)
);
CREATE TABLE suspension_members (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 suspension_id integer NOT NULL REFERENCES project_suspensions(id),activity_id integer NOT NULL,
 UNIQUE(suspension_id,activity_id)
);
CREATE INDEX suspension_status_project ON project_suspensions(tenant_id,project_id,status);
CREATE INDEX suspension_members_activity ON suspension_members(project_id,activity_id,suspension_id);
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['project_suspensions','suspension_members'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('CREATE POLICY tenant_scope ON %I USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant())',tab);
  EXECUTE format('CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION phase1_metric_tenant_guard()',tab);
  EXECUTE format('CREATE TRIGGER history_capture AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION planner_history_capture()',tab);
  EXECUTE format('CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate()',tab);
 END LOOP;
END $$;
CREATE FUNCTION suspension_member_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM project_suspensions WHERE id=NEW.suspension_id AND project_id=NEW.project_id AND tenant_id=NEW.tenant_id AND status='DRAFT') OR NOT EXISTS(SELECT 1 FROM construction_schedule_items WHERE id=NEW.activity_id AND project_id=NEW.project_id) THEN RAISE EXCEPTION 'Invalid or frozen suspension membership'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER member_guard BEFORE INSERT OR UPDATE OR DELETE ON suspension_members FOR EACH ROW EXECUTE FUNCTION suspension_member_guard();
CREATE FUNCTION suspension_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE projects SET lifecycle_state=CASE WHEN EXISTS(SELECT 1 FROM project_suspensions WHERE project_id=NEW.project_id AND scope='project' AND status='ACTIVE' AND resume_draft_id IS NOT NULL) THEN 'RESUMING' WHEN EXISTS(SELECT 1 FROM project_suspensions WHERE project_id=NEW.project_id AND scope='project' AND status='ACTIVE') THEN 'SUSPENDED' ELSE 'ACTIVE' END WHERE id=NEW.project_id;RETURN NEW;
END $$;
CREATE TRIGGER suspension_lifecycle AFTER INSERT OR UPDATE ON project_suspensions FOR EACH ROW EXECUTE FUNCTION suspension_lifecycle();
CREATE FUNCTION suspension_schedule_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (NEW.plan_start_date,NEW.plan_end_date,NEW.plan_duration_days) IS DISTINCT FROM (OLD.plan_start_date,OLD.plan_end_date,OLD.plan_duration_days) AND EXISTS(SELECT 1 FROM suspension_members m JOIN project_suspensions s ON s.id=m.suspension_id WHERE m.activity_id=OLD.id AND s.status='ACTIVE' AND s.id::text IS DISTINCT FROM NULLIF(current_setting('app.resume_suspension',true),'')) THEN RAISE EXCEPTION 'Activity is suspended; approved resume required' USING ERRCODE='23514';END IF;RETURN NEW;
END $$;
CREATE TRIGGER suspension_schedule_guard BEFORE UPDATE ON construction_schedule_items FOR EACH ROW EXECUTE FUNCTION suspension_schedule_guard();
CREATE FUNCTION suspension_frozen_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.status<>'DRAFT' AND (NEW.scope,NEW.scope_ids,NEW.reason,NEW.start_date,NEW.expected_duration_days,NEW.snapshot_id,NEW.reference_rates,NEW.created_by) IS DISTINCT FROM (OLD.scope,OLD.scope_ids,OLD.reason,OLD.start_date,OLD.expected_duration_days,OLD.snapshot_id,OLD.reference_rates,OLD.created_by) THEN RAISE EXCEPTION 'Approved suspension evidence is immutable';END IF;RETURN NEW;
END $$;
CREATE TRIGGER frozen_guard BEFORE UPDATE ON project_suspensions FOR EACH ROW EXECUTE FUNCTION suspension_frozen_guard();
GRANT SELECT,INSERT,UPDATE ON project_suspensions TO pmo_app;
GRANT SELECT,INSERT ON suspension_members TO pmo_app;
GRANT USAGE,SELECT ON SEQUENCE project_suspensions_id_seq,suspension_members_id_seq TO pmo_app;
GRANT SELECT ON project_suspensions,suspension_members TO pmo_backup;
GRANT SELECT ON SEQUENCE project_suspensions_id_seq,suspension_members_id_seq TO pmo_backup;
