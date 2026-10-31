-- CreateIndex
CREATE INDEX "payment_refund_centre_id_accepted_at_idx" ON "payment_refund"("centre_id", "accepted_at");
