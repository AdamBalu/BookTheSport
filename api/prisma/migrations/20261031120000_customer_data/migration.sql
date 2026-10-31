-- agent-stack:hand-sql (customer-data-gdpr design §3.2, §3.3; ADR-0010, ADR-0018, ADR-0059). bts_customer_erasure is
-- provisioned outside migrations, like bts_customer_search (dev: docker/postgres/init/01-roles.sql; tests:
-- test/pglite-db.ts, test/config/pg-global-setup.ts): BYPASSRLS needs a superuser. No profile may carry deleted_at yet:
-- from here on it means "anonymised", under the CHECK below.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_customer_erasure') THEN
    RAISE EXCEPTION 'role bts_customer_erasure must be provisioned first (.wiki/dev-environment.md)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_customer_erasure'
                 AND NOT rolsuper AND NOT rolcanlogin AND rolbypassrls) THEN
    RAISE EXCEPTION 'role bts_customer_erasure must be NOLOGIN, NOSUPERUSER and BYPASSRLS';
  END IF;
  -- ALTER ... OWNER TO needs membership of the new owner unless the migrating role is a superuser.
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     AND NOT pg_has_role(current_user, 'bts_customer_erasure', 'MEMBER') THEN
    RAISE EXCEPTION 'the migration role must be a member of bts_customer_erasure (.wiki/dev-environment.md)';
  END IF;
  IF EXISTS (SELECT 1 FROM customer_profile WHERE deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'customer_profile has soft-deleted rows, which the customer_profile_anonymised CHECK would refuse';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "centre_settings" ADD COLUMN     "anonymise_after_months" INTEGER NOT NULL DEFAULT 36;

-- AlterTable
ALTER TABLE "customer_profile" ADD COLUMN     "anonymised_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_activity_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "identity_user_account" ADD COLUMN     "erased_at" TIMESTAMPTZ(3),
ADD COLUMN     "erasure_requested_at" TIMESTAMPTZ(3);

-- The database itself refuses a half-anonymised profile. deleted_at moves with anonymised_at, so the search function and
-- customer_profile_not_live skip an anonymised profile with no change (design §2.2).
ALTER TABLE customer_profile ADD CONSTRAINT customer_profile_anonymised CHECK (
  (anonymised_at IS NULL) = (deleted_at IS NULL)
  AND (anonymised_at IS NULL OR (
    email_normalized IS NULL AND phone_e164 IS NULL AND phone_raw IS NULL AND user_account_id IS NULL
    AND blocked_at IS NULL AND block_reason IS NULL AND blocked_by_staff_id IS NULL
  ))
);
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_anonymise_range
  CHECK (anonymise_after_months BETWEEN 12 AND 120);
ALTER TABLE identity_user_account ADD CONSTRAINT identity_user_account_erasure
  CHECK (erased_at IS NULL OR erasure_requested_at IS NOT NULL);

-- The two tenant-crossing functions (design §3.3), as bts_customer_erasure with column grants only. Why a role of its
-- own: the search role must never be able to update anything. booking_event stays append-only for bts_app. The filter on
-- actor_account_id is one column beyond the design's grant list: without it a retry would rewrite rows and miscount.
GRANT USAGE ON SCHEMA public TO bts_customer_erasure;
GRANT SELECT (centre_id, user_account_id, anonymised_at, merged_into_id) ON customer_profile TO bts_customer_erasure;
GRANT SELECT (user_account_id, deactivated_at, deleted_at) ON identity_staff_member TO bts_customer_erasure;
GRANT SELECT (id, centre_id, booker_profile_id) ON booking TO bts_customer_erasure;
GRANT SELECT (centre_id, booking_id, actor_kind, actor_account_id) ON booking_event TO bts_customer_erasure;
GRANT UPDATE (actor_account_id) ON booking_event TO bts_customer_erasure;

-- GDPR-4: the centres with a live profile linked to this account, and any active membership. Only this account's rows.
CREATE FUNCTION app_account_erasure_state(p_account uuid)
  RETURNS TABLE (centre_ids uuid[], active_staff boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
  SELECT
    COALESCE(
      (SELECT array_agg(DISTINCT p.centre_id ORDER BY p.centre_id)
       FROM customer_profile p
       WHERE p.user_account_id = p_account AND p.anonymised_at IS NULL AND p.merged_into_id IS NULL),
      ARRAY[]::uuid[]
    ),
    EXISTS (
      SELECT 1 FROM identity_staff_member s
      WHERE s.user_account_id = p_account AND s.deactivated_at IS NULL AND s.deleted_at IS NULL
    )
$$;

-- A customer's own account id on append-only history would tie an anonymised profile to the login kept for another
-- centre; the FK's SetNull fires only when the account goes (design §13.1). Staff rows are never touched, and the tenant
-- predicate is applied here on both tables: app.centre_id unset -> nothing (fail closed).
CREATE FUNCTION app_detach_customer_booking_events(p_profile_ids uuid[]) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
DECLARE
  p_centre uuid := NULLIF(current_setting('app.centre_id', true), '')::uuid;
  detached integer;
BEGIN
  UPDATE booking_event e
  SET actor_account_id = NULL
  FROM booking b
  WHERE e.centre_id = p_centre AND b.centre_id = p_centre AND e.booking_id = b.id
    AND e.actor_kind = 'customer' AND e.actor_account_id IS NOT NULL
    AND b.booker_profile_id = ANY (p_profile_ids);
  GET DIAGNOSTICS detached = ROW_COUNT;
  RETURN detached;
END
$$;

REVOKE ALL ON FUNCTION app_account_erasure_state(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_detach_customer_booking_events(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_account_erasure_state(uuid) TO bts_app, bts_platform;
GRANT EXECUTE ON FUNCTION app_detach_customer_booking_events(uuid[]) TO bts_app, bts_platform;
-- The new owner needs CREATE on the function's schema for the ownership change only; it never keeps it.
GRANT CREATE ON SCHEMA public TO bts_customer_erasure;
ALTER FUNCTION app_account_erasure_state(uuid) OWNER TO bts_customer_erasure;
ALTER FUNCTION app_detach_customer_booking_events(uuid[]) OWNER TO bts_customer_erasure;
REVOKE CREATE ON SCHEMA public FROM bts_customer_erasure;

-- The login's removal, a resumable state machine (design §2.4): `request` (sign-ins refused from here), `strip` (the
-- e-mail is free, the subject stays so stale tokens are still refused), `erased` (the Keycloak user is gone), `remove` (at
-- least 24 h later, longer than any token). A deactivated membership (Restrict) keeps the row as a nameless anchor, with
-- no subject a token could carry. Each step is safe to repeat, and each step before it must have run.
GRANT DELETE ON identity_user_account TO bts_identity_writer;
CREATE FUNCTION app_account_erasure(p_account uuid, p_step text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  SET TimeZone = 'UTC'
  AS $$
DECLARE
  account identity_user_account%ROWTYPE;
  tombstone text := 'deleted+' || p_account::text || '@invalid';
BEGIN
  IF p_step IS NULL OR p_step NOT IN ('request', 'strip', 'erased', 'remove') THEN
    RAISE EXCEPTION 'app_account_erasure has no step %', p_step;
  END IF;
  SELECT * INTO account FROM identity_user_account WHERE id = p_account FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'app_account_erasure found no account';
  END IF;
  IF p_step = 'request' THEN
    UPDATE identity_user_account SET erasure_requested_at = now(), updated_at = now()
    WHERE id = p_account AND erasure_requested_at IS NULL;
    RETURN;
  END IF;
  IF account.erasure_requested_at IS NULL THEN
    RAISE EXCEPTION 'app_account_erasure: step % before the request', p_step;
  END IF;
  IF p_step = 'strip' THEN
    UPDATE identity_user_account SET email = tombstone, first_name = NULL, last_name = NULL, updated_at = now()
    WHERE id = p_account AND (email, first_name, last_name) IS DISTINCT FROM (tombstone, NULL::text, NULL::text);
    RETURN;
  END IF;
  IF account.email <> tombstone THEN
    RAISE EXCEPTION 'app_account_erasure: step % before the strip', p_step;
  END IF;
  IF p_step = 'erased' THEN
    UPDATE identity_user_account SET erased_at = now(), updated_at = now()
    WHERE id = p_account AND erased_at IS NULL;
    RETURN;
  END IF;
  IF account.erased_at IS NULL OR account.erased_at > now() - interval '24 hours' THEN
    RAISE EXCEPTION 'app_account_erasure: remove only 24 hours after the erasure';
  END IF;
  BEGIN
    DELETE FROM identity_user_account WHERE id = p_account;
  EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
    UPDATE identity_user_account SET keycloak_subject = 'deleted:' || p_account::text, updated_at = now()
    WHERE id = p_account AND keycloak_subject <> 'deleted:' || p_account::text;
  END;
END
$$;
REVOKE ALL ON FUNCTION app_account_erasure(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_account_erasure(uuid, text) TO bts_app, bts_platform;
-- The new owner needs CREATE on the function's schema for the ownership change only; it never keeps it.
GRANT CREATE ON SCHEMA public TO bts_identity_writer;
ALTER FUNCTION app_account_erasure(uuid, text) OWNER TO bts_identity_writer;
REVOKE CREATE ON SCHEMA public FROM bts_identity_writer;

-- A subject in erasure cannot sync: a still-valid access token must neither re-create the mirror nor onboard again
-- (design §2.4). The body is 20261030081924's, plus this first check, which reads under a row lock: a sync racing the
-- request waits for it and sees it, and a request waits for a sync already in flight, so the upsert cannot write the old
-- e-mail back over a strip. The upsert below takes the same lock anyway. CREATE OR REPLACE keeps the owner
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
  requested timestamptz;
BEGIN
  SELECT erasure_requested_at INTO requested FROM identity_user_account WHERE keycloak_subject = $1 FOR NO KEY UPDATE;
  IF requested IS NOT NULL THEN
    RAISE EXCEPTION 'this account is being erased' USING ERRCODE = 'BTS01';
  END IF;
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
