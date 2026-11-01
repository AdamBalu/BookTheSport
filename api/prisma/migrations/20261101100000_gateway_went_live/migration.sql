-- AlterTable
ALTER TABLE "payment_gateway_account" ADD COLUMN     "went_live_at" TIMESTAMPTZ(3);

-- A centre on a live account has gone live. Going live is one-way from here (credit design §2.9, plan's running notes).
UPDATE "payment_gateway_account"
SET "went_live_at" = "updated_at", "updated_at" = CURRENT_TIMESTAMP
WHERE "archived_at" IS NULL AND "test_mode" = false;

-- Hand-SQL: a row that went live can't read as test again.
ALTER TABLE "payment_gateway_account" ADD CONSTRAINT "payment_gateway_account_live_stays_live"
  CHECK ("went_live_at" IS NULL OR "test_mode" = false);
