-- 9999cv_audit_log_immutable.sql (rank 101)
-- Hardens audit_log into an append-only ledger at the PostgreSQL trigger layer:
--   - UPDATE is blocked unconditionally for EVERY role (including table owner).
--   - DELETE and TRUNCATE are blocked unconditionally for pmo_app (the runtime
--     application pool), with no GUC bypass.
--   - Table-owner maintenance deletes (retention policy / scratch test cleanup)
--     remain possible ONLY outside pmo_app.
--   - pmo_backup SELECT grant is reaffirmed for pg_dump.

CREATE OR REPLACE FUNCTION pmo_audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'audit_log is append-only; UPDATE is prohibited' USING ERRCODE = '42501';
  END IF;
  IF (TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE') AND current_user = 'pmo_app' THEN
    RAISE EXCEPTION 'audit_log is append-only for pmo_app; % is prohibited', TG_OP USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_log_immutable_trg ON public.audit_log;
CREATE TRIGGER audit_log_immutable_trg
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION pmo_audit_log_immutable();
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_log_no_truncate_trg ON public.audit_log;
CREATE TRIGGER audit_log_no_truncate_trg
  BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION pmo_audit_log_immutable();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmo_backup') THEN
    GRANT SELECT ON public.audit_log TO pmo_backup;
  END IF;
END $$;
