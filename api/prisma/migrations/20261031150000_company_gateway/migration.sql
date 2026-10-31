-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('gateway', 'credit', 'pass', 'voucher', 'benefit_card');

-- CreateEnum
CREATE TYPE "country" AS ENUM ('CZ', 'SK');

-- CreateEnum
CREATE TYPE "billing_document_kind" AS ENUM ('receipt', 'invoice', 'credit_note');

-- CreateEnum
CREATE TYPE "payment_provider" AS ENUM ('comgate', 'stripe');

-- AlterTable
ALTER TABLE "catalogue_activity" ADD COLUMN     "payment_methods" "payment_method"[] DEFAULT ARRAY['gateway']::"payment_method"[];

-- AlterTable
ALTER TABLE "catalogue_add_on" ADD COLUMN     "vat_rate_bp" INTEGER;

-- CreateTable
CREATE TABLE "centre_company" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "legal_name" TEXT NOT NULL,
    "ico" TEXT,
    "dic" TEXT,
    "address_lines" TEXT[],
    "country" "country" NOT NULL,
    "vat_payer" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "centre_company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_number_series" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "kind" "billing_document_kind" NOT NULL,
    "pattern" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "start_number" INTEGER NOT NULL,
    "next_number" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "billing_number_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_gateway_account" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "provider" "payment_provider" NOT NULL,
    "merchant_id" TEXT NOT NULL,
    "secret_ciphertext" BYTEA NOT NULL,
    "key_ref" TEXT NOT NULL,
    "test_mode" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "payment_gateway_account_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "centre_company_centre_id_key" ON "centre_company"("centre_id");

-- CreateIndex
CREATE UNIQUE INDEX "centre_company_centre_id_id_key" ON "centre_company"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_number_series_centre_id_id_key" ON "billing_number_series"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_number_series_centre_id_kind_key" ON "billing_number_series"("centre_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "payment_gateway_account_centre_id_id_key" ON "payment_gateway_account"("centre_id", "id");

-- AddForeignKey
ALTER TABLE "centre_company" ADD CONSTRAINT "centre_company_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_number_series" ADD CONSTRAINT "billing_number_series_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_gateway_account" ADD CONSTRAINT "payment_gateway_account_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-SQL (payments design §3.2): what the schema DSL cannot express.

-- All three tables are tenant data (ADR-0010).
SELECT app_enable_tenant_rls('centre_company');
SELECT app_enable_tenant_rls('billing_number_series');
SELECT app_enable_tenant_rls('payment_gateway_account');

-- One active gateway account per provider; a replaced one is archived, and in-flight payments stay pinned to it.
CREATE UNIQUE INDEX payment_gateway_account_one_active ON payment_gateway_account (centre_id, provider)
  WHERE archived_at IS NULL;

-- A printed number is never issued twice: nextNumber goes down only with a higher year (design §2.10). Only the platform
-- restore (bts_platform with app.platform_restore on, platform-administration design §14) replaces a series as a unit,
-- and keeps the higher values itself (payments design §7.7; plan P7).
CREATE FUNCTION number_series_only_up_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.next_number < OLD.next_number AND NEW.year <= OLD.year THEN
    RAISE EXCEPTION 'number_series_only_up: a number goes down only with a higher year'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION number_series_only_up_guard() FROM PUBLIC;
CREATE TRIGGER number_series_only_up BEFORE UPDATE ON billing_number_series
  FOR EACH ROW EXECUTE FUNCTION number_series_only_up_guard();
