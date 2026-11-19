-- This is an empty migration.

-- agent-stack:hand-sql (trial design §4.3, §5.2): the purge of an expired trial centre, not expressible in schema.prisma.

-- The two append-only tables, where bts_platform has no DELETE: only this function deletes there, and only for a trial
-- centre the purge may take — suspended and past its expiry plus the caller's grace (TRIAL_PURGE_GRACE_DAYS), or one
-- whose signup failed. Every real centre keeps its append-only history (S10). The tenant policy is satisfied by setting
-- app.centre_id for the two deletes, so it works whether or not the owner is a superuser; the caller's value comes back.
CREATE FUNCTION app_trial_purge_append_only(p_centre uuid, p_grace_days int) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  previous text := current_setting('app.centre_id', true);
BEGIN
  IF p_centre IS NULL OR p_grace_days IS NULL OR p_grace_days < 0 THEN
    RAISE EXCEPTION 'app_trial_purge_append_only needs a centre and a grace of zero or more days';
  END IF;
  PERFORM 1 FROM centre c
  WHERE c.id = p_centre AND c.kind = 'trial'
    AND ((c.status = 'suspended' AND c.trial_expires_at + make_interval(days => p_grace_days) < now())
         OR EXISTS (SELECT 1 FROM platform_trial_signup s WHERE s.centre_id = c.id AND s.status = 'failed'))
  FOR UPDATE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'app_trial_purge_append_only: centre % is not a trial past its expiry and grace', p_centre
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.centre_id', p_centre::text, true);
  DELETE FROM audit_log_entry WHERE centre_id = p_centre;
  DELETE FROM audit_personal_data_access WHERE centre_id = p_centre;
  PERFORM set_config('app.centre_id', coalesce(previous, ''), true);
END $$;
REVOKE EXECUTE ON FUNCTION app_trial_purge_append_only(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_trial_purge_append_only(uuid, int) TO bts_platform;

-- The guards that let a restore through (bts_platform with app.platform_restore on) let the trial purge through too
-- (bts_platform with app.trial_purge on), but only for a row of a trial centre: a real centre's guards always hold.
CREATE OR REPLACE FUNCTION billing_document_immutable_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  retention_over boolean := OLD.retain_until IS NOT NULL AND OLD.retain_until < current_date;
BEGIN
  IF current_user = 'bts_platform' AND (current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on'
     OR (current_setting('app.trial_purge', true) IS NOT DISTINCT FROM 'on'
         AND EXISTS (SELECT 1 FROM centre c WHERE c.id = OLD.centre_id AND c.kind = 'trial'))) THEN
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - ARRAY['document_id', 'rendered_at', 'buyer', 'updated_at']
     IS DISTINCT FROM to_jsonb(OLD) - ARRAY['document_id', 'rendered_at', 'buyer', 'updated_at']
    OR (OLD.rendered_at IS NOT NULL AND NEW.rendered_at IS DISTINCT FROM OLD.rendered_at)
    OR (OLD.document_id IS NOT NULL AND NEW.document_id IS DISTINCT FROM OLD.document_id
        AND NOT (NEW.document_id IS NULL AND retention_over))
    OR (NEW.buyer IS DISTINCT FROM OLD.buyer AND NOT (NEW.buyer IS NULL AND retention_over))
  THEN
    RAISE EXCEPTION 'billing_document_immutable: an issued document cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION booking_imported_history_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$ BEGIN
  IF current_user = 'bts_platform' AND (current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on'
     OR (current_setting('app.trial_purge', true) IS NOT DISTINCT FROM 'on'
         AND EXISTS (SELECT 1 FROM centre c WHERE c.id = OLD.centre_id AND c.kind = 'trial'))) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF OLD.origin = 'imported_history' THEN
    IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - '{booker_profile_id,updated_at,updated_by}'::text[]
        = to_jsonb(OLD) - '{booker_profile_id,updated_at,updated_by}'::text[]
        AND NEW.booker_profile_id = (SELECT p.merged_into_id FROM customer_profile p
                                     WHERE p.centre_id = OLD.centre_id AND p.id = OLD.booker_profile_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'booking_imported_history_immutable: an imported history booking cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.origin = 'imported_history' THEN
    RAISE EXCEPTION 'booking_imported_history_immutable: a booking cannot become imported history'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION number_series_only_up_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user = 'bts_platform' AND (current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on'
     OR (current_setting('app.trial_purge', true) IS NOT DISTINCT FROM 'on'
         AND EXISTS (SELECT 1 FROM centre c WHERE c.id = OLD.centre_id AND c.kind = 'trial'))) THEN
    RETURN NEW;
  END IF;
  IF NEW.next_number < OLD.next_number AND NEW.year <= OLD.year THEN
    RAISE EXCEPTION 'number_series_only_up: a number goes down only with a higher year'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION product_gift_voucher_code_once_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user = 'bts_platform' AND (current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on'
     OR (current_setting('app.trial_purge', true) IS NOT DISTINCT FROM 'on'
         AND EXISTS (SELECT 1 FROM centre c WHERE c.id = OLD.centre_id AND c.kind = 'trial'))) THEN
    RETURN NEW;
  END IF;
  IF OLD.code_hash IS NOT NULL AND NEW.code_hash IS DISTINCT FROM OLD.code_hash THEN
    RAISE EXCEPTION 'product_gift_voucher_code_once: a voucher code cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION product_pass_allowance_not_overdrawn_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user = 'bts_platform' AND (current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on'
     OR (current_setting('app.trial_purge', true) IS NOT DISTINCT FROM 'on'
         AND EXISTS (SELECT 1 FROM centre c WHERE c.id = NEW.centre_id AND c.kind = 'trial'))) THEN
    RETURN NULL;
  END IF;
  IF (SELECT a.uses_granted + coalesce(sum(u.delta), 0)
      FROM product_pass_allowance a
      LEFT JOIN product_pass_use u ON u.centre_id = a.centre_id AND u.allowance_id = a.id
      WHERE a.centre_id = NEW.centre_id AND a.id = NEW.allowance_id
      GROUP BY a.uses_granted) < 0 THEN
    RAISE EXCEPTION 'product_pass_allowance_not_overdrawn: allowance % has too few uses left', NEW.allowance_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
