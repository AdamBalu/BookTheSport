-- AlterTable
ALTER TABLE "centre_settings" ADD COLUMN     "max_courts_at_once" INTEGER NOT NULL DEFAULT 4;

-- AlterTable
ALTER TABLE "pricing_customer_group" ADD COLUMN     "max_courts_at_once" INTEGER;

-- agent-stack:hand-sql (ADR-0010): the court limit's ranges (customer-booking design §18.2), not expressible in
-- schema.prisma. Existing rows take the column default 4; groups stay null (no override).
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_max_courts_range CHECK (max_courts_at_once BETWEEN 1 AND 8);
ALTER TABLE pricing_customer_group ADD CONSTRAINT customer_group_max_courts_range CHECK (
  max_courts_at_once IS NULL OR max_courts_at_once BETWEEN 1 AND 8);
