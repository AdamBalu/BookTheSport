-- G1: under RLS the type in (source_id, entity_type, external_id) is a filter, never an index condition, so a lookup by a
-- source's id read all of that source's refs: 36 ms a row at a million refs. Text and uuid equality are leakproof.
-- CreateIndex
CREATE INDEX "import_external_ref_source_id_external_id_idx" ON "import_external_ref"("source_id", "external_id");
