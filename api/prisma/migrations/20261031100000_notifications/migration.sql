-- CreateEnum
CREATE TYPE "notification_outcome" AS ENUM ('no_address', 'stale', 'too_late', 'rejected', 'retries_exhausted', 'no_source');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "outbox_status" ADD VALUE 'sending';
ALTER TYPE "outbox_status" ADD VALUE 'skipped';

-- DropIndex
DROP INDEX "notification_outbox_status_send_after_idx";

-- AlterTable
ALTER TABLE "centre_settings" ADD COLUMN     "reminder_lead_hours" INTEGER NOT NULL DEFAULT 24;

-- AlterTable
ALTER TABLE "customer_profile" ADD COLUMN     "reminder_emails" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "notification_outbox" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "claimed_at" TIMESTAMPTZ(3),
ADD COLUMN     "outcome" "notification_outcome",
ADD COLUMN     "sent_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "notification_outbox_centre_id_status_send_after_idx" ON "notification_outbox"("centre_id", "status", "send_after");
