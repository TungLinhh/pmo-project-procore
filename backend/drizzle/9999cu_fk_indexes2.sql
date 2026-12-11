-- 9999cu_fk_indexes2.sql (rank 100)
-- Batch E §11.14 nốt phần FK nóng còn thiếu index (đo từ pg_constraint trên
-- DB thật): chủ yếu zone_id/work_item_id trên các bảng hay lọc theo khu vực
-- và cây, project_id/project-scope của planner, baseline/snapshot links.

CREATE INDEX IF NOT EXISTS submittals_zone_idx ON submittals (zone_id);
CREATE INDEX IF NOT EXISTS issues_zone_idx ON issues (zone_id);
CREATE INDEX IF NOT EXISTS rfis_zone_idx ON rfis (zone_id);
CREATE INDEX IF NOT EXISTS work_items_zone_idx ON work_items (zone_id);
CREATE INDEX IF NOT EXISTS generic_sheets_zone_idx ON generic_sheets (zone_id);
CREATE INDEX IF NOT EXISTS qa_inspections_zone_idx ON qa_inspections (zone_id);
CREATE INDEX IF NOT EXISTS csi_work_item_idx ON construction_schedule_items (work_item_id);
CREATE INDEX IF NOT EXISTS shop_drawings_work_item_idx ON shop_drawings (work_item_id);
CREATE INDEX IF NOT EXISTS daily_work_items_work_item_idx ON daily_work_items (work_item_id);
CREATE INDEX IF NOT EXISTS daily_manpower_work_item_idx ON daily_manpower (work_item_id);
CREATE INDEX IF NOT EXISTS daily_acceptance_work_item_idx ON daily_acceptance (work_item_id);
CREATE INDEX IF NOT EXISTS qa_inspections_work_item_idx ON qa_inspections (work_item_id);
CREATE INDEX IF NOT EXISTS rfis_work_item_idx ON rfis (work_item_id);
CREATE INDEX IF NOT EXISTS purchase_orders_mr_idx ON purchase_orders (material_request_id);
CREATE INDEX IF NOT EXISTS erp_push_log_profile_idx ON erp_push_log (profile_id);
CREATE INDEX IF NOT EXISTS planner_kpi_bindings_department_idx ON planner_kpi_bindings (department_id);
CREATE INDEX IF NOT EXISTS approval_instances_chain_idx ON approval_instances (chain_id);
CREATE INDEX IF NOT EXISTS ai_decisions_evidence_idx ON ai_decisions (evidence_id);
CREATE INDEX IF NOT EXISTS project_history_heads_snapshot_idx ON project_history_heads (snapshot_id);
CREATE INDEX IF NOT EXISTS submittal_transmittals_revision_idx ON submittal_transmittals (revision_id);
CREATE INDEX IF NOT EXISTS projects_department_idx ON projects (department_id);
CREATE INDEX IF NOT EXISTS users_department_idx ON users (department_id);
CREATE INDEX IF NOT EXISTS planner_drafts_baseline_idx ON planner_drafts (baseline_id);
CREATE INDEX IF NOT EXISTS project_metric_policies_baseline_idx ON project_metric_policies (baseline_id);
CREATE INDEX IF NOT EXISTS project_period_closes_baseline_idx ON project_period_closes (baseline_id);
CREATE INDEX IF NOT EXISTS schedule_baselines_source_scenario_idx ON schedule_baselines (source_scenario_id);
CREATE INDEX IF NOT EXISTS project_suspensions_resume_draft_idx ON project_suspensions (resume_draft_id);
CREATE INDEX IF NOT EXISTS project_suspensions_snapshot_idx ON project_suspensions (snapshot_id);
CREATE INDEX IF NOT EXISTS planner_decision_sets_selected_draft_idx ON planner_decision_sets (selected_draft_id);
CREATE INDEX IF NOT EXISTS planner_recovery_certifications_project_idx ON planner_recovery_certifications (project_id);
CREATE INDEX IF NOT EXISTS rfis_respondent_idx ON rfis (respondent_id);
CREATE INDEX IF NOT EXISTS work_item_productivity_source_upload_idx ON work_item_productivity (source_upload_id);
CREATE INDEX IF NOT EXISTS boq_items_wbs_idx ON boq_items (wbs_id);
CREATE INDEX IF NOT EXISTS area_hierarchy_parent_idx ON area_hierarchy (parent_id);
