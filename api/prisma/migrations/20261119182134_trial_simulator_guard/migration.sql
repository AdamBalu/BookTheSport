-- This is an empty migration.

-- agent-stack:hand-sql (trial design §1.4, §6 S6): no trigger in schema.prisma. Its own migration after
-- 20261119182117_trial_simulator_provider, because PostgreSQL cannot use a new enum value in the transaction that adds it.
-- The trial test page takes no real money, so its gateway account exists only on a trial centre. Only a change of the
-- provider or the centre is checked: archiving a converted trial's simulator account stays possible (design §4.4).
CREATE FUNCTION payment_gateway_account_trial_simulator_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.provider = 'trial_simulator'
     AND NOT EXISTS (SELECT 1 FROM centre c WHERE c.id = NEW.centre_id AND c.kind = 'trial') THEN
    RAISE EXCEPTION 'payment_gateway_account_trial_simulator: the trial simulator serves only a trial centre'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_gateway_account_trial_simulator
  BEFORE INSERT OR UPDATE OF provider, centre_id ON payment_gateway_account
  FOR EACH ROW EXECUTE FUNCTION payment_gateway_account_trial_simulator_guard();
