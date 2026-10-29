-- agent-stack:hand-sql (ADR-0010): hardening of the identity sync function and the e-mail CHECKs (review of
-- 20261029182352_identity_accounts), not expressible in schema.prisma.

-- The function no longer runs as the schema owner (a superuser in dev): its owner may only read and upsert accounts.
-- Created here when absent, so an existing dev volume needs no re-init (docker/postgres/init runs on an empty one only).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_identity_writer') THEN
    CREATE ROLE bts_identity_writer NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  -- ALTER ... OWNER TO needs membership of the new owner unless the migrating role is a superuser.
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    EXECUTE format('GRANT bts_identity_writer TO %I', current_user);
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO bts_identity_writer;
GRANT SELECT, INSERT, UPDATE ON identity_user_account TO bts_identity_writer;
ALTER FUNCTION app_sync_user_account(text, text, text, text) OWNER TO bts_identity_writer;
-- pg_temp last: a temporary object can never shadow a table or function the body uses. UTC: `now()` lands in the
-- `timestamp(3)` column `updated_at` as UTC, like every Prisma write.
ALTER FUNCTION app_sync_user_account(text, text, text, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app_sync_user_account(text, text, text, text) SET TimeZone = 'UTC';

ALTER TABLE identity_user_account ADD CONSTRAINT identity_user_account_email_shape
  CHECK (email <> '' AND position('@' in email) > 1);
ALTER TABLE customer_profile ADD CONSTRAINT customer_profile_email_normalized_not_empty CHECK (email_normalized <> '');

-- Corrects the comment in 20261029182352: the series can collide with an imported numeric customer number at the
-- same centre (unique per centre); the import card decides how (open question in the accounts-sign-in plan).
COMMENT ON SEQUENCE customer_number_seq IS
  'Default customer numbers from 100001, global. Can collide with imported numeric numbers; see the import card.';
