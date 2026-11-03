-- AlterTable
ALTER TABLE "customer_profile" ADD COLUMN     "imported_last_visit_at" TIMESTAMPTZ(3);

-- Hand-appended backfill: a profile that came from an import and was never signed in to holds the source's last visit in
-- last_activity_at, as the import wrote it; a signed-in one holds a sign-in there, which is no visit, so it stays empty.
-- RLS is on, so the owner writes each centre under its own app.centre_id.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT id FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    UPDATE customer_profile p
    SET imported_last_visit_at = p.last_activity_at, updated_at = now()
    WHERE p.centre_id = c.id AND p.user_account_id IS NULL AND p.last_activity_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM import_external_ref x
                  WHERE x.centre_id = c.id AND x.entity_type = 'customer_profile' AND x.entity_id = p.id::text);
  END LOOP;
END
$$;
