-- agent-stack:hand-sql (ADR-0010): `app_sync_user_account` runs on every GET /me; an unchanged identity must not write
-- the row (no `updated_at` bump, no dead tuple, no row lock). CREATE OR REPLACE keeps the owner (bts_identity_writer)
-- and the EXECUTE grants; SECURITY DEFINER and the SET clauses are restated because the replacement defines them anew.
CREATE OR REPLACE FUNCTION app_sync_user_account(subject text, email text, first text, last text) RETURNS uuid
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  SET TimeZone = 'UTC'
  AS $$
  WITH upserted AS (
    INSERT INTO identity_user_account (id, keycloak_subject, email, first_name, last_name, updated_at)
    VALUES (gen_random_uuid(), $1, lower(btrim($2)), $3, $4, now())
    ON CONFLICT (keycloak_subject) DO UPDATE
      SET email = EXCLUDED.email, first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, updated_at = now()
      WHERE (identity_user_account.email, identity_user_account.first_name, identity_user_account.last_name)
        IS DISTINCT FROM (EXCLUDED.email, EXCLUDED.first_name, EXCLUDED.last_name)
    RETURNING id
  )
  -- Nothing returned = the row exists unchanged: the statement's snapshot still sees it.
  SELECT id FROM upserted
  UNION ALL
  SELECT id FROM identity_user_account WHERE keycloak_subject = $1 AND NOT EXISTS (SELECT 1 FROM upserted)
$$;
