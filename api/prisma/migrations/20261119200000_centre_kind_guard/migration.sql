-- This is an empty migration.

-- agent-stack:hand-sql (trial design §5.2, review LOW 4): no trigger in schema.prisma. A real centre never becomes a
-- trial: the purge and its definer function trust `kind = 'trial'`, so a standard centre turned into one could be
-- purged. Only standard → trial is refused; a converted trial (trial → standard, design §4.4) stays possible.
CREATE FUNCTION centre_kind_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.kind = 'standard' AND NEW.kind = 'trial' THEN
    RAISE EXCEPTION 'centre_kind_guard: a standard centre never becomes a trial'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER centre_kind_guard
  BEFORE UPDATE OF kind ON centre
  FOR EACH ROW EXECUTE FUNCTION centre_kind_guard();
