-- agent-stack:hand-sql (data-migration plan P4). The default privileges gave bts_app and bts_platform everything on the new
-- tables, so bts_app is revoked first. bts_platform keeps all: without DELETE the catalog would read a table as
-- append-only and a restore would keep its rows. bts_import also inherits what bts_app holds.
REVOKE ALL ON import_source, import_batch, import_external_ref, imported_payment, import_tombstone FROM bts_app;

-- bts_app: the card and the panel read; the erasure and the merge change only these columns.
GRANT SELECT ON import_source TO bts_app;
GRANT SELECT, DELETE ON import_external_ref TO bts_app;
GRANT UPDATE (entity_id, updated_at) ON import_external_ref TO bts_app;
GRANT SELECT ON imported_payment TO bts_app;
GRANT UPDATE (customer_profile_id, method_label, reference, updated_at) ON imported_payment TO bts_app;
GRANT SELECT, INSERT ON import_tombstone TO bts_app;

-- bts_import: what a commit writes.
GRANT SELECT ON import_source TO bts_import;
GRANT UPDATE (archived_at, updated_at) ON import_source TO bts_import;
GRANT SELECT, UPDATE ON import_batch TO bts_import;
GRANT SELECT, INSERT, UPDATE ON import_external_ref TO bts_import;
GRANT SELECT, INSERT ON imported_payment TO bts_import;
GRANT SELECT, DELETE ON import_tombstone TO bts_import;

-- Staging: the default privileges cover only `public`. bts_platform loads it, bts_import reads it, bts_app may find and
-- delete a person's rows for the erasure, and never reads a source's raw values.
GRANT USAGE ON SCHEMA import_staging TO bts_platform, bts_import, bts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON import_staging.row TO bts_platform;
GRANT SELECT, UPDATE ON import_staging.row TO bts_import;
GRANT SELECT (batch_id, centre_id, entity_type, seq, external_id, target_id), DELETE ON import_staging.row TO bts_app;

GRANT EXECUTE ON FUNCTION app_import_advance_customer_number(bigint) TO bts_import;
