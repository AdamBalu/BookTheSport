-- Case-insensitive discount codes. A trusted extension: the migration owner installs it (production: the hosting checklist).
CREATE EXTENSION IF NOT EXISTS citext;

-- CreateEnum
CREATE TYPE "product_kind" AS ENUM ('pass', 'membership', 'gift_voucher');

-- CreateEnum
CREATE TYPE "product_status" AS ENUM ('active', 'archived');

-- CreateEnum
CREATE TYPE "pass_use_kind" AS ENUM ('booking', 'return', 'desk_visit', 'adjustment', 'opening_balance');

-- CreateEnum
CREATE TYPE "pass_adjust_reason" AS ENUM ('recording_error', 'goodwill', 'other');

-- CreateEnum
CREATE TYPE "discount_kind" AS ENUM ('percent', 'amount');

-- AlterEnum
ALTER TYPE "group_join_rule" ADD VALUE 'membership';

-- AlterEnum
ALTER TYPE "tender" ADD VALUE 'voucher';

-- AlterTable
ALTER TABLE "catalogue_activity" ADD COLUMN     "bookable" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "payment_methods" SET DEFAULT ARRAY['gateway', 'credit', 'pass', 'voucher']::"payment_method"[];

-- AlterTable
ALTER TABLE "ledger_account" ADD COLUMN     "gift_voucher_id" UUID,
ADD COLUMN     "pass_id" UUID;

-- AlterTable
ALTER TABLE "payment" ADD COLUMN     "gift_voucher_id" UUID,
ADD COLUMN     "reserved_allowance_id" UUID,
ADD COLUMN     "reserved_uses" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reserved_voucher_id" UUID,
ADD COLUMN     "reserved_voucher_minor" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "pricing_group_membership" ADD COLUMN     "membership_id" UUID;

-- AlterTable
ALTER TABLE "sales_order_line" ADD COLUMN     "discount_rule_id" UUID,
ADD COLUMN     "product_id" UUID,
ADD COLUMN     "uid" UUID NOT NULL DEFAULT gen_random_uuid();

-- CreateTable
CREATE TABLE "product" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "kind" "product_kind" NOT NULL,
    "status" "product_status" NOT NULL DEFAULT 'active',
    "name" TEXT NOT NULL,
    "price_minor" INTEGER NOT NULL,
    "vat_rate_bp" INTEGER NOT NULL,
    "validity_months" INTEGER,
    "valid_until_date" DATE,
    "period_months" INTEGER,
    "grants_group_id" UUID,
    "horizon_days" INTEGER,
    "free_time_activity_id" UUID,
    "free_minutes_per_period" INTEGER,
    "voucher_value_minor" INTEGER,
    "sold_online" BOOLEAN NOT NULL DEFAULT true,
    "sold_at_desk" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_pass_item" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "uses" INTEGER NOT NULL,
    "minutes_per_use" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_pass_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_pass" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "holder_profile_id" UUID NOT NULL,
    "order_line_id" UUID,
    "membership_id" UUID,
    "valid_from" DATE NOT NULL,
    "valid_until" DATE,
    "voided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_pass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_pass_allowance" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "pass_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "uses_granted" INTEGER NOT NULL,
    "minutes_per_use" INTEGER NOT NULL,
    "value_per_use_minor" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_pass_allowance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_pass_use" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "allowance_id" UUID NOT NULL,
    "booking_id" UUID,
    "actor_staff_id" UUID,
    "actor_kind" "actor_kind" NOT NULL,
    "kind" "pass_use_kind" NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" "pass_adjust_reason",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_pass_use_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_membership" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "order_line_id" UUID,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "horizon_days" INTEGER,
    "free_minutes_per_period" INTEGER,
    "reminder_sent_at" TIMESTAMPTZ(3),
    "voided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_gift_voucher" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "order_line_id" UUID,
    "purchaser_profile_id" UUID,
    "document_id" UUID,
    "code_hash" TEXT,
    "code_last4" TEXT,
    "face_value_minor" INTEGER NOT NULL,
    "currency" "currency" NOT NULL,
    "valid_until" DATE,
    "voided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_gift_voucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_discount_rule" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "activity_id" UUID,
    "kind" "discount_kind" NOT NULL,
    "value" INTEGER NOT NULL,
    "stackable" BOOLEAN NOT NULL DEFAULT false,
    "conditions" JSONB NOT NULL DEFAULT '{}',
    "valid_from" DATE,
    "valid_to" DATE,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "pricing_discount_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_discount_code" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "discount_rule_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "valid_from" DATE,
    "valid_to" DATE,
    "max_uses" INTEGER,
    "max_uses_per_customer" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "product_discount_code_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_discount_code_redemption" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "discount_code_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_discount_code_redemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_code_attempt" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID,
    "ip_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_code_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_centre_id_kind_status_idx" ON "product"("centre_id", "kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_centre_id_id_key" ON "product"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_item_centre_id_id_key" ON "product_pass_item"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_item_centre_id_product_id_activity_id_key" ON "product_pass_item"("centre_id", "product_id", "activity_id");

-- CreateIndex
CREATE INDEX "product_pass_centre_id_holder_profile_id_idx" ON "product_pass"("centre_id", "holder_profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_centre_id_id_key" ON "product_pass"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_centre_id_order_line_id_key" ON "product_pass"("centre_id", "order_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_allowance_centre_id_id_key" ON "product_pass_allowance"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_allowance_centre_id_pass_id_activity_id_key" ON "product_pass_allowance"("centre_id", "pass_id", "activity_id");

-- CreateIndex
CREATE INDEX "product_pass_use_centre_id_allowance_id_idx" ON "product_pass_use"("centre_id", "allowance_id");

-- CreateIndex
CREATE INDEX "product_pass_use_centre_id_booking_id_idx" ON "product_pass_use"("centre_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_use_centre_id_id_key" ON "product_pass_use"("centre_id", "id");

-- CreateIndex
CREATE INDEX "product_membership_centre_id_customer_profile_id_idx" ON "product_membership"("centre_id", "customer_profile_id");

-- CreateIndex
CREATE INDEX "product_membership_centre_id_ends_on_idx" ON "product_membership"("centre_id", "ends_on");

-- CreateIndex
CREATE UNIQUE INDEX "product_membership_centre_id_id_key" ON "product_membership"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_membership_centre_id_order_line_id_key" ON "product_membership"("centre_id", "order_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_gift_voucher_centre_id_id_key" ON "product_gift_voucher"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_gift_voucher_centre_id_order_line_id_key" ON "product_gift_voucher"("centre_id", "order_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_discount_rule_centre_id_id_key" ON "pricing_discount_rule"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_discount_code_centre_id_id_key" ON "product_discount_code"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_discount_code_centre_id_code_key" ON "product_discount_code"("centre_id", "code");

-- CreateIndex
CREATE INDEX "product_discount_code_redemption_centre_id_discount_code_id_idx" ON "product_discount_code_redemption"("centre_id", "discount_code_id", "customer_profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_discount_code_redemption_centre_id_id_key" ON "product_discount_code_redemption"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_discount_code_redemption_centre_id_discount_code_id_key" ON "product_discount_code_redemption"("centre_id", "discount_code_id", "order_id");

-- CreateIndex
CREATE INDEX "product_code_attempt_centre_id_customer_profile_id_created__idx" ON "product_code_attempt"("centre_id", "customer_profile_id", "created_at");

-- CreateIndex
CREATE INDEX "product_code_attempt_centre_id_ip_hash_created_at_idx" ON "product_code_attempt"("centre_id", "ip_hash", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "product_code_attempt_centre_id_id_key" ON "product_code_attempt"("centre_id", "id");

-- CreateIndex
CREATE INDEX "payment_centre_id_gift_voucher_id_idx" ON "payment"("centre_id", "gift_voucher_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_line_centre_id_uid_key" ON "sales_order_line"("centre_id", "uid");

-- AddForeignKey
ALTER TABLE "pricing_group_membership" ADD CONSTRAINT "pricing_group_membership_centre_id_membership_id_fkey" FOREIGN KEY ("centre_id", "membership_id") REFERENCES "product_membership"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_product_id_fkey" FOREIGN KEY ("centre_id", "product_id") REFERENCES "product"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_centre_id_discount_rule_id_fkey" FOREIGN KEY ("centre_id", "discount_rule_id") REFERENCES "pricing_discount_rule"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_centre_id_pass_id_fkey" FOREIGN KEY ("centre_id", "pass_id") REFERENCES "product_pass"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_account" ADD CONSTRAINT "ledger_account_centre_id_gift_voucher_id_fkey" FOREIGN KEY ("centre_id", "gift_voucher_id") REFERENCES "product_gift_voucher"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_gift_voucher_id_fkey" FOREIGN KEY ("centre_id", "gift_voucher_id") REFERENCES "product_gift_voucher"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_reserved_voucher_id_fkey" FOREIGN KEY ("centre_id", "reserved_voucher_id") REFERENCES "product_gift_voucher"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_centre_id_reserved_allowance_id_fkey" FOREIGN KEY ("centre_id", "reserved_allowance_id") REFERENCES "product_pass_allowance"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_centre_id_grants_group_id_fkey" FOREIGN KEY ("centre_id", "grants_group_id") REFERENCES "pricing_customer_group"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_centre_id_free_time_activity_id_fkey" FOREIGN KEY ("centre_id", "free_time_activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_item" ADD CONSTRAINT "product_pass_item_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_item" ADD CONSTRAINT "product_pass_item_centre_id_product_id_fkey" FOREIGN KEY ("centre_id", "product_id") REFERENCES "product"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_item" ADD CONSTRAINT "product_pass_item_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass" ADD CONSTRAINT "product_pass_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass" ADD CONSTRAINT "product_pass_centre_id_product_id_fkey" FOREIGN KEY ("centre_id", "product_id") REFERENCES "product"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass" ADD CONSTRAINT "product_pass_centre_id_holder_profile_id_fkey" FOREIGN KEY ("centre_id", "holder_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass" ADD CONSTRAINT "product_pass_centre_id_order_line_id_fkey" FOREIGN KEY ("centre_id", "order_line_id") REFERENCES "sales_order_line"("centre_id", "uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass" ADD CONSTRAINT "product_pass_centre_id_membership_id_fkey" FOREIGN KEY ("centre_id", "membership_id") REFERENCES "product_membership"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_allowance" ADD CONSTRAINT "product_pass_allowance_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_allowance" ADD CONSTRAINT "product_pass_allowance_centre_id_pass_id_fkey" FOREIGN KEY ("centre_id", "pass_id") REFERENCES "product_pass"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_allowance" ADD CONSTRAINT "product_pass_allowance_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_use" ADD CONSTRAINT "product_pass_use_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_use" ADD CONSTRAINT "product_pass_use_centre_id_allowance_id_fkey" FOREIGN KEY ("centre_id", "allowance_id") REFERENCES "product_pass_allowance"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_use" ADD CONSTRAINT "product_pass_use_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_pass_use" ADD CONSTRAINT "product_pass_use_centre_id_actor_staff_id_fkey" FOREIGN KEY ("centre_id", "actor_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_membership" ADD CONSTRAINT "product_membership_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_membership" ADD CONSTRAINT "product_membership_centre_id_product_id_fkey" FOREIGN KEY ("centre_id", "product_id") REFERENCES "product"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_membership" ADD CONSTRAINT "product_membership_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_membership" ADD CONSTRAINT "product_membership_centre_id_order_line_id_fkey" FOREIGN KEY ("centre_id", "order_line_id") REFERENCES "sales_order_line"("centre_id", "uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_gift_voucher" ADD CONSTRAINT "product_gift_voucher_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_gift_voucher" ADD CONSTRAINT "product_gift_voucher_centre_id_product_id_fkey" FOREIGN KEY ("centre_id", "product_id") REFERENCES "product"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_gift_voucher" ADD CONSTRAINT "product_gift_voucher_centre_id_order_line_id_fkey" FOREIGN KEY ("centre_id", "order_line_id") REFERENCES "sales_order_line"("centre_id", "uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_gift_voucher" ADD CONSTRAINT "product_gift_voucher_centre_id_purchaser_profile_id_fkey" FOREIGN KEY ("centre_id", "purchaser_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_gift_voucher" ADD CONSTRAINT "product_gift_voucher_centre_id_document_id_fkey" FOREIGN KEY ("centre_id", "document_id") REFERENCES "document"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_discount_rule" ADD CONSTRAINT "pricing_discount_rule_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_discount_rule" ADD CONSTRAINT "pricing_discount_rule_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_discount_code" ADD CONSTRAINT "product_discount_code_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_discount_code" ADD CONSTRAINT "product_discount_code_centre_id_discount_rule_id_fkey" FOREIGN KEY ("centre_id", "discount_rule_id") REFERENCES "pricing_discount_rule"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_discount_code_redemption" ADD CONSTRAINT "product_discount_code_redemption_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_discount_code_redemption" ADD CONSTRAINT "product_discount_code_redemption_centre_id_discount_code_i_fkey" FOREIGN KEY ("centre_id", "discount_code_id") REFERENCES "product_discount_code"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_discount_code_redemption" ADD CONSTRAINT "product_discount_code_redemption_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_discount_code_redemption" ADD CONSTRAINT "product_discount_code_redemption_centre_id_customer_profil_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_code_attempt" ADD CONSTRAINT "product_code_attempt_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_code_attempt" ADD CONSTRAINT "product_code_attempt_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-SQL (ADR-0010, passes design §6.2): what the schema DSL cannot express.

-- All eleven tables are tenant data (ADR-0010).
SELECT app_enable_tenant_rls('product');
SELECT app_enable_tenant_rls('product_pass_item');
SELECT app_enable_tenant_rls('product_pass');
SELECT app_enable_tenant_rls('product_pass_allowance');
SELECT app_enable_tenant_rls('product_pass_use');
SELECT app_enable_tenant_rls('product_membership');
SELECT app_enable_tenant_rls('product_gift_voucher');
SELECT app_enable_tenant_rls('pricing_discount_rule');
SELECT app_enable_tenant_rls('product_discount_code');
SELECT app_enable_tenant_rls('product_discount_code_redemption');
SELECT app_enable_tenant_rls('product_code_attempt');

-- A use is an entry, never an overwritten number, and nothing sold is removed by the runtime role. bts_platform keeps its
-- rights: a restore brings holdings, uses and ledger back as one unit (design §9.4). A merge moves a redemption to the
-- surviving profile (design §9.3), so that one column stays writable.
REVOKE UPDATE, DELETE ON product_pass_use, product_discount_code_redemption FROM bts_app;
GRANT UPDATE (customer_profile_id, updated_at) ON product_discount_code_redemption TO bts_app;
REVOKE DELETE ON product, product_pass, product_pass_allowance, product_membership, product_gift_voucher,
  product_discount_code, pricing_discount_rule FROM bts_app;
-- What rendering, voiding, erasure and a merge need; updated_at because Prisma sets it on every update.
REVOKE UPDATE ON product_gift_voucher FROM bts_app;
GRANT UPDATE (purchaser_profile_id, document_id, code_hash, code_last4, voided_at, updated_at)
  ON product_gift_voucher TO bts_app;

-- Each owner kind names exactly its owner; a system account names none.
ALTER TABLE ledger_account DROP CONSTRAINT ledger_account_owner;
ALTER TABLE ledger_account ADD CONSTRAINT ledger_account_owner CHECK (
  CASE
    WHEN kind = 'customer_credit' THEN
      customer_profile_id IS NOT NULL AND order_id IS NULL AND benefit_provider_id IS NULL
        AND pass_id IS NULL AND gift_voucher_id IS NULL
    WHEN kind = 'order' THEN
      customer_profile_id IS NULL AND order_id IS NOT NULL AND benefit_provider_id IS NULL
        AND pass_id IS NULL AND gift_voucher_id IS NULL
    WHEN kind = 'benefit_provider' THEN
      customer_profile_id IS NULL AND order_id IS NULL AND benefit_provider_id IS NOT NULL
        AND pass_id IS NULL AND gift_voucher_id IS NULL
    WHEN kind = 'pass' THEN
      customer_profile_id IS NULL AND order_id IS NULL AND benefit_provider_id IS NULL
        AND pass_id IS NOT NULL AND gift_voucher_id IS NULL
    WHEN kind = 'gift_voucher' THEN
      customer_profile_id IS NULL AND order_id IS NULL AND benefit_provider_id IS NULL
        AND pass_id IS NULL AND gift_voucher_id IS NOT NULL
    ELSE customer_profile_id IS NULL AND order_id IS NULL AND benefit_provider_id IS NULL
      AND pass_id IS NULL AND gift_voucher_id IS NULL
  END);

-- One account per owner, as the other owner kinds (posting resolves accounts with createMany skipDuplicates).
CREATE UNIQUE INDEX ledger_account_one_pass ON ledger_account (centre_id, pass_id) WHERE kind = 'pass';
CREATE UNIQUE INDEX ledger_account_one_voucher ON ledger_account (centre_id, gift_voucher_id) WHERE kind = 'gift_voucher';

-- Prepaid value never goes past zero (BKG-13, design §3): debit positive, so the sum of such an account never goes above 0.
CREATE OR REPLACE FUNCTION ledger_credit_not_negative_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$
DECLARE
  account_kind ledger_account_kind;
BEGIN
  SELECT kind INTO account_kind FROM ledger_account WHERE centre_id = NEW.centre_id AND id = NEW.account_id;
  IF account_kind IN ('customer_credit', 'gift_voucher', 'pass')
    AND (SELECT sum(amount_minor) FROM ledger_entry
         WHERE centre_id = NEW.centre_id AND account_id = NEW.account_id) > 0 THEN
    RAISE EXCEPTION 'ledger_credit_not_negative: % account % would go past zero', account_kind, NEW.account_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;

-- Remaining = granted + Σ delta, never below 0, checked at commit so a return and a use of one request may arrive in any
-- order. Only the platform restore passes, as billing_document_immutable: it replaces allowances and uses as a unit.
CREATE FUNCTION product_pass_allowance_not_overdrawn_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on' THEN
    RETURN NULL;
  END IF;
  IF (SELECT a.uses_granted + coalesce(sum(u.delta), 0)
      FROM product_pass_allowance a
      LEFT JOIN product_pass_use u ON u.centre_id = a.centre_id AND u.allowance_id = a.id
      WHERE a.centre_id = NEW.centre_id AND a.id = NEW.allowance_id
      GROUP BY a.uses_granted) < 0 THEN
    RAISE EXCEPTION 'product_pass_allowance_not_overdrawn: allowance % has too few uses left', NEW.allowance_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION product_pass_allowance_not_overdrawn_guard() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER product_pass_allowance_not_overdrawn AFTER INSERT ON product_pass_use
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION product_pass_allowance_not_overdrawn_guard();

-- A voucher's code is born with its PDF (design §2.4): the hash goes from null to a value once and never changes.
CREATE FUNCTION product_gift_voucher_code_once_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on' THEN
    RETURN NEW;
  END IF;
  IF OLD.code_hash IS NOT NULL AND NEW.code_hash IS DISTINCT FROM OLD.code_hash THEN
    RAISE EXCEPTION 'product_gift_voucher_code_once: a voucher code cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION product_gift_voucher_code_once_guard() FROM PUBLIC;
CREATE TRIGGER product_gift_voucher_code_once BEFORE UPDATE ON product_gift_voucher
  FOR EACH ROW EXECUTE FUNCTION product_gift_voucher_code_once_guard();

CREATE UNIQUE INDEX product_gift_voucher_code ON product_gift_voucher (centre_id, code_hash) WHERE code_hash IS NOT NULL;

-- Each kind's columns (design §2.1). A NULL comparison would let a row through a CHECK, hence the IS NOT NULL.
ALTER TABLE product ADD CONSTRAINT product_price CHECK (price_minor > 0);
ALTER TABLE product ADD CONSTRAINT product_vat_rate CHECK (vat_rate_bp >= 0);
ALTER TABLE product ADD CONSTRAINT product_voucher_value CHECK (voucher_value_minor = price_minor);
ALTER TABLE product ADD CONSTRAINT product_period_months CHECK (period_months IN (1, 12));
ALTER TABLE product ADD CONSTRAINT product_validity_months CHECK (validity_months IN (1, 3, 6, 12));
ALTER TABLE product ADD CONSTRAINT product_one_validity CHECK (validity_months IS NULL OR valid_until_date IS NULL);
ALTER TABLE product ADD CONSTRAINT product_kind_columns CHECK (
  CASE kind
    WHEN 'pass' THEN
      period_months IS NULL AND grants_group_id IS NULL AND horizon_days IS NULL
        AND free_time_activity_id IS NULL AND free_minutes_per_period IS NULL AND voucher_value_minor IS NULL
    WHEN 'membership' THEN
      validity_months IS NULL AND valid_until_date IS NULL AND voucher_value_minor IS NULL
        AND period_months IS NOT NULL AND grants_group_id IS NOT NULL
        AND (free_time_activity_id IS NULL) = (free_minutes_per_period IS NULL)
    WHEN 'gift_voucher' THEN
      vat_rate_bp = 0 AND voucher_value_minor IS NOT NULL
        AND period_months IS NULL AND grants_group_id IS NULL AND horizon_days IS NULL
        AND free_time_activity_id IS NULL AND free_minutes_per_period IS NULL
  END);

ALTER TABLE product_pass_item ADD CONSTRAINT product_pass_item_uses CHECK (uses > 0);
ALTER TABLE product_pass_item ADD CONSTRAINT product_pass_item_minutes CHECK (minutes_per_use > 0);
ALTER TABLE product_pass_allowance ADD CONSTRAINT product_pass_allowance_uses CHECK (uses_granted >= 0);
ALTER TABLE product_pass_allowance ADD CONSTRAINT product_pass_allowance_minutes CHECK (minutes_per_use > 0);
ALTER TABLE product_pass_allowance ADD CONSTRAINT product_pass_allowance_value CHECK (value_per_use_minor >= 0);
ALTER TABLE product_pass_use ADD CONSTRAINT product_pass_use_delta CHECK (delta <> 0);
ALTER TABLE product_pass_use ADD CONSTRAINT product_pass_use_reason CHECK (reason IS NULL OR kind = 'adjustment');
ALTER TABLE product_pass ADD CONSTRAINT product_pass_window CHECK (valid_until IS NULL OR valid_from <= valid_until);
ALTER TABLE product_membership ADD CONSTRAINT product_membership_window CHECK (starts_on <= ends_on);
ALTER TABLE pricing_discount_rule ADD CONSTRAINT pricing_discount_rule_value CHECK (
  value >= 0 AND (kind <> 'percent' OR value <= 10000));
ALTER TABLE pricing_discount_rule ADD CONSTRAINT pricing_discount_rule_window CHECK (
  valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to);
ALTER TABLE product_discount_code ADD CONSTRAINT product_discount_code_window CHECK (
  valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to);

-- passOffers and /codes/check read these on every checkout. A payment that stops being live stops counting, as credit.
CREATE INDEX payment_voucher_reserved_live ON payment (centre_id, reserved_voucher_id)
  WHERE reserved_voucher_minor > 0 AND status IN ('created', 'pending');
CREATE INDEX payment_uses_reserved_live ON payment (centre_id, reserved_allowance_id)
  WHERE reserved_uses > 0 AND status IN ('created', 'pending');

-- Every activity takes a pass and a voucher: a pass appears only where a product names the activity, and a voucher needs a
-- code, so nothing appears by itself; the switch exists to turn one off (BKG-3). RLS is already on, so the owner writes each
-- centre under its own app.centre_id. Sets updated_at itself: @updatedAt is enforced by the client, not the database.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN SELECT id FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    UPDATE catalogue_activity
    SET payment_methods = array_cat(
          payment_methods,
          ARRAY(SELECT m FROM unnest(ARRAY['pass', 'voucher']::payment_method[]) AS m WHERE NOT m = ANY (payment_methods))),
        updated_at = now()
    WHERE centre_id = c.id AND NOT (payment_methods @> ARRAY['pass', 'voucher']::payment_method[]);
  END LOOP;
END $$;
