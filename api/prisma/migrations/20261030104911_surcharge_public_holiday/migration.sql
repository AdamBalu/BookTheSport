-- AlterTable
ALTER TABLE "pricing_surcharge" ADD COLUMN     "public_holiday" BOOLEAN NOT NULL DEFAULT false;

-- agent-stack:hand-sql (ADR-0010): pricing T4 review (orchestrator decision). A surcharge's day set is weekdays and/or
-- public holidays, like a price row's: an empty weekday array is allowed only with the public-holiday flag.
ALTER TABLE pricing_surcharge DROP CONSTRAINT pricing_surcharge_window;
ALTER TABLE pricing_surcharge ADD CONSTRAINT pricing_surcharge_window CHECK (
  from_minute >= 0 AND from_minute < to_minute AND to_minute <= 1440
  AND weekdays IS NOT NULL AND array_position(weekdays, NULL) IS NULL AND weekdays <@ '{1,2,3,4,5,6,7}'
  AND (cardinality(weekdays) > 0 OR public_holiday));
