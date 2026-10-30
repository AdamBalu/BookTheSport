-- CreateEnum
CREATE TYPE "booking_status" AS ENUM ('held', 'confirmed_unpaid', 'confirmed_paid', 'checked_in', 'completed', 'cancelled', 'no_show', 'expired');

-- CreateEnum
CREATE TYPE "booking_source" AS ENUM ('online', 'desk');

-- CreateEnum
CREATE TYPE "booking_origin" AS ENUM ('native', 'imported', 'imported_history');

-- CreateEnum
CREATE TYPE "booking_event_kind" AS ENUM ('created', 'status_changed', 'hold_released', 'moved', 'fee_waived', 'limit_lifted');

-- CreateEnum
CREATE TYPE "time_unit" AS ENUM ('minutes', 'hours', 'days');

-- CreateEnum
CREATE TYPE "fee_kind" AS ENUM ('percent', 'fixed');

-- CreateEnum
CREATE TYPE "refund_target" AS ENUM ('credit', 'original_method');

-- CreateEnum
CREATE TYPE "watch_part" AS ENUM ('all_day', 'afternoon', 'evening');

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('open', 'settled', 'cancelled');

-- CreateEnum
CREATE TYPE "order_line_kind" AS ENUM ('court_time', 'surcharge', 'add_on', 'discount', 'cancellation_fee', 'no_show_fee', 'product', 'credit_top_up', 'imported');

-- CreateEnum
CREATE TYPE "due_part_purpose" AS ENUM ('charge', 'fee');

-- CreateEnum
CREATE TYPE "notification_kind" AS ENUM ('booking_confirmed', 'booking_reminder', 'booking_cancelled', 'booking_moved', 'booking_expired', 'resource_closure', 'watch_slot_free', 'payment_receipt', 'refund_issued', 'credit_expiry_warning', 'student_status_expiry', 'membership_expiry');

-- CreateEnum
CREATE TYPE "outbox_status" AS ENUM ('pending', 'sent', 'failed');

-- AlterEnum
ALTER TYPE "consent_source" ADD VALUE 'checkout';

-- AlterTable
ALTER TABLE "catalogue_activity" ADD COLUMN     "pay_later_allowed" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "customer_profile" ADD COLUMN     "booking_limit_lifted_at" TIMESTAMPTZ(3),
ADD COLUMN     "preferred_pick_mode" "booking_pick_mode",
ADD COLUMN     "trusted_pay_later" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "pricing_customer_group" ADD COLUMN     "pay_later_allowed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "centre_settings" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "hold_minutes" INTEGER NOT NULL DEFAULT 15,
    "late_cancel_limit_count" INTEGER NOT NULL DEFAULT 0,
    "late_cancel_period_days" INTEGER NOT NULL DEFAULT 90,
    "late_cancel_deposit_minor" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "centre_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_cancellation_policy" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "supersedes_id" UUID,
    "refund_target" "refund_target" NOT NULL DEFAULT 'credit',
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "booking_cancellation_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_cancellation_tier" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "before_start" INTEGER,
    "before_start_unit" "time_unit",
    "fee_kind" "fee_kind" NOT NULL,
    "fee_value" INTEGER NOT NULL,
    "no_show" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "booking_cancellation_tier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "created_by_staff_id" UUID,
    "status" "order_status" NOT NULL DEFAULT 'open',
    "currency" "currency" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "sales_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order_line" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "booking_id" UUID,
    "add_on_id" UUID,
    "price_list_id" UUID,
    "price_row_id" UUID,
    "customer_group_id" UUID,
    "kind" "order_line_kind" NOT NULL,
    "label" TEXT,
    "quantity" INTEGER NOT NULL,
    "unit_price_minor" INTEGER NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "vat_rate_bp" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "sales_order_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order_due_part" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "purpose" "due_part_purpose" NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "sales_order_due_part_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "booker_profile_id" UUID NOT NULL,
    "cancellation_policy_id" UUID NOT NULL,
    "created_by_staff_id" UUID,
    "status" "booking_status" NOT NULL,
    "source" "booking_source" NOT NULL,
    "origin" "booking_origin" NOT NULL DEFAULT 'native',
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "hold_expires_at" TIMESTAMPTZ(3),
    "pay_later" BOOLEAN NOT NULL DEFAULT false,
    "qr_token" TEXT NOT NULL,
    "pricing_trace" JSONB,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_participant" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "booking_participant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_event" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "actor_account_id" UUID,
    "kind" "booking_event_kind" NOT NULL,
    "from_status" "booking_status",
    "to_status" "booking_status",
    "actor_kind" "actor_kind" NOT NULL,
    "limit_strike" BOOLEAN NOT NULL DEFAULT false,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "booking_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_watch" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "part" "watch_part" NOT NULL,
    "notified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "booking_watch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_outbox" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "recipient_profile_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "language" "language" NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "status" "outbox_status" NOT NULL DEFAULT 'pending',
    "payload" JSONB NOT NULL,
    "send_after" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "centre_settings_centre_id_key" ON "centre_settings"("centre_id");

-- CreateIndex
CREATE UNIQUE INDEX "centre_settings_centre_id_id_key" ON "centre_settings"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_cancellation_policy_centre_id_id_key" ON "booking_cancellation_policy"("centre_id", "id");

-- CreateIndex
CREATE INDEX "booking_cancellation_tier_centre_id_policy_id_idx" ON "booking_cancellation_tier"("centre_id", "policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_cancellation_tier_centre_id_id_key" ON "booking_cancellation_tier"("centre_id", "id");

-- CreateIndex
CREATE INDEX "sales_order_centre_id_customer_profile_id_idx" ON "sales_order"("centre_id", "customer_profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_centre_id_id_key" ON "sales_order"("centre_id", "id");

-- CreateIndex
CREATE INDEX "sales_order_line_centre_id_order_id_idx" ON "sales_order_line"("centre_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_line_centre_id_id_key" ON "sales_order_line"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_due_part_centre_id_id_key" ON "sales_order_due_part"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_due_part_centre_id_order_id_seq_key" ON "sales_order_due_part"("centre_id", "order_id", "seq");

-- CreateIndex
CREATE INDEX "booking_centre_id_resource_id_starts_at_idx" ON "booking"("centre_id", "resource_id", "starts_at");

-- CreateIndex
CREATE INDEX "booking_centre_id_booker_profile_id_starts_at_idx" ON "booking"("centre_id", "booker_profile_id", "starts_at");

-- CreateIndex
CREATE INDEX "booking_centre_id_status_hold_expires_at_idx" ON "booking"("centre_id", "status", "hold_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "booking_centre_id_id_key" ON "booking"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_centre_id_qr_token_key" ON "booking"("centre_id", "qr_token");

-- CreateIndex
CREATE UNIQUE INDEX "booking_participant_centre_id_id_key" ON "booking_participant"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_participant_centre_id_booking_id_person_id_key" ON "booking_participant"("centre_id", "booking_id", "person_id");

-- CreateIndex
CREATE INDEX "booking_event_centre_id_booking_id_idx" ON "booking_event"("centre_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_event_centre_id_id_key" ON "booking_event"("centre_id", "id");

-- CreateIndex
CREATE INDEX "booking_watch_centre_id_activity_id_date_idx" ON "booking_watch"("centre_id", "activity_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "booking_watch_centre_id_id_key" ON "booking_watch"("centre_id", "id");

-- CreateIndex
CREATE INDEX "notification_outbox_status_send_after_idx" ON "notification_outbox"("status", "send_after");

-- CreateIndex
CREATE UNIQUE INDEX "notification_outbox_centre_id_id_key" ON "notification_outbox"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_outbox_centre_id_dedupe_key_key" ON "notification_outbox"("centre_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "centre_settings" ADD CONSTRAINT "centre_settings_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_cancellation_policy" ADD CONSTRAINT "booking_cancellation_policy_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_cancellation_policy" ADD CONSTRAINT "booking_cancellation_policy_centre_id_supersedes_id_fkey" FOREIGN KEY ("centre_id", "supersedes_id") REFERENCES "booking_cancellation_policy"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_cancellation_tier" ADD CONSTRAINT "booking_cancellation_tier_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_cancellation_tier" ADD CONSTRAINT "booking_cancellation_tier_centre_id_policy_id_fkey" FOREIGN KEY ("centre_id", "policy_id") REFERENCES "booking_cancellation_policy"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_centre_id_created_by_staff_id_fkey" FOREIGN KEY ("centre_id", "created_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_add_on_id_fkey" FOREIGN KEY ("centre_id", "add_on_id") REFERENCES "catalogue_add_on"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_price_list_id_fkey" FOREIGN KEY ("centre_id", "price_list_id") REFERENCES "pricing_price_list"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_price_row_id_fkey" FOREIGN KEY ("centre_id", "price_row_id") REFERENCES "pricing_price_row"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_customer_group_id_fkey" FOREIGN KEY ("centre_id", "customer_group_id") REFERENCES "pricing_customer_group"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_due_part" ADD CONSTRAINT "sales_order_due_part_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_due_part" ADD CONSTRAINT "sales_order_due_part_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_centre_id_resource_id_fkey" FOREIGN KEY ("centre_id", "resource_id") REFERENCES "catalogue_resource"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_centre_id_booker_profile_id_fkey" FOREIGN KEY ("centre_id", "booker_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_centre_id_cancellation_policy_id_fkey" FOREIGN KEY ("centre_id", "cancellation_policy_id") REFERENCES "booking_cancellation_policy"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking" ADD CONSTRAINT "booking_centre_id_created_by_staff_id_fkey" FOREIGN KEY ("centre_id", "created_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_participant" ADD CONSTRAINT "booking_participant_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_participant" ADD CONSTRAINT "booking_participant_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_participant" ADD CONSTRAINT "booking_participant_centre_id_person_id_fkey" FOREIGN KEY ("centre_id", "person_id") REFERENCES "customer_person"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_event" ADD CONSTRAINT "booking_event_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_event" ADD CONSTRAINT "booking_event_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_event" ADD CONSTRAINT "booking_event_actor_account_id_fkey" FOREIGN KEY ("actor_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_watch" ADD CONSTRAINT "booking_watch_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_watch" ADD CONSTRAINT "booking_watch_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_watch" ADD CONSTRAINT "booking_watch_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_centre_id_recipient_profile_id_fkey" FOREIGN KEY ("centre_id", "recipient_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): the XC-7 exclusion constraint, CHECKs, partial uniques, the imported-history
-- trigger, the append-only grant, the default booking rules backfill and RLS, not expressible in schema.prisma
-- (customer-booking design §3).
ALTER TABLE booking ADD CONSTRAINT booking_window CHECK (starts_at < ends_at);
ALTER TABLE booking ADD CONSTRAINT booking_hold CHECK (status <> 'held' OR hold_expires_at IS NOT NULL);
ALTER TABLE booking_cancellation_tier ADD CONSTRAINT booking_cancellation_tier_shape CHECK (
  CASE WHEN no_show THEN before_start IS NULL AND before_start_unit IS NULL    -- the no-show tier has no threshold
    ELSE before_start IS NOT NULL AND before_start_unit IS NOT NULL AND before_start > 0
  END
  AND CASE fee_kind
    WHEN 'percent' THEN fee_value BETWEEN 0 AND 10000                          -- basis points
    ELSE fee_value BETWEEN 0 AND 10000000                                      -- minor units
  END);
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_ranges CHECK (
  hold_minutes BETWEEN 5 AND 60
  AND late_cancel_limit_count BETWEEN 0 AND 20                                 -- 0 = the BKG-7 rule is off
  AND late_cancel_period_days BETWEEN 1 AND 365
  AND late_cancel_deposit_minor BETWEEN 0 AND 10000000);
-- The four v1 kinds and every other priced kind: 0 to 1 000 000 in the centre currency; a discount (P3) is negative and
-- an imported line keeps the source's sign.
ALTER TABLE sales_order_line ADD CONSTRAINT sales_order_line_amounts CHECK (
  quantity > 0
  AND CASE kind
    WHEN 'discount' THEN unit_price_minor BETWEEN -100000000 AND 0 AND amount_minor BETWEEN -100000000 AND 0
    WHEN 'imported' THEN unit_price_minor BETWEEN -100000000 AND 100000000
      AND amount_minor BETWEEN -100000000 AND 100000000
    ELSE unit_price_minor BETWEEN 0 AND 100000000 AND amount_minor BETWEEN 0 AND 100000000
  END
  AND vat_rate_bp BETWEEN 0 AND 10000);
ALTER TABLE sales_order_due_part ADD CONSTRAINT sales_order_due_part_amount CHECK (amount_minor >= 0);

CREATE UNIQUE INDEX booking_cancellation_policy_one_current ON booking_cancellation_policy (centre_id)
  WHERE archived_at IS NULL;
CREATE UNIQUE INDEX booking_cancellation_tier_one_no_show ON booking_cancellation_tier (centre_id, policy_id)
  WHERE no_show;
CREATE UNIQUE INDEX booking_watch_one_live ON booking_watch (centre_id, customer_profile_id, activity_id, date)
  WHERE deleted_at IS NULL;

-- XC-7 (ADR draft A): the only guarantee against overlapping active bookings. btree_gist is installed by
-- 20261029161221_tenancy_foundation. The predicate is "active" without the stale-hold clause (now() is not immutable):
-- a stale hold still blocks here, so every insert path expires the overlapping stale holds first.
ALTER TABLE booking ADD CONSTRAINT booking_no_overlap EXCLUDE USING gist (
  centre_id WITH =,
  resource_id WITH =,
  tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (status NOT IN ('cancelled', 'expired') AND origin <> 'imported_history' AND deleted_at IS NULL);

-- ADR-0007: imported history is immutable. Only the platform restore (bts_platform with app.platform_restore on, the
-- binding of the platform-administration design §14) replaces it.
CREATE FUNCTION booking_imported_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.origin = 'imported_history'
    AND NOT (current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on')
  THEN
    RAISE EXCEPTION 'booking_imported_history_immutable: an imported history booking cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION booking_imported_history_guard() FROM PUBLIC;
CREATE TRIGGER booking_imported_history_immutable BEFORE UPDATE OR DELETE ON booking
  FOR EACH ROW EXECUTE FUNCTION booking_imported_history_guard();

REVOKE UPDATE, DELETE ON booking_event FROM bts_app;                     -- append-only booking history (BKG-10)

-- An invariant, not data: every centre has its booking settings and one current cancellation policy (no tiers, a 0 %
-- no-show tier, refunds to credit; owner question Q2). New centres get them in PlatformCentresService.create
-- (defaultBookingRows). Before RLS is enabled, so the owner writes every centre's rows without app.centre_id.
INSERT INTO centre_settings (id, centre_id, updated_at)
SELECT gen_random_uuid(), c.id, now()
FROM centre c
ON CONFLICT DO NOTHING;
WITH policy AS (
  INSERT INTO booking_cancellation_policy (id, centre_id, updated_at)
  SELECT gen_random_uuid(), c.id, now()
  FROM centre c
  ON CONFLICT DO NOTHING
  RETURNING id, centre_id)
INSERT INTO booking_cancellation_tier (centre_id, policy_id, fee_kind, fee_value, no_show, updated_at)
SELECT centre_id, id, 'percent', 0, true, now()
FROM policy;

SELECT app_enable_tenant_rls('centre_settings');
SELECT app_enable_tenant_rls('booking_cancellation_policy');
SELECT app_enable_tenant_rls('booking_cancellation_tier');
SELECT app_enable_tenant_rls('sales_order');
SELECT app_enable_tenant_rls('sales_order_line');
SELECT app_enable_tenant_rls('sales_order_due_part');
SELECT app_enable_tenant_rls('booking');
SELECT app_enable_tenant_rls('booking_participant');
SELECT app_enable_tenant_rls('booking_event');
SELECT app_enable_tenant_rls('booking_watch');
SELECT app_enable_tenant_rls('notification_outbox');
