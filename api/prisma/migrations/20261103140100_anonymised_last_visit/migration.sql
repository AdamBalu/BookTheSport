-- agent-stack:hand-sql (data migration design §10.3; review of a4d6416a, M1). An anonymised profile holds no date of when
-- its person was last seen. The backfill of 20261103120000_imported_last_visit copied last_activity_at of imported profiles
-- the source had anonymised, and the import wrote the source's last visit into last_activity_at of those rows: both go. A
-- signed-in profile's last_activity_at is a sign-in of ours and stays, as the backfill left it. RLS is on, so the owner
-- writes each centre under its own app.centre_id.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT id FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    UPDATE customer_profile p
    SET imported_last_visit_at = NULL, updated_at = now()
    WHERE p.centre_id = c.id AND p.anonymised_at IS NOT NULL AND p.imported_last_visit_at IS NOT NULL;
    UPDATE customer_profile p
    SET last_activity_at = NULL, updated_at = now()
    WHERE p.centre_id = c.id AND p.anonymised_at IS NOT NULL AND p.user_account_id IS NULL
      AND p.last_activity_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM import_external_ref x
                  WHERE x.centre_id = c.id AND x.entity_type = 'customer_profile' AND x.entity_id = p.id::text);
  END LOOP;
END
$$;
