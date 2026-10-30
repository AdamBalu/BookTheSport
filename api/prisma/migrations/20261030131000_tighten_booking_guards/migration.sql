-- agent-stack:hand-sql (ADR-0010): a grant and a trigger function, not expressible in schema.prisma (T1 review L1, L2
-- of 20261030120319_customer_booking).

-- L1: the platform role (BYPASSRLS) gets the same write limit on the append-only booking history as bts_app, as
-- 20261029220354_revoke_platform_document_writes did for the audit log. DELETE stays: the platform restore replaces a
-- centre's rows.
REVOKE UPDATE ON booking_event FROM bts_platform;                        -- append-only booking history (BKG-10)

-- L2 (ADR-0007): a native booking cannot become imported history either (it would leave the XC-7 exclusion and turn
-- immutable), and the function resolves names from pg_catalog first. Only the platform restore (bts_platform with
-- app.platform_restore on, platform-administration design §14) writes imported history rows.
CREATE OR REPLACE FUNCTION booking_imported_history_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$ BEGIN
  IF current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF OLD.origin = 'imported_history' THEN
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
REVOKE EXECUTE ON FUNCTION booking_imported_history_guard() FROM PUBLIC;
