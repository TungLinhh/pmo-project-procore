-- Planner proposals retain reviewed inputs; only privileged approval applies dates.
CREATE TABLE planner_drafts (
 id serial PRIMARY KEY, tenant_id integer NOT NULL REFERENCES tenants(id),
 project_id integer NOT NULL REFERENCES projects(id), created_by integer NOT NULL REFERENCES users(id),
 idempotency_key text NOT NULL, request_hash text NOT NULL, fingerprint text NOT NULL,
 status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','APPROVED','REJECTED')),
 request jsonb NOT NULL, result jsonb NOT NULL, reason text NOT NULL,
 baseline_id integer REFERENCES schedule_baselines(id), approved_by integer REFERENCES users(id),
 decision_reason text, created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz,
 UNIQUE(tenant_id,project_id,idempotency_key)
);
CREATE INDEX planner_drafts_list ON planner_drafts(tenant_id,project_id,id DESC);
CREATE TABLE planner_department_deadlines (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 department_id integer NOT NULL REFERENCES departments(id),deadline date NOT NULL, draft_id integer NOT NULL REFERENCES planner_drafts(id),
 UNIQUE(project_id,department_id)
);
-- No KPI relationship is inferred from a label or code. Unbound targets stay unchanged.
CREATE TABLE planner_kpi_bindings (
 id serial PRIMARY KEY,tenant_id integer NOT NULL REFERENCES tenants(id),project_id integer NOT NULL REFERENCES projects(id),
 kpi_code text NOT NULL,department_id integer REFERENCES departments(id),
 source_tag text NOT NULL CHECK(source_tag IN ('RECORDED','USER_ENTERED')),approved_by integer NOT NULL REFERENCES users(id),
 UNIQUE(project_id,kpi_code)
);
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['planner_drafts','planner_department_deadlines','planner_kpi_bindings'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('CREATE POLICY tenant_scope ON %I USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant())',tab);
  EXECUTE format('CREATE TRIGGER tenant_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION phase1_metric_tenant_guard()',tab);
  EXECUTE format('CREATE TRIGGER history_capture AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION pmo_history_capture()',tab);
  EXECUTE format('CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate()',tab);
 END LOOP;
END $$;
CREATE FUNCTION planner_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.department_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM departments WHERE id=NEW.department_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Department tenant mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER department_scope BEFORE INSERT OR UPDATE ON planner_department_deadlines FOR EACH ROW EXECUTE FUNCTION planner_scope_guard();
CREATE TRIGGER binding_scope BEFORE INSERT OR UPDATE ON planner_kpi_bindings FOR EACH ROW EXECUTE FUNCTION planner_scope_guard();
GRANT SELECT,INSERT,UPDATE ON planner_drafts,planner_department_deadlines TO pmo_app;
GRANT SELECT ON planner_kpi_bindings TO pmo_app;
GRANT USAGE,SELECT ON SEQUENCE planner_drafts_id_seq,planner_department_deadlines_id_seq TO pmo_app;
GRANT SELECT ON planner_drafts,planner_department_deadlines,planner_kpi_bindings TO pmo_backup;
GRANT SELECT ON SEQUENCE planner_drafts_id_seq,planner_department_deadlines_id_seq,planner_kpi_bindings_id_seq TO pmo_backup;
-- New source revisions retain complete planner evidence without changing Phase 2 readers.
CREATE FUNCTION planner_history_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE body jsonb:=to_jsonb(NEW); prior bigint; oldbody jsonb; BEGIN
 IF NOT app_tenant_unset() AND NEW.tenant_id<>app_current_tenant() THEN RAISE EXCEPTION 'History tenant mismatch'; END IF;
 IF TG_OP='UPDATE' THEN oldbody:=to_jsonb(OLD); END IF;
 SELECT id INTO prior FROM project_history_events WHERE tenant_id=NEW.tenant_id AND project_id=NEW.project_id AND source_table=TG_TABLE_NAME AND source_key=NEW.id::text ORDER BY id DESC LIMIT 1;
 INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,before_value,after_value,content_hash,previous_revision,actor_id,actor_kind,correlation_id)
 VALUES(NEW.tenant_id,NEW.project_id,TG_TABLE_NAME,NEW.id::text,TG_OP,oldbody,body,encode(sha256(convert_to(body::text,'UTF8')),'hex'),prior,NULLIF(current_setting('app.history_actor',true),'')::integer,CASE WHEN NULLIF(current_setting('app.history_actor',true),'') IS NULL THEN 'UNKNOWN' ELSE 'USER' END,NULLIF(current_setting('app.history_request',true),''));
 RETURN NEW;
END $$;
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['planner_drafts','planner_department_deadlines','planner_kpi_bindings'] LOOP
  EXECUTE format('DROP TRIGGER history_capture ON %I',tab);
  EXECUTE format('CREATE TRIGGER history_capture AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION planner_history_capture()',tab);
 END LOOP;
END $$;

