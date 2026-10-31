-- Data migration plan I3: every foreign key from a parent that grows with the customers gets an index on its referencing
-- columns. Deleting a parent row runs a lookup in each referencing table, so without one a restore's delete of a large
-- centre scans the child once per parent row: 300 000 orders against 500 000 bookings did not finish in two hours.
-- CreateIndex
CREATE INDEX "billing_document_centre_id_original_document_id_idx" ON "billing_document"("centre_id", "original_document_id");

-- CreateIndex
CREATE INDEX "billing_document_centre_id_document_id_idx" ON "billing_document"("centre_id", "document_id");

-- CreateIndex
CREATE INDEX "billing_document_centre_id_order_id_idx" ON "billing_document"("centre_id", "order_id");

-- CreateIndex
CREATE INDEX "booking_centre_id_order_id_idx" ON "booking"("centre_id", "order_id");

-- CreateIndex
CREATE INDEX "booking_participant_centre_id_person_id_idx" ON "booking_participant"("centre_id", "person_id");

-- CreateIndex
CREATE INDEX "customer_duplicate_dismissal_centre_id_profile_b_id_idx" ON "customer_duplicate_dismissal"("centre_id", "profile_b_id");

-- CreateIndex
CREATE INDEX "document_centre_id_subject_profile_id_idx" ON "document"("centre_id", "subject_profile_id");

-- CreateIndex
CREATE INDEX "notification_outbox_centre_id_recipient_profile_id_idx" ON "notification_outbox"("centre_id", "recipient_profile_id");

-- CreateIndex
CREATE INDEX "payment_gateway_event_centre_id_payment_id_idx" ON "payment_gateway_event"("centre_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_part_centre_id_booking_id_idx" ON "payment_part"("centre_id", "booking_id");

-- CreateIndex
CREATE INDEX "payment_part_centre_id_order_due_part_id_idx" ON "payment_part"("centre_id", "order_due_part_id");

-- CreateIndex
CREATE INDEX "payment_refund_centre_id_booking_id_idx" ON "payment_refund"("centre_id", "booking_id");

-- CreateIndex
CREATE INDEX "payment_refund_centre_id_order_id_idx" ON "payment_refund"("centre_id", "order_id");

-- CreateIndex
CREATE INDEX "pricing_group_membership_centre_id_membership_id_idx" ON "pricing_group_membership"("centre_id", "membership_id");

-- CreateIndex
CREATE INDEX "product_discount_code_redemption_centre_id_customer_profile_idx" ON "product_discount_code_redemption"("centre_id", "customer_profile_id");

-- CreateIndex
CREATE INDEX "product_discount_code_redemption_centre_id_order_id_idx" ON "product_discount_code_redemption"("centre_id", "order_id");

-- CreateIndex
CREATE INDEX "product_gift_voucher_centre_id_purchaser_profile_id_idx" ON "product_gift_voucher"("centre_id", "purchaser_profile_id");

-- CreateIndex
CREATE INDEX "product_gift_voucher_centre_id_document_id_idx" ON "product_gift_voucher"("centre_id", "document_id");

-- CreateIndex
CREATE INDEX "product_pass_centre_id_membership_id_idx" ON "product_pass"("centre_id", "membership_id");


-- CreateIndex
CREATE INDEX "billing_document_centre_id_payment_id_idx" ON "billing_document"("centre_id", "payment_id");

-- CreateIndex
CREATE INDEX "billing_document_centre_id_refund_id_idx" ON "billing_document"("centre_id", "refund_id");

-- CreateIndex
CREATE INDEX "booking_watch_centre_id_customer_profile_id_idx" ON "booking_watch"("centre_id", "customer_profile_id");

-- CreateIndex
CREATE INDEX "ledger_account_centre_id_customer_profile_id_idx" ON "ledger_account"("centre_id", "customer_profile_id");

-- CreateIndex
CREATE INDEX "ledger_account_centre_id_gift_voucher_id_idx" ON "ledger_account"("centre_id", "gift_voucher_id");

-- CreateIndex
CREATE INDEX "ledger_account_centre_id_pass_id_idx" ON "ledger_account"("centre_id", "pass_id");

-- CreateIndex
CREATE INDEX "ledger_account_centre_id_order_id_idx" ON "ledger_account"("centre_id", "order_id");

-- The live-reservation indexes of these two columns are partial, so a lookup by value alone cannot use them.
CREATE INDEX "payment_centre_id_reserved_allowance_id_idx" ON "payment"("centre_id", "reserved_allowance_id");
CREATE INDEX "payment_centre_id_reserved_voucher_id_idx" ON "payment"("centre_id", "reserved_voucher_id");
