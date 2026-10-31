-- An invariant, not data: every centre has its three series, as new centres get in PlatformCentresService.create
-- (defaultNumberSeriesRows). RLS is already on, so the owner writes each centre under its own app.centre_id.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN SELECT id, timezone FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    INSERT INTO billing_number_series (id, centre_id, kind, pattern, year, start_number, next_number, updated_at)
    SELECT gen_random_uuid(), c.id, v.kind::billing_document_kind, v.pattern,
           EXTRACT(YEAR FROM now() AT TIME ZONE c.timezone)::int, 1, 1, now()
    FROM (VALUES ('receipt', 'D{YYYY}-{NNNNN}'), ('invoice', 'F{YYYY}-{NNNN}'), ('credit_note', 'O{YYYY}-{NNNN}')) AS v(kind, pattern)
    ON CONFLICT (centre_id, kind) DO NOTHING;
  END LOOP;
END $$;
