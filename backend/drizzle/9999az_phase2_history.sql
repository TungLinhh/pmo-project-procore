-- Phase 2 immutable history. No client data or business defaults are invented.
CREATE TABLE project_history_events (
 id bigserial PRIMARY KEY, tenant_id integer NOT NULL, project_id integer NOT NULL,
 source_table text NOT NULL, source_key text NOT NULL, operation text NOT NULL,
 schema_version integer NOT NULL DEFAULT 1, before_value jsonb, after_value jsonb,
 content_hash text NOT NULL, previous_revision bigint, actor_id integer,
 actor_kind text NOT NULL CHECK(actor_kind IN ('USER','SYSTEM','UNKNOWN')),
 correlation_id text, transaction_id bigint NOT NULL DEFAULT txid_current(),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX project_history_project_revision ON project_history_events(tenant_id,project_id,id DESC);
CREATE INDEX project_history_source_revision ON project_history_events(tenant_id,project_id,source_table,source_key,id DESC);
CREATE TABLE project_history_snapshots (
 id bigserial PRIMARY KEY, tenant_id integer NOT NULL, project_id integer NOT NULL,
 version integer NOT NULL, schema_version integer NOT NULL DEFAULT 1,
 reason text NOT NULL, decision_event_id bigint, previous_snapshot_id bigint,
 completeness text NOT NULL CHECK(completeness IN ('COMPLETE','PARTIAL','UNKNOWN')),
 certification_owner_id integer, payload jsonb NOT NULL, content_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,project_id,version)
);
CREATE TABLE project_history_heads (
 tenant_id integer NOT NULL, project_id integer NOT NULL, snapshot_id bigint NOT NULL REFERENCES project_history_snapshots(id),
 PRIMARY KEY(tenant_id,project_id)
);
CREATE TABLE qa_answer_evidence (
 id bigserial PRIMARY KEY, tenant_id integer NOT NULL, project_id integer NOT NULL,
 user_id integer NOT NULL, request_id text NOT NULL, schema_version integer NOT NULL DEFAULT 1,
 evidence_hash text NOT NULL, answer jsonb NOT NULL, metrics jsonb NOT NULL, citations jsonb NOT NULL, source_revisions jsonb NOT NULL,
 answer_source text NOT NULL CHECK(answer_source IN ('model','deterministic','mock')),
 formula_version text NOT NULL, as_of timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,request_id,evidence_hash)
);
CREATE FUNCTION pmo_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Immutable project history cannot be updated or deleted'; END $$;
CREATE TRIGGER history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON project_history_events FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_immutable();
CREATE TRIGGER snapshot_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON project_history_snapshots FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_immutable();
CREATE TRIGGER answer_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON qa_answer_evidence FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_immutable();
CREATE FUNCTION pmo_history_value(tab text, data jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE fields text[];
BEGIN
 IF tab IN ('schedule_scenarios','pillar_scenarios') THEN data:=data||jsonb_build_object('reviewed_source_fingerprint',data#>'{result,source_fingerprint}','schedule_fingerprint_after',data#>'{result,schedule_fingerprint_after}','baseline_before_id',COALESCE(data->'baseline_before_id',data#>'{result,baseline_before_id}'),'baseline_after_id',COALESCE(data->'baseline_after_id',data#>'{result,baseline_after_id}')); END IF;
 IF tab='ai_drafts' THEN data:=data||jsonb_build_object('author',data#>'{payload,created_by}','reviewed_source_fingerprint',data#>'{payload,fingerprint}','lifecycle',data#>'{payload,lifecycle}'); END IF;
 fields:=CASE tab
 WHEN 'site_holidays' THEN ARRAY['id','holiday_date','name']
 WHEN 'departments' THEN ARRAY['id','code','name_vi','name_en']
 WHEN 'projects' THEN string_to_array('id code name_vi name_en start_date end_date status plan_duration_days department_id created_at updated_at',' ')
 WHEN 'construction_schedule_items' THEN string_to_array('id project_id zone_id work_item_id name_vi name_en plan_start_date plan_end_date plan_duration_days progress_pct status baseline_id baseline_version upload_id created_at updated_at',' ')
 WHEN 'work_items' THEN string_to_array('id project_id code name_vi name_en unit planned_qty progress_pct source_schedule_item_id item_type zone_id created_at updated_at',' ')
 WHEN 'schedule_links' THEN string_to_array('id project_id predecessor_id successor_id link_type lag_days created_at updated_at',' ')
 WHEN 'schedule_baselines' THEN string_to_array('id project_id version effective_date created_by notes source_scenario_id content_hash is_current applied_at rolled_back_at created_at updated_at',' ')
 WHEN 'schedule_baseline_items' THEN string_to_array('baseline_id schedule_item_id plan_start_date plan_end_date plan_duration_days progress_pct status created_at updated_at',' ')
 WHEN 'project_metric_policies' THEN string_to_array('project_id working_weekdays calendar_source owner_id baseline_id planned_curve_approved dataset_scope dataset_note created_at updated_at',' ')
 WHEN 'activity_metric_inputs' THEN string_to_array('id project_id schedule_item_id department_id is_leaf weight weight_status weight_signed_by quantity unit trade created_at updated_at',' ')
 WHEN 'kpi_targets' THEN string_to_array('id project_id kpi_code name_vi target_value actual_value unit period_start period_end version effective_from effective_to approved_by approved_at period_lock notes created_at updated_at',' ')
 WHEN 'schedule_scenarios' THEN string_to_array('reviewed_source_fingerprint schedule_fingerprint_after baseline_before_id baseline_after_id id project_id target_end_date status baseline_id baseline_version schedule_fingerprint_after created_by applied_at rolled_back_at created_at updated_at',' ')
 WHEN 'pillar_scenarios' THEN string_to_array('reviewed_source_fingerprint schedule_fingerprint_after baseline_before_id baseline_after_id id project_id status created_by applied_at rolled_back_at baseline_id created_at updated_at',' ')
 WHEN 'ai_drafts' THEN string_to_array('author reviewed_source_fingerprint lifecycle id project_id kind status approved_by approved_at created_by created_at updated_at',' ')
 WHEN 'daily_reports' THEN string_to_array('id project_id report_date status weather_am weather_pm notes prepared_by submitted_at reviewed_at reviewed_by created_at updated_at',' ')
 WHEN 'daily_work_items' THEN string_to_array('id daily_report_id parent_id ordinal name_vi system_vi progress_pct plan_start_date plan_end_date actual_start_date actual_end_date lag_days notes work_item_id created_at updated_at',' ')
 WHEN 'daily_photos' THEN string_to_array('id daily_report_id mime_type file_size caption uploaded_by uploaded_at',' ')
 WHEN 'daily_manpower' THEN string_to_array('id daily_report_id role_code role_name_vi headcount kind unit created_at updated_at',' ')
 WHEN 'daily_materials' THEN string_to_array('id daily_report_id material_name_vi quantity unit notes created_at updated_at',' ')
 WHEN 'daily_safety' THEN string_to_array('id daily_report_id category description status notes created_at updated_at',' ')
 WHEN 'daily_acceptance' THEN string_to_array('id daily_report_id work_item_id result quantity unit notes created_at updated_at',' ')
 WHEN 'daily_infos' THEN string_to_array('id daily_report_id notes description created_at updated_at',' ')
 WHEN 'daily_recommendations' THEN string_to_array('id daily_report_id notes description recommendation created_at updated_at',' ')
 WHEN 'manpower_plans' THEN string_to_array('id project_id week_start role_name_vi planned_headcount kind planned_unit working_days created_by notes created_at updated_at',' ')
 WHEN 'work_item_productivity' THEN string_to_array('id project_id work_item_id period_start period_end role_name_vi kind planned_output actual_output planned_headcount actual_headcount unit notes source_upload_id created_at updated_at',' ')
 WHEN 'manual_productivity_norms' THEN string_to_array('id project_id trade unit output_per_worker_day source_tag confidence owner_id source_note version created_by created_at updated_at',' ')
 WHEN 'shop_drawings' THEN string_to_array('id project_id zone_id work_item_id drawing_code name_vi name_en progress_pct status approval_date planned_submit_date actual_submit_date bql_l1_response bql_l1_date bql_l1_comment bql_l2_response bql_l2_date bql_l2_comment bql_l3_response bql_l3_date bql_l3_comment bql_l4_response bql_l4_date bql_l4_comment bql_l5_response bql_l5_date bql_l5_comment rs1_planned_date rs1_actual_date rs2_planned_date rs2_actual_date rejected_reason rejected_by rejected_at as_built_status as_built_at as_built_by as_built_notes source_sheet upload_id notes created_at updated_at',' ')
 WHEN 'materials' THEN string_to_array('id project_id zone_id work_item_id material_code name_vi name_en progress_pct procurement_status po_number po_issued_at expected_delivery_at delivered_at accepted_at accepted_by acceptance_result lifecycle_note unit quantity upload_id created_at updated_at',' ')
 WHEN 'material_submittals' THEN string_to_array('id project_id work_item_id material_id submittal_code status sla_days sla_deadline revision_number parent_submittal_id rejection_reason submitted_by approved_by submitted_date approved_date rejected_at supervisor_approval_days supervisor_deadline escalated_at physical_sample_status physical_sample_received_at physical_sample_updated_by physical_sample_note created_at updated_at',' ')
 WHEN 'contracts' THEN string_to_array('id project_id contract_no contract_name signed_date total_value status vendor_id created_at updated_at',' ')
 WHEN 'invoices' THEN string_to_array('id contract_id invoice_no invoice_date amount vat_amount status created_at updated_at',' ')
 WHEN 'payment_requests' THEN string_to_array('id invoice_id request_no request_date amount retention_amount due_date status approved_by approved_date retention_status retention_due_date retention_released_amount retention_released_at created_at updated_at',' ')
 WHEN 'payment_request_items' THEN string_to_array('id payment_request_id work_item_id amount quantity unit created_at updated_at',' ')
 WHEN 'payments' THEN string_to_array('id project_id payment_request_id contract_no invoice_no amount paid_amount retention_amount retention_held vat_amount vat_paid due_date paid_at status retention_released_amount retention_released_at created_at updated_at',' ')
 WHEN 'issues' THEN string_to_array('id project_id zone_id title body category severity status source_resource source_id owner_user_id due_date resolved_at created_at updated_at',' ')
 WHEN 'audit_log' THEN ARRAY['id','action','resource_type','resource_id','context','created_at']
 ELSE ARRAY[]::text[] END;
 IF tab='audit_log' THEN data:=jsonb_set(data,'{context}',COALESCE((SELECT jsonb_object_agg(key,value) FROM jsonb_each(CASE WHEN jsonb_typeof(data->'context')='object' THEN data->'context' ELSE '{}'::jsonb END) WHERE key=ANY(ARRAY['project_id','author','approver','self_approved','reason'])),'{}'::jsonb)); END IF;
 RETURN COALESCE((SELECT jsonb_object_agg(key,value) FROM jsonb_each(data) WHERE key=ANY(fields)),'{}'::jsonb);
END $$;
CREATE FUNCTION pmo_history_project(tab text, data jsonb) RETURNS integer LANGUAGE plpgsql STABLE AS $$
DECLARE pid integer;
BEGIN
 IF tab='projects' THEN RETURN (data->>'id')::integer; END IF;
 IF data->>'project_id' IS NOT NULL THEN RETURN (data->>'project_id')::integer; END IF;
 IF tab LIKE 'daily_%' THEN SELECT project_id INTO pid FROM daily_reports WHERE id=(data->>'daily_report_id')::integer;
 ELSIF tab='schedule_baseline_items' THEN SELECT project_id INTO pid FROM schedule_baselines WHERE id=(data->>'baseline_id')::integer;
 ELSIF tab='invoices' THEN SELECT project_id INTO pid FROM contracts WHERE id=(data->>'contract_id')::integer;
 ELSIF tab='payment_requests' THEN SELECT c.project_id INTO pid FROM invoices i JOIN contracts c ON c.id=i.contract_id WHERE i.id=(data->>'invoice_id')::integer;
 ELSIF tab='payment_request_items' THEN SELECT c.project_id INTO pid FROM payment_requests pr JOIN invoices i ON i.id=pr.invoice_id JOIN contracts c ON c.id=i.contract_id WHERE pr.id=(data->>'payment_request_id')::integer;
 END IF;
 RETURN pid;
END $$;
CREATE FUNCTION pmo_history_key(tab text, data jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN tab='schedule_baseline_items' THEN (data->>'baseline_id')||':'||(data->>'schedule_item_id') ELSE COALESCE(data->>'id',data->>'project_id') END
$$;
CREATE FUNCTION pmo_history_snapshot(tid integer,pid integer,why text,decision bigint DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE body jsonb; result bigint; n integer; prev bigint; coverage text; declared text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=pid AND tenant_id=tid) OR (NOT app_tenant_unset() AND tid<>app_current_tenant()) THEN RAISE EXCEPTION 'History project tenant mismatch'; END IF;
 PERFORM pg_advisory_xact_lock(70105,pid);
 PERFORM pmo_history_bootstrap_globals(tid,pid);
 SELECT COALESCE(MAX(version),0)+1 INTO n FROM project_history_snapshots WHERE tenant_id=tid AND project_id=pid;
 SELECT snapshot_id INTO prev FROM project_history_heads WHERE tenant_id=tid AND project_id=pid;
 SELECT dataset_scope INTO declared FROM project_metric_policies WHERE project_id=pid AND tenant_id=tid;
 coverage:=CASE WHEN declared='FULL_CLIENT' THEN 'COMPLETE' WHEN declared IN ('PARTIAL_CLIENT','DEMO_SNAPSHOT') THEN 'PARTIAL' ELSE 'UNKNOWN' END;
 WITH latest AS MATERIALIZED (
 SELECT DISTINCT ON(source_table,source_key) * FROM project_history_events WHERE tenant_id=tid AND project_id=pid AND source_table<>'audit_log' ORDER BY source_table,source_key,id DESC
 ), coverage_state AS (SELECT COALESCE((SELECT after_value->>'dataset_scope' FROM latest WHERE source_table='project_metric_policies'),'UNKNOWN') AS scope), records AS (
 SELECT CASE WHEN source_table='shop_drawings' THEN 'shop_drawings' WHEN source_table IN ('materials','material_submittals') THEN 'materials' WHEN source_table IN ('contracts','invoices','payment_requests','payment_request_items','payments') THEN 'payments' ELSE 'construction' END AS pillar,
 jsonb_build_object('source_table',source_table,'source_key',source_key,'revision',id,'content_hash',content_hash,'schema_version',schema_version,'value',after_value) AS value FROM latest WHERE operation<>'DELETE'
 ), pillars AS (
 SELECT name,COALESCE(jsonb_agg(r.value) FILTER(WHERE r.value IS NOT NULL),'[]'::jsonb) AS records FROM unnest(ARRAY['construction','shop_drawings','materials','payments']) name LEFT JOIN records r ON r.pillar=name GROUP BY name
 ) SELECT jsonb_build_object('schema_version',1,'pillars',jsonb_object_agg(name,jsonb_build_object('records',records)),'coverage',jsonb_build_object('completeness',CASE coverage_state.scope WHEN 'FULL_CLIENT' THEN 'COMPLETE' WHEN 'PARTIAL_CLIENT' THEN 'PARTIAL' WHEN 'DEMO_SNAPSHOT' THEN 'PARTIAL' ELSE 'UNKNOWN' END,'dataset_scope',coverage_state.scope,'certification_owner_id',NULL,'history_start','MIGRATION_SNAPSHOT'),'baseline_versions',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',bh.id,'baseline_id',bh.baseline_id,'version',bh.version,'content_hash',bh.content_hash)) FROM baseline_history_versions bh WHERE bh.tenant_id=tid AND bh.project_id=pid),'[]'::jsonb)) INTO body FROM pillars CROSS JOIN coverage_state GROUP BY coverage_state.scope;
 coverage:=body#>>'{coverage,completeness}';
 INSERT INTO project_history_snapshots(tenant_id,project_id,version,reason,decision_event_id,previous_snapshot_id,completeness,payload,content_hash)
 VALUES(tid,pid,n,why,decision,prev,coverage,body,encode(sha256(convert_to(body::text,'UTF8')),'hex')) RETURNING id INTO result;
 INSERT INTO project_history_heads VALUES(tid,pid,result) ON CONFLICT(tenant_id,project_id) DO UPDATE SET snapshot_id=EXCLUDED.snapshot_id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION pmo_history_snapshot(integer,integer,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pmo_history_snapshot(integer,integer,text,bigint) TO pmo_app;
CREATE FUNCTION pmo_history_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE data jsonb; olddata jsonb; newdata jsonb; pid integer; tid integer; skey text; previous bigint; actor integer; event bigint; kind text; tab text; context jsonb;
BEGIN
 data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 pid:=pmo_history_project(TG_TABLE_NAME,data);
 IF TG_TABLE_NAME='audit_log' THEN
  context:=CASE WHEN jsonb_typeof(data->'context')='object' THEN data->'context' ELSE '{}'::jsonb END;
  IF context->>'project_id' ~ '^[0-9]+$' THEN pid:=(context->>'project_id')::integer;
  ELSIF data->>'resource_type'='project' THEN pid:=(data->>'resource_id')::integer;
  ELSE
   tab:=CASE data->>'resource_type' WHEN 'schedule_item' THEN 'construction_schedule_items' WHEN 'construction_schedule_item' THEN 'construction_schedule_items' WHEN 'schedule_scenario' THEN 'schedule_scenarios' WHEN 'pillar_scenario' THEN 'pillar_scenarios' WHEN 'ai_draft' THEN 'ai_drafts' WHEN 'ai_progress_proposal' THEN 'ai_drafts' WHEN 'daily_report' THEN 'daily_reports' WHEN 'issue' THEN 'issues' WHEN 'shop_drawing' THEN 'shop_drawings' WHEN 'material' THEN 'materials' WHEN 'payment' THEN 'payments' WHEN 'contract' THEN 'contracts' ELSE NULL END;
   SELECT project_id INTO pid FROM project_history_events WHERE tenant_id=(data->>'tenant_id')::integer AND source_table=tab AND source_key=data->>'resource_id' ORDER BY id DESC LIMIT 1;
  END IF;
 END IF;
 IF pid IS NULL THEN SELECT project_id INTO pid FROM project_history_events WHERE source_table=TG_TABLE_NAME AND source_key=pmo_history_key(TG_TABLE_NAME,data) ORDER BY id DESC LIMIT 1; END IF;
 IF pid IS NULL THEN RETURN COALESCE(NEW,OLD); END IF;
 SELECT tenant_id INTO tid FROM projects WHERE id=pid;
 -- Cascaded deletes may run after the parent vanished; prior revision retains scope.
 skey:=pmo_history_key(TG_TABLE_NAME,data);
 IF tid IS NULL THEN SELECT tenant_id,project_id INTO tid,pid FROM project_history_events WHERE source_table=TG_TABLE_NAME AND source_key=skey ORDER BY id DESC LIMIT 1; END IF;
 IF tid IS NULL THEN RETURN COALESCE(NEW,OLD); END IF;
 IF data->>'tenant_id' IS NOT NULL AND (data->>'tenant_id')::integer<>tid THEN RAISE EXCEPTION 'Source tenant mismatch'; END IF;
 IF TG_OP='UPDATE' AND pmo_history_project(TG_TABLE_NAME,to_jsonb(OLD)) IS DISTINCT FROM pid THEN RAISE EXCEPTION 'Moving historical sources between projects is prohibited'; END IF;
 IF NOT app_tenant_unset() AND tid<>app_current_tenant() THEN RAISE EXCEPTION 'History tenant mismatch'; END IF;
 IF current_setting('app.history_actor',true) ~ '^[0-9]+$' THEN actor:=current_setting('app.history_actor',true)::integer; END IF;
 IF actor IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users WHERE id=actor AND tenant_id=tid) THEN RAISE EXCEPTION 'History actor tenant mismatch'; END IF;
 kind:=CASE WHEN actor IS NOT NULL THEN 'USER' WHEN current_setting('app.history_request',true) IS NOT NULL AND current_setting('app.history_request',true)<>'' THEN 'SYSTEM' ELSE 'UNKNOWN' END;
 IF TG_TABLE_NAME='audit_log' THEN
  actor:=(data->>'user_id')::integer;kind:=CASE WHEN actor IS NULL THEN 'UNKNOWN' ELSE 'USER' END;
  data:=jsonb_set(data,'{context}',COALESCE((SELECT jsonb_object_agg(key,value) FROM jsonb_each(COALESCE(context,'{}'::jsonb)) WHERE key=ANY(ARRAY['project_id','author','approver','self_approved','reason'])),'{}'::jsonb));
 END IF;
 olddata:=CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN pmo_history_value(TG_TABLE_NAME,to_jsonb(OLD)) ELSE NULL END;
 newdata:=CASE WHEN TG_OP<>'DELETE' THEN pmo_history_value(TG_TABLE_NAME,data) ELSE NULL END;
 IF TG_OP='UPDATE' AND olddata=newdata THEN RETURN NEW; END IF;
 SELECT id INTO previous FROM project_history_events WHERE tenant_id=tid AND project_id=pid AND source_table=TG_TABLE_NAME AND source_key=skey ORDER BY id DESC LIMIT 1;
 INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,before_value,after_value,content_hash,previous_revision,actor_id,actor_kind,correlation_id)
 VALUES(tid,pid,TG_TABLE_NAME,skey,TG_OP,olddata,newdata,encode(sha256(convert_to(COALESCE(newdata,olddata)::text,'UTF8')),'hex'),previous,actor,kind,NULLIF(current_setting('app.history_request',true),'')) RETURNING id INTO event;
 IF TG_TABLE_NAME='audit_log' AND data->>'action' IN ('APPLY','ROLLBACK','AI_PROPOSAL_APPLY','AI_PROPOSAL_ROLLBACK','AI_DRAFT_APPROVE','BASELINE_CREATE','BASELINE_RESTORE') THEN PERFORM pmo_history_snapshot(tid,pid,'APPROVAL_DECISION',event); END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'projects',pmo_history_key('projects',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM projects t JOIN projects p ON p.id=pmo_history_project('projects',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('projects',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON projects FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'construction_schedule_items',pmo_history_key('construction_schedule_items',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM construction_schedule_items t JOIN projects p ON p.id=pmo_history_project('construction_schedule_items',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('construction_schedule_items',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON construction_schedule_items FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'work_items',pmo_history_key('work_items',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM work_items t JOIN projects p ON p.id=pmo_history_project('work_items',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('work_items',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON work_items FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'schedule_links',pmo_history_key('schedule_links',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM schedule_links t JOIN projects p ON p.id=pmo_history_project('schedule_links',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('schedule_links',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON schedule_links FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'schedule_baselines',pmo_history_key('schedule_baselines',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM schedule_baselines t JOIN projects p ON p.id=pmo_history_project('schedule_baselines',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('schedule_baselines',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON schedule_baselines FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'schedule_baseline_items',pmo_history_key('schedule_baseline_items',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM schedule_baseline_items t JOIN projects p ON p.id=pmo_history_project('schedule_baseline_items',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('schedule_baseline_items',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON schedule_baseline_items FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'project_metric_policies',pmo_history_key('project_metric_policies',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM project_metric_policies t JOIN projects p ON p.id=pmo_history_project('project_metric_policies',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('project_metric_policies',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON project_metric_policies FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'activity_metric_inputs',pmo_history_key('activity_metric_inputs',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM activity_metric_inputs t JOIN projects p ON p.id=pmo_history_project('activity_metric_inputs',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('activity_metric_inputs',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON activity_metric_inputs FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'kpi_targets',pmo_history_key('kpi_targets',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM kpi_targets t JOIN projects p ON p.id=pmo_history_project('kpi_targets',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('kpi_targets',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON kpi_targets FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'schedule_scenarios',pmo_history_key('schedule_scenarios',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM schedule_scenarios t JOIN projects p ON p.id=pmo_history_project('schedule_scenarios',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('schedule_scenarios',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON schedule_scenarios FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'pillar_scenarios',pmo_history_key('pillar_scenarios',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM pillar_scenarios t JOIN projects p ON p.id=pmo_history_project('pillar_scenarios',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('pillar_scenarios',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON pillar_scenarios FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'ai_drafts',pmo_history_key('ai_drafts',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM ai_drafts t JOIN projects p ON p.id=pmo_history_project('ai_drafts',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('ai_drafts',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON ai_drafts FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_reports',pmo_history_key('daily_reports',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_reports t JOIN projects p ON p.id=pmo_history_project('daily_reports',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_reports',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_reports FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_work_items',pmo_history_key('daily_work_items',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_work_items t JOIN projects p ON p.id=pmo_history_project('daily_work_items',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_work_items',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_work_items FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_manpower',pmo_history_key('daily_manpower',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_manpower t JOIN projects p ON p.id=pmo_history_project('daily_manpower',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_manpower',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_manpower FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_materials',pmo_history_key('daily_materials',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_materials t JOIN projects p ON p.id=pmo_history_project('daily_materials',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_materials',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_materials FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_safety',pmo_history_key('daily_safety',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_safety t JOIN projects p ON p.id=pmo_history_project('daily_safety',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_safety',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_safety FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_acceptance',pmo_history_key('daily_acceptance',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_acceptance t JOIN projects p ON p.id=pmo_history_project('daily_acceptance',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_acceptance',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_acceptance FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_infos',pmo_history_key('daily_infos',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_infos t JOIN projects p ON p.id=pmo_history_project('daily_infos',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_infos',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_infos FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_recommendations',pmo_history_key('daily_recommendations',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_recommendations t JOIN projects p ON p.id=pmo_history_project('daily_recommendations',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_recommendations',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_recommendations FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
 INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'daily_photos',pmo_history_key('daily_photos',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM daily_photos t JOIN projects p ON p.id=pmo_history_project('daily_photos',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('daily_photos',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON daily_photos FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'manpower_plans',pmo_history_key('manpower_plans',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM manpower_plans t JOIN projects p ON p.id=pmo_history_project('manpower_plans',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('manpower_plans',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON manpower_plans FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'work_item_productivity',pmo_history_key('work_item_productivity',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM work_item_productivity t JOIN projects p ON p.id=pmo_history_project('work_item_productivity',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('work_item_productivity',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON work_item_productivity FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'manual_productivity_norms',pmo_history_key('manual_productivity_norms',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM manual_productivity_norms t JOIN projects p ON p.id=pmo_history_project('manual_productivity_norms',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('manual_productivity_norms',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON manual_productivity_norms FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'shop_drawings',pmo_history_key('shop_drawings',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM shop_drawings t JOIN projects p ON p.id=pmo_history_project('shop_drawings',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('shop_drawings',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON shop_drawings FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'materials',pmo_history_key('materials',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM materials t JOIN projects p ON p.id=pmo_history_project('materials',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('materials',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON materials FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'material_submittals',pmo_history_key('material_submittals',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM material_submittals t JOIN projects p ON p.id=pmo_history_project('material_submittals',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('material_submittals',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON material_submittals FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'contracts',pmo_history_key('contracts',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM contracts t JOIN projects p ON p.id=pmo_history_project('contracts',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('contracts',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON contracts FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'invoices',pmo_history_key('invoices',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM invoices t JOIN projects p ON p.id=pmo_history_project('invoices',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('invoices',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'payment_requests',pmo_history_key('payment_requests',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM payment_requests t JOIN projects p ON p.id=pmo_history_project('payment_requests',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('payment_requests',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON payment_requests FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'payment_request_items',pmo_history_key('payment_request_items',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM payment_request_items t JOIN projects p ON p.id=pmo_history_project('payment_request_items',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('payment_request_items',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON payment_request_items FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'payments',pmo_history_key('payments',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM payments t JOIN projects p ON p.id=pmo_history_project('payments',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('payments',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'issues',pmo_history_key('issues',to_jsonb(t)),'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN'
 FROM issues t JOIN projects p ON p.id=pmo_history_project('issues',to_jsonb(t)) CROSS JOIN LATERAL (SELECT pmo_history_value('issues',to_jsonb(t)) value) v;
 CREATE TRIGGER history_capture AFTER INSERT OR UPDATE OR DELETE ON issues FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind)
 SELECT p.tenant_id,p.id,'audit_log',a.id::text,'BOOTSTRAP',v.value,encode(sha256(convert_to(v.value::text,'UTF8')),'hex'),'UNKNOWN' FROM audit_log a JOIN projects p ON p.tenant_id=a.tenant_id AND (a.context->>'project_id'=p.id::text OR (a.resource_type='project' AND a.resource_id=p.id)) CROSS JOIN LATERAL (SELECT pmo_history_value('audit_log',to_jsonb(a)) value) v;
CREATE TRIGGER history_capture AFTER INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION pmo_history_capture();
CREATE TABLE baseline_history_versions (
 id bigserial PRIMARY KEY, tenant_id integer NOT NULL, project_id integer NOT NULL,
 baseline_id integer NOT NULL UNIQUE, version integer NOT NULL, schema_version integer NOT NULL DEFAULT 1,
 payload jsonb NOT NULL, content_hash text NOT NULL, observation_kind text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER baseline_history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON baseline_history_versions FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_immutable();
ALTER TABLE baseline_history_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE baseline_history_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY baseline_history_tenant ON baseline_history_versions USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
GRANT SELECT ON baseline_history_versions TO pmo_app,pmo_backup;
GRANT SELECT ON SEQUENCE baseline_history_versions_id_seq TO pmo_backup;
CREATE FUNCTION pmo_archive_baseline(bid integer,observed text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE b record; body jsonb; existing record; hashed text; result bigint;
BEGIN
 SELECT sb.*,p.tenant_id INTO b FROM schedule_baselines sb JOIN projects p ON p.id=sb.project_id WHERE sb.id=bid;
 IF NOT FOUND OR (NOT app_tenant_unset() AND b.tenant_id<>app_current_tenant()) THEN RAISE EXCEPTION 'Baseline tenant mismatch'; END IF;
 body:=jsonb_build_object('schema_version',1,'baseline_id',bid,'version',b.version,'effective_date',b.effective_date,
 'items',COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY schedule_item_id) FROM schedule_baseline_items i WHERE baseline_id=bid),'[]'::jsonb));
 hashed:=encode(sha256(convert_to(body::text,'UTF8')),'hex');
 SELECT * INTO existing FROM baseline_history_versions WHERE baseline_id=bid;
 IF FOUND THEN IF existing.content_hash<>hashed THEN RAISE EXCEPTION 'Immutable baseline content differs from live source'; END IF; RETURN existing.id; END IF;
 INSERT INTO baseline_history_versions(tenant_id,project_id,baseline_id,version,payload,content_hash,observation_kind) VALUES(b.tenant_id,b.project_id,bid,b.version,body,hashed,observed) RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION pmo_archive_baseline(integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pmo_archive_baseline(integer,text) TO pmo_app;
SELECT pmo_archive_baseline(id,'MIGRATION_SNAPSHOT') FROM schedule_baselines;

CREATE FUNCTION pmo_history_bootstrap_globals(tid integer,pid integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r record; v jsonb;
BEGIN
 FOR r IN SELECT 'site_holidays' AS tab,to_jsonb(h) AS data FROM site_holidays h WHERE h.tenant_id IS NULL OR h.tenant_id=tid
 UNION ALL SELECT 'departments',to_jsonb(d) FROM departments d WHERE d.tenant_id=tid LOOP
  IF NOT EXISTS(SELECT 1 FROM project_history_events WHERE tenant_id=tid AND project_id=pid AND source_table=r.tab AND source_key=r.data->>'id') THEN
   v:=pmo_history_value(r.tab,r.data);
   INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,after_value,content_hash,actor_kind) VALUES(tid,pid,r.tab,r.data->>'id','BOOTSTRAP',v,encode(sha256(convert_to(v::text,'UTF8')),'hex'),'UNKNOWN');
  END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION pmo_history_bootstrap_globals(integer,integer) FROM PUBLIC;
CREATE FUNCTION pmo_history_global_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE data jsonb; beforedata jsonb; afterdata jsonb; p record; previous bigint; actor integer; saved_tenant text;
BEGIN
 data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 beforedata:=CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN pmo_history_value(TG_TABLE_NAME,to_jsonb(OLD)) ELSE NULL END;
 afterdata:=CASE WHEN TG_OP<>'DELETE' THEN pmo_history_value(TG_TABLE_NAME,data) ELSE NULL END;
 IF TG_OP='UPDATE' AND beforedata=afterdata THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND to_jsonb(OLD)->>'tenant_id' IS DISTINCT FROM data->>'tenant_id' THEN RAISE EXCEPTION 'Moving historical global sources between tenants is prohibited'; END IF;
 saved_tenant:=current_setting('app.current_tenant',true);
 -- A global holiday affects all tenants. Only this definer trigger can fan out;
 -- callers retain their GUC and never receive the other tenants' records.
 IF data->>'tenant_id' IS NULL THEN PERFORM set_config('app.current_tenant','',true); END IF;
 FOR p IN SELECT id,tenant_id FROM projects WHERE data->>'tenant_id' IS NULL OR tenant_id=(data->>'tenant_id')::integer LOOP
  actor:=NULL;
  IF current_setting('app.history_actor',true) ~ '^[0-9]+$' THEN SELECT id INTO actor FROM users WHERE id=current_setting('app.history_actor',true)::integer AND tenant_id=p.tenant_id; END IF;
  SELECT id INTO previous FROM project_history_events WHERE tenant_id=p.tenant_id AND project_id=p.id AND source_table=TG_TABLE_NAME AND source_key=data->>'id' ORDER BY id DESC LIMIT 1;
  INSERT INTO project_history_events(tenant_id,project_id,source_table,source_key,operation,before_value,after_value,content_hash,previous_revision,actor_id,actor_kind,correlation_id)
  VALUES(p.tenant_id,p.id,TG_TABLE_NAME,data->>'id',TG_OP,beforedata,afterdata,encode(sha256(convert_to(COALESCE(afterdata,beforedata)::text,'UTF8')),'hex'),previous,actor,CASE WHEN actor IS NULL THEN 'UNKNOWN' ELSE 'USER' END,NULLIF(current_setting('app.history_request',true),''));
 END LOOP;
 PERFORM set_config('app.current_tenant',COALESCE(saved_tenant,''),true);
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER history_global_capture AFTER INSERT OR UPDATE OR DELETE ON site_holidays FOR EACH ROW EXECUTE FUNCTION pmo_history_global_capture();
CREATE TRIGGER history_global_capture AFTER INSERT OR UPDATE OR DELETE ON departments FOR EACH ROW EXECUTE FUNCTION pmo_history_global_capture();

SELECT pmo_history_snapshot(tenant_id,id,'MIGRATION_SNAPSHOT') FROM projects;
ALTER TABLE project_history_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_history_events FORCE ROW LEVEL SECURITY;
CREATE POLICY project_history_events_tenant ON project_history_events USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
GRANT SELECT ON project_history_events TO pmo_app,pmo_backup;
ALTER TABLE project_history_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_history_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY project_history_snapshots_tenant ON project_history_snapshots USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
GRANT SELECT ON project_history_snapshots TO pmo_app,pmo_backup;
ALTER TABLE project_history_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_history_heads FORCE ROW LEVEL SECURITY;
CREATE POLICY project_history_heads_tenant ON project_history_heads USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
GRANT SELECT ON project_history_heads TO pmo_app,pmo_backup;
ALTER TABLE qa_answer_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE qa_answer_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY qa_answer_evidence_tenant ON qa_answer_evidence USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
GRANT SELECT ON qa_answer_evidence TO pmo_app,pmo_backup;
GRANT INSERT ON qa_answer_evidence TO pmo_app;
GRANT USAGE,SELECT ON SEQUENCE qa_answer_evidence_id_seq TO pmo_app;

CREATE FUNCTION pmo_answer_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=NEW.project_id AND tenant_id=NEW.tenant_id) OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Answer evidence scope mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER answer_scope_guard BEFORE INSERT ON qa_answer_evidence FOR EACH ROW EXECUTE FUNCTION pmo_answer_scope_guard();

GRANT SELECT ON SEQUENCE project_history_events_id_seq,project_history_snapshots_id_seq,qa_answer_evidence_id_seq TO pmo_backup;

CREATE FUNCTION pmo_history_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Historical sources require row-wise deletion; TRUNCATE is prohibited'; END $$;
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON projects FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON construction_schedule_items FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON work_items FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON schedule_links FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON schedule_baselines FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON schedule_baseline_items FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON project_metric_policies FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON activity_metric_inputs FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON kpi_targets FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON schedule_scenarios FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON pillar_scenarios FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON ai_drafts FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_reports FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_work_items FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_manpower FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_materials FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_safety FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_acceptance FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_infos FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_recommendations FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON manpower_plans FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON work_item_productivity FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON manual_productivity_norms FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON shop_drawings FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON materials FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON material_submittals FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON contracts FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON invoices FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON payment_requests FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON payment_request_items FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON payments FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON issues FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();

CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON site_holidays FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON departments FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();

CREATE TRIGGER history_no_truncate BEFORE TRUNCATE ON daily_photos FOR EACH STATEMENT EXECUTE FUNCTION pmo_history_no_truncate();
