-- CreateEnum
CREATE TYPE "top_up_rule_mode" AS ENUM ('off', 'first_booking', 'every_booking');

-- AlterTable
ALTER TABLE "centre_settings" ADD COLUMN     "top_up_rule_minor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "top_up_rule_mode" "top_up_rule_mode" NOT NULL DEFAULT 'off',
ADD COLUMN     "top_up_rule_since" TIMESTAMPTZ(3);

-- Hand-SQL (ADR-0010). The amount is 0-10 000 000 minor units and above 0 while the rule is on; `first_booking` has its
-- start (centre booking rules plan §1).
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_top_up_rule CHECK (
  top_up_rule_minor BETWEEN 0 AND 10000000
  AND (top_up_rule_mode = 'off' OR top_up_rule_minor > 0)
  AND (top_up_rule_mode <> 'first_booking' OR top_up_rule_since IS NOT NULL));
