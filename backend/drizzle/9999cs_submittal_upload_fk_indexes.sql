-- 9999cs_submittal_upload_fk_indexes.sql (rank 98)
-- Batch E (vòng 5 §11.14 + lineage): submittals thêm upload_id để dòng v2
-- song sinh từ ingestor truy được về file nguồn (trước đây chỉ legacy có);
-- index cho các FK nóng còn thiếu (đo từ pg_constraint trên DB thật: khoá
-- ngoại không có index đỡ đầu khiến filter/join theo cột đó seq-scan).

ALTER TABLE submittals ADD COLUMN IF NOT EXISTS upload_id integer REFERENCES file_uploads(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ai_drafts_project_idx ON ai_drafts (project_id);
CREATE INDEX IF NOT EXISTS ai_answer_jobs_project_idx ON ai_answer_jobs (project_id);
CREATE INDEX IF NOT EXISTS attention_digest_runs_project_idx ON attention_digest_runs (project_id);
CREATE INDEX IF NOT EXISTS correspondences_submittal_idx ON correspondences (submittal_id);
CREATE INDEX IF NOT EXISTS daily_work_items_activity_idx ON daily_work_items (activity_id);
CREATE INDEX IF NOT EXISTS drawing_revisions_upload_idx ON drawing_revisions (upload_id);
CREATE INDEX IF NOT EXISTS drawing_sheets_zone_idx ON drawing_sheets (zone_id);
CREATE INDEX IF NOT EXISTS erp_push_log_project_idx ON erp_push_log (project_id);
CREATE INDEX IF NOT EXISTS file_uploads_project_idx ON file_uploads (project_id);
CREATE INDEX IF NOT EXISTS goods_receipts_warehouse_idx ON goods_receipts (warehouse_id);
CREATE INDEX IF NOT EXISTS issues_owner_idx ON issues (owner_user_id);
CREATE INDEX IF NOT EXISTS material_submittals_work_item_idx ON material_submittals (work_item_id);
CREATE INDEX IF NOT EXISTS materials_work_item_idx ON materials (work_item_id);
CREATE INDEX IF NOT EXISTS ncrs_owner_idx ON ncrs (owner_id);
CREATE INDEX IF NOT EXISTS payments_vendor_idx ON payments (vendor_id);
CREATE INDEX IF NOT EXISTS pillar_scenarios_baseline_before_idx ON pillar_scenarios (baseline_before_id);
CREATE INDEX IF NOT EXISTS pillar_scenarios_baseline_after_idx ON pillar_scenarios (baseline_after_id);
CREATE INDEX IF NOT EXISTS planner_department_deadlines_draft_idx ON planner_department_deadlines (draft_id);
CREATE INDEX IF NOT EXISTS submittals_upload_idx ON submittals (upload_id);
