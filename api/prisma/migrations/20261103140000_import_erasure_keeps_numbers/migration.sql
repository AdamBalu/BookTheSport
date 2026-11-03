-- agent-stack:hand-sql (data migration design §7.6, §10.3; review of a4d6416a, H1). An erasure deleted every staged row naming
-- the person, a document's too, so its number went with the row: when it was the highest of its series, the closing stage
-- raised the series only to it, and the first new document printed it a second time. bts_app may neither read nor change
-- `raw`, so it keeps the number through this function, on the owner's rights: the document's row stays, with its number and
-- its date, which name nobody, the way `scrubErased` leaves the row of someone erased before a check. Without `customer_id`
-- the row's `subject_id` is NULL, so the delete that follows leaves it, and the mark tells a later check it is an erased
-- person's (`ERASED_DOCUMENT_MARK`). The table forces RLS, so the owner, too, reaches only the transaction's centre.
CREATE FUNCTION app_import_keep_erased_numbers(p_batch_ids uuid[], p_subject_ids text[]) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
WITH kept AS (
  UPDATE import_staging."row" r
  SET raw = jsonb_strip_nulls(jsonb_build_object('number', r.raw->'number', 'issued_at', r.raw->'issued_at',
                                                 '_erased', 'true')),
      normalized = CASE WHEN r.normalized IS NULL THEN NULL
                        ELSE jsonb_strip_nulls(jsonb_build_object('number', r.normalized->'number',
                                                                  'issued_at', r.normalized->'issued_at')) END,
      plan = 'tombstoned', problems = NULL, checksum = NULL
  FROM unnest(p_batch_ids, p_subject_ids) AS p(batch_id, subject_id)
  WHERE r.batch_id = p.batch_id AND r.subject_id = p.subject_id AND r.file = 'billing_documents'
  RETURNING 1
)
SELECT count(*)::int FROM kept
$$;
REVOKE EXECUTE ON FUNCTION app_import_keep_erased_numbers(uuid[], text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_import_keep_erased_numbers(uuid[], text[]) TO bts_app;
