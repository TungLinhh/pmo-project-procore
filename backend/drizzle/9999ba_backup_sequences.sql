-- Repair backup sequence access for migrate-only installs, including Phase 1 IDs.
-- No business rows or tenant policies change. New-table migrations still grant
-- backup SELECT explicitly for their own tables and sequences.
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmo_backup') THEN
  GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup;
 END IF;
END $$;
