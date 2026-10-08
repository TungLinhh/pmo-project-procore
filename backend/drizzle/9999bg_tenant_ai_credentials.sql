-- Tenant-owned write-only provider secrets. Encryption master key stays outside PostgreSQL.
CREATE TABLE ai_provider_credentials (
 tenant_id integer NOT NULL REFERENCES tenants(id),
 provider text NOT NULL CHECK(provider='openrouter'),
 encrypted_key text NOT NULL CHECK(encrypted_key LIKE 'enc:v1:%'),
 updated_by integer NOT NULL REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,provider)
);
ALTER TABLE ai_provider_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_provider_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON ai_provider_credentials USING(app_tenant_unset() OR tenant_id=app_current_tenant()) WITH CHECK(app_tenant_unset() OR tenant_id=app_current_tenant());
CREATE FUNCTION ai_credential_tenant_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Credential actor tenant mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_credential_tenant_guard BEFORE INSERT OR UPDATE ON ai_provider_credentials FOR EACH ROW EXECUTE FUNCTION ai_credential_tenant_guard();
GRANT SELECT,INSERT,UPDATE,DELETE ON ai_provider_credentials TO pmo_app;
GRANT SELECT ON ai_provider_credentials TO pmo_backup;
