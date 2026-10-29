-- agent-stack:hand-sql (ADR-0010): bts_identity_writer is provisioned outside migrations, like bts_app and bts_platform
-- (dev: docker/postgres/init/01-roles.sql; tests: test/pglite-db.ts). Re-asserts the function's ownership and the
-- role's grants so they hold for a non-superuser migrator too; a no-op on a database 20261029184119 already set up.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_identity_writer') THEN
    RAISE EXCEPTION 'role bts_identity_writer must be provisioned first (.wiki/dev-environment.md)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_identity_writer' AND (rolsuper OR rolbypassrls OR rolcanlogin)) THEN
    RAISE EXCEPTION 'role bts_identity_writer must be NOLOGIN, NOSUPERUSER and NOBYPASSRLS';
  END IF;
  -- ALTER ... OWNER TO needs membership of the new owner unless the migrating role is a superuser; only a role with
  -- ADMIN on bts_identity_writer can grant it, so provisioning does (GRANT bts_identity_writer TO <migration role>).
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     AND NOT pg_has_role(current_user, 'bts_identity_writer', 'MEMBER') THEN
    RAISE EXCEPTION 'the migration role must be a member of bts_identity_writer (.wiki/dev-environment.md)';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO bts_identity_writer;
GRANT SELECT, INSERT, UPDATE ON identity_user_account TO bts_identity_writer;
-- The new owner needs CREATE on the function's schema for the ownership change only; it never keeps it.
GRANT CREATE ON SCHEMA public TO bts_identity_writer;
ALTER FUNCTION app_sync_user_account(text, text, text, text) OWNER TO bts_identity_writer;
REVOKE CREATE ON SCHEMA public FROM bts_identity_writer;
