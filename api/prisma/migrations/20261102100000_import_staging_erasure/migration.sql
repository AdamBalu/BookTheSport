-- agent-stack:hand-sql (data-migration design §10.3, plan I12). What an erasure needs of staging. `subject_id` is the
-- source's customer id a row belongs to, the same class of value as `external_id`: without it a person's consents and notes
-- could be found only in `raw`, which bts_app never reads. An erasure, and the first night's job doing hundreds, must not
-- scan staging, so both lookups have an index. A source's ids mean nothing under another source, so bts_app also reads
-- which source a batch belongs to, and nothing else of the batch.
ALTER TABLE import_staging.row ADD COLUMN subject_id text GENERATED ALWAYS AS (btrim(raw->>'customer_id')) STORED;
CREATE INDEX row_target_id_idx ON import_staging.row (target_id);
CREATE INDEX row_batch_id_subject_id_idx ON import_staging.row (batch_id, subject_id) WHERE subject_id IS NOT NULL;

GRANT SELECT (subject_id) ON import_staging.row TO bts_app;
GRANT SELECT (id, source_id) ON import_batch TO bts_app;

-- Finding a person's refs, for the erasure, the merge and the card. Under RLS an enum comparison can't be an index condition
-- (enum_eq isn't leakproof, and a tenant's policy runs first), so the key with entity_type read every ref of the centre:
-- 67 ms at 500 000 refs, against 0.14 ms with this one.
DROP INDEX import_external_ref_centre_id_entity_type_entity_id_idx;
CREATE INDEX import_external_ref_centre_id_entity_id_idx ON import_external_ref (centre_id, entity_id);
