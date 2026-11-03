-- G1 review: MAINTAIN let bts_import run VACUUM FULL, CLUSTER and REINDEX on the staging table every centre shares, an ACCESS
-- EXCLUSIVE lock that stalls every import. `check` needs only ANALYZE, so it runs on the owner's rights through this function,
-- as `app_import_advance_customer_number` does. EXECUTE for bts_import only.
REVOKE MAINTAIN ON import_staging.row FROM bts_import;

CREATE FUNCTION app_import_analyze_staging() RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
BEGIN
  ANALYZE import_staging."row";
END $$;
REVOKE EXECUTE ON FUNCTION app_import_analyze_staging() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_import_analyze_staging() TO bts_import;
