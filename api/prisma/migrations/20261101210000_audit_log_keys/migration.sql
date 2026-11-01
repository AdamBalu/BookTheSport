-- A deep page of the audit log sorts every row above it. These replace the (centre_id, created_at) indexes and hold the
-- sort keys and the plain filters, so the keys come from the index alone and the page's rows are the only heap reads.
-- DropIndex
DROP INDEX "audit_log_entry_centre_id_created_at_idx";

-- DropIndex
DROP INDEX "audit_personal_data_access_centre_id_created_at_idx";

-- DropIndex
DROP INDEX "booking_event_centre_id_created_at_idx";

-- CreateIndex
CREATE INDEX "audit_log_entry_centre_id_created_at_id_entity_type_idx" ON "audit_log_entry"("centre_id", "created_at", "id", "entity_type");

-- CreateIndex
CREATE INDEX "audit_personal_data_access_centre_id_created_at_id_kind_act_idx" ON "audit_personal_data_access"("centre_id", "created_at", "id", "kind", "actor_account_id");

-- CreateIndex
CREATE INDEX "booking_event_centre_id_created_at_id_actor_kind_idx" ON "booking_event"("centre_id", "created_at", "id", "actor_kind");
