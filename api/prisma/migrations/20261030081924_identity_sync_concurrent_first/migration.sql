-- agent-stack:hand-sql (ADR-0010): concurrent first syncs of one subject (parallel GET /me right after a sign-up).
-- The loser of the INSERT race finds the row unchanged, and the SQL function's single snapshot did not see the
-- winner's row, so it returned NULL. PL/pgSQL takes a new snapshot per statement (READ COMMITTED), so the follow-up
-- SELECT sees the committed row. A loser that hits the e-mail unique index before the subject one gets 23505 although
-- the e-mail is its own; it retries once, after which the subject arbiter takes the no-op path. Any other 23505
-- (the e-mail is another subject's) is re-raised unchanged. Requires READ COMMITTED (every transaction here): under
-- REPEATABLE READ the re-read keeps the old snapshot and the race fails again. CREATE OR REPLACE keeps the owner
-- (bts_identity_writer) and the EXECUTE grants; SECURITY DEFINER and the SET clauses are restated because the
-- replacement defines them anew.
CREATE OR REPLACE FUNCTION app_sync_user_account(subject text, email text, first text, last text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  SET TimeZone = 'UTC'
  AS $$
#variable_conflict use_column
DECLARE
  account_id uuid;
BEGIN
  FOR attempt IN 1..2 LOOP
    BEGIN
      INSERT INTO identity_user_account (id, keycloak_subject, email, first_name, last_name, updated_at)
      VALUES (gen_random_uuid(), $1, lower(btrim($2)), $3, $4, now())
      ON CONFLICT (keycloak_subject) DO UPDATE
        SET email = EXCLUDED.email, first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, updated_at = now()
        WHERE (identity_user_account.email, identity_user_account.first_name, identity_user_account.last_name)
          IS DISTINCT FROM (EXCLUDED.email, EXCLUDED.first_name, EXCLUDED.last_name)
      RETURNING id INTO account_id;
      IF account_id IS NOT NULL THEN
        RETURN account_id;
      END IF;
      -- Nothing returned = the row exists unchanged: no new row version, but ON CONFLICT DO UPDATE still locks the row
      -- until the transaction ends. This statement's new snapshot sees the row.
      SELECT id INTO account_id FROM identity_user_account WHERE keycloak_subject = $1;
      IF account_id IS NOT NULL THEN
        RETURN account_id;
      END IF;
    EXCEPTION WHEN unique_violation THEN
      IF attempt = 2 OR NOT EXISTS (
        SELECT 1 FROM identity_user_account WHERE keycloak_subject = $1 AND email = lower(btrim($2))
      ) THEN
        RAISE;
      END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'app_sync_user_account found no account for the subject';
END
$$;
