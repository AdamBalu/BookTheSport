-- CreateIndex
CREATE INDEX "audit_log_entry_centre_id_created_at_idx" ON "audit_log_entry"("centre_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_entry_centre_id_actor_account_id_created_at_idx" ON "audit_log_entry"("centre_id", "actor_account_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_personal_data_access_centre_id_created_at_idx" ON "audit_personal_data_access"("centre_id", "created_at");

-- CreateIndex
CREATE INDEX "booking_event_centre_id_created_at_idx" ON "booking_event"("centre_id", "created_at");

-- CreateIndex
CREATE INDEX "booking_event_centre_id_actor_account_id_created_at_idx" ON "booking_event"("centre_id", "actor_account_id", "created_at");
