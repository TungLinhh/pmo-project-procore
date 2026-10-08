-- Attempt telemetry and cross-instance admission for free and paid calls.
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS generation_id TEXT;
--> statement-breakpoint
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS actual_cost_usd NUMERIC;
--> statement-breakpoint
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS request_id TEXT;
--> statement-breakpoint
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS attempt INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE ai_index_state ADD COLUMN IF NOT EXISTS backfill_owner TEXT;
--> statement-breakpoint
ALTER TABLE ai_index_state ADD COLUMN IF NOT EXISTS backfill_expires_at TIMESTAMP;
--> statement-breakpoint
ALTER TABLE ai_index_state ADD COLUMN IF NOT EXISTS embedded_rows INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE ai_index_state ADD COLUMN IF NOT EXISTS total_rows INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ai_request_slots (
  id TEXT PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  expires_at TIMESTAMP NOT NULL,
  released_at TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ai_request_slots_tenant_time_idx ON ai_request_slots (tenant_id, created_at);
--> statement-breakpoint
ALTER TABLE ai_request_slots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ai_request_slots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_request_slots_tenant_isolation ON ai_request_slots
  USING (app_tenant_unset() OR tenant_id = app_current_tenant())
  WITH CHECK (app_tenant_unset() OR tenant_id = app_current_tenant());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_request_slots TO pmo_app;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmo_backup') THEN
    GRANT SELECT ON ai_request_slots TO pmo_backup;
  END IF;
END $$;
--> statement-breakpoint
-- Replace only the retired seeded fallback, preserving unrelated routing choices.
UPDATE ai_provider_configs SET model = 'nvidia/nemotron-3.5-lightning:free'
WHERE provider = 'openrouter' AND purpose = 'chat' AND model = 'stealth/space-bunny-alpha'
  AND NOT EXISTS (SELECT 1 FROM ai_provider_configs newer
    WHERE newer.tenant_id = ai_provider_configs.tenant_id AND newer.provider = 'openrouter'
      AND newer.purpose = 'chat' AND newer.model = 'nvidia/nemotron-3.5-lightning:free');
