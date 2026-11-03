-- G1: a staged batch's id isn't in the statistics yet, so `check` planned nested loops over a table of hundreds of thousands of
-- rows: 306 s against 19 s on 46 000 rows. `check` analyzes what it just wrote. Without this right ANALYZE only warns.
GRANT MAINTAIN ON import_staging.row TO bts_import;
