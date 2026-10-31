-- AlterEnum
ALTER TYPE "order_line_kind" ADD VALUE 'credit_payout';

-- AlterEnum
ALTER TYPE "refund_reason" ADD VALUE 'credit_payout';

-- AlterEnum
ALTER TYPE "tender" ADD VALUE 'credit';

-- AlterTable
ALTER TABLE "catalogue_activity" ALTER COLUMN "payment_methods" SET DEFAULT ARRAY['gateway', 'credit']::"payment_method"[];

-- AlterTable
ALTER TABLE "centre_settings" ADD COLUMN     "credit_custom_amount_allowed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "credit_custom_max_minor" INTEGER,
ADD COLUMN     "credit_custom_min_minor" INTEGER,
ADD COLUMN     "credit_expiry_months" INTEGER,
ADD COLUMN     "credit_payout_allowed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "credit_top_up_presets_minor" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- AlterTable
ALTER TABLE "payment" ADD COLUMN     "credit_reserved_minor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "test_credit_voided_at" TIMESTAMPTZ(3);

-- Hand-SQL (ADR-0010). A custom amount needs its range; months off or 3-120; at most six presets, each above 0
-- (credit design §3.2).
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_credit_custom CHECK (
  NOT credit_custom_amount_allowed
  OR (credit_custom_min_minor IS NOT NULL AND credit_custom_max_minor IS NOT NULL
      AND 0 < credit_custom_min_minor AND credit_custom_min_minor <= credit_custom_max_minor));
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_credit_expiry CHECK (
  credit_expiry_months IS NULL OR credit_expiry_months BETWEEN 3 AND 120);
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_credit_presets CHECK (
  cardinality(credit_top_up_presets_minor) <= 6 AND 0 < ALL (credit_top_up_presets_minor));

-- Only a gateway payment reserves credit: every other tender is settled the moment it exists (credit design §2.4).
ALTER TABLE payment ADD CONSTRAINT payment_credit_reserved CHECK (
  credit_reserved_minor >= 0 AND (credit_reserved_minor = 0 OR tender = 'gateway'));

-- creditAvailable reads this on every checkout. A payment that stops being live stops counting, so a reservation has
-- no release path (credit design §2.4).
CREATE INDEX payment_credit_reserved_live ON payment (centre_id, customer_profile_id)
  WHERE credit_reserved_minor > 0 AND status IN ('created', 'pending');

-- Every activity takes credit: it offers nothing to someone with no balance. RLS is already on, so the owner writes each
-- centre under its own app.centre_id. Sets updated_at itself: @updatedAt is enforced by the client, not the database.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN SELECT id FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    UPDATE catalogue_activity
    SET payment_methods = array_append(payment_methods, 'credit'::payment_method), updated_at = now()
    WHERE centre_id = c.id AND NOT ('credit'::payment_method = ANY (payment_methods));
  END LOOP;
END $$;
