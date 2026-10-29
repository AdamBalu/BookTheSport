-- agent-stack:hand-sql (ADR-0010): hardening of the tenancy helpers, not expressible in schema.prisma.
-- Pin search_path so neither helper resolves an object an untrusted schema could shadow.
CREATE OR REPLACE FUNCTION app_current_centre_id() RETURNS uuid LANGUAGE sql STABLE
  SET search_path = pg_catalog, public
  AS $$ SELECT nullif(current_setting('app.centre_id', true), '')::uuid $$;      -- '' after a reset must not throw
CREATE OR REPLACE FUNCTION app_enable_tenant_rls(tbl regclass) RETURNS void LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $$ BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (centre_id = (SELECT app_current_centre_id())) WITH CHECK (centre_id = (SELECT app_current_centre_id()))', tbl);
END $$;
-- Only migrations (the owner) enable RLS; the runtime roles never call it.
REVOKE EXECUTE ON FUNCTION app_enable_tenant_rls(regclass) FROM PUBLIC;
-- No role but the owner creates objects in public (already the default since PostgreSQL 15; explicit for older clusters).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
