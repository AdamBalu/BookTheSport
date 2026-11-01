-- agent-stack:hand-sql (data-migration plan P3; ADR-0010, ADR-0059). bts_import is provisioned outside migrations, like
-- bts_customer_erasure (dev: docker/postgres/init/01-roles.sql; tests: test/pglite-db.ts, test/config/pg-global-setup.ts).
-- The membership is checked too: with INHERIT, bts_platform would silently regain what it was denied through bts_app.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_import') THEN
    RAISE EXCEPTION 'role bts_import must be provisioned first (docker/postgres/init/01-roles.sql)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_import'
                 AND NOT rolsuper AND NOT rolcanlogin AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'role bts_import must be NOLOGIN, NOSUPERUSER and NOBYPASSRLS';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_auth_members a
                 JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member
                 WHERE r.rolname = 'bts_app' AND m.rolname = 'bts_import' AND a.inherit_option) THEN
    RAISE EXCEPTION 'bts_import must inherit bts_app (GRANT bts_app TO bts_import)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_auth_members a
                 JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member
                 WHERE r.rolname = 'bts_import' AND m.rolname = 'bts_platform' AND a.set_option AND NOT a.inherit_option) THEN
    RAISE EXCEPTION 'bts_platform must hold bts_import WITH INHERIT FALSE, SET TRUE';
  END IF;
END $$;

-- CreateEnum
CREATE TYPE "import_system" AS ENUM ('clubspire', 'csv', 'other');

-- CreateEnum
CREATE TYPE "import_batch_status" AS ENUM ('staged', 'dry_run_reported', 'committing', 'committed', 'failed', 'reverted');

-- CreateEnum
CREATE TYPE "import_entity_type" AS ENUM ('activity', 'resource', 'price_list', 'customer_group', 'customer_profile', 'person', 'group_membership', 'product', 'pass', 'membership', 'gift_voucher', 'booking', 'order', 'ledger_account', 'billing_document', 'add_on', 'opening_schedule', 'opening_exception', 'resource_closure', 'company', 'number_series', 'discount_code', 'visit', 'credit_balance', 'debt', 'past_payment', 'benefit_provider');

-- CreateEnum
CREATE TYPE "import_tombstone_kind" AS ENUM ('external_id', 'email');

-- AlterTable
ALTER TABLE "customer_consent" ADD COLUMN     "import_batch_id" UUID;

-- CreateTable
CREATE TABLE "import_source" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "system" "import_system" NOT NULL,
    "label" TEXT NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "import_source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batch" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "started_by_account_id" UUID,
    "support_grant_id" UUID NOT NULL,
    "report_document_id" UUID,
    "report_sha256" TEXT,
    "pre_import_snapshot_id" UUID,
    "status" "import_batch_status" NOT NULL DEFAULT 'staged',
    "cutover_at" TIMESTAMPTZ(3) NOT NULL,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "progress" JSONB,
    "reconciliation" JSONB,
    "failure_code" TEXT,
    "checked_at" TIMESTAMPTZ(3),
    "committed_at" TIMESTAMPTZ(3),
    "verified_at" TIMESTAMPTZ(3),
    "went_live_at" TIMESTAMPTZ(3),
    "purged_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "import_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_external_ref" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "last_batch_id" UUID NOT NULL,
    "entity_type" "import_entity_type" NOT NULL,
    "external_id" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "import_external_ref_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imported_payment" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "order_id" UUID,
    "import_batch_id" UUID NOT NULL,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "currency" "currency" NOT NULL,
    "method_label" TEXT,
    "reference" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "imported_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_tombstone" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "hash" TEXT NOT NULL,
    "kind" "import_tombstone_kind" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "import_tombstone_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "import_source_centre_id_id_key" ON "import_source"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_source_centre_id_label_key" ON "import_source"("centre_id", "label");

-- CreateIndex
CREATE INDEX "import_batch_centre_id_source_id_idx" ON "import_batch"("centre_id", "source_id");

-- CreateIndex
CREATE INDEX "import_batch_centre_id_support_grant_id_idx" ON "import_batch"("centre_id", "support_grant_id");

-- CreateIndex
CREATE INDEX "import_batch_centre_id_status_idx" ON "import_batch"("centre_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "import_batch_centre_id_id_key" ON "import_batch"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_batch_centre_id_report_document_id_key" ON "import_batch"("centre_id", "report_document_id");

-- CreateIndex
CREATE INDEX "import_external_ref_centre_id_entity_type_entity_id_idx" ON "import_external_ref"("centre_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "import_external_ref_centre_id_last_batch_id_idx" ON "import_external_ref"("centre_id", "last_batch_id");

-- CreateIndex
CREATE INDEX "import_external_ref_centre_id_source_id_idx" ON "import_external_ref"("centre_id", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_external_ref_centre_id_id_key" ON "import_external_ref"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_external_ref_source_id_entity_type_external_id_key" ON "import_external_ref"("source_id", "entity_type", "external_id");

-- CreateIndex
CREATE INDEX "imported_payment_centre_id_customer_profile_id_paid_at_idx" ON "imported_payment"("centre_id", "customer_profile_id", "paid_at");

-- CreateIndex
CREATE INDEX "imported_payment_centre_id_order_id_idx" ON "imported_payment"("centre_id", "order_id");

-- CreateIndex
CREATE INDEX "imported_payment_centre_id_import_batch_id_idx" ON "imported_payment"("centre_id", "import_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "imported_payment_centre_id_id_key" ON "imported_payment"("centre_id", "id");

-- CreateIndex
CREATE INDEX "import_tombstone_centre_id_source_id_idx" ON "import_tombstone"("centre_id", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_tombstone_centre_id_id_key" ON "import_tombstone"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_tombstone_centre_id_hash_key" ON "import_tombstone"("centre_id", "hash");

-- CreateIndex
CREATE INDEX "customer_consent_centre_id_import_batch_id_idx" ON "customer_consent"("centre_id", "import_batch_id");

-- AddForeignKey
ALTER TABLE "customer_consent" ADD CONSTRAINT "customer_consent_centre_id_import_batch_id_fkey" FOREIGN KEY ("centre_id", "import_batch_id") REFERENCES "import_batch"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_source" ADD CONSTRAINT "import_source_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_centre_id_source_id_fkey" FOREIGN KEY ("centre_id", "source_id") REFERENCES "import_source"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_started_by_account_id_fkey" FOREIGN KEY ("started_by_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_centre_id_support_grant_id_fkey" FOREIGN KEY ("centre_id", "support_grant_id") REFERENCES "centre_support_grant"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_centre_id_report_document_id_fkey" FOREIGN KEY ("centre_id", "report_document_id") REFERENCES "document"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_external_ref" ADD CONSTRAINT "import_external_ref_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_external_ref" ADD CONSTRAINT "import_external_ref_centre_id_source_id_fkey" FOREIGN KEY ("centre_id", "source_id") REFERENCES "import_source"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_external_ref" ADD CONSTRAINT "import_external_ref_centre_id_last_batch_id_fkey" FOREIGN KEY ("centre_id", "last_batch_id") REFERENCES "import_batch"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_payment" ADD CONSTRAINT "imported_payment_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_payment" ADD CONSTRAINT "imported_payment_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_payment" ADD CONSTRAINT "imported_payment_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_payment" ADD CONSTRAINT "imported_payment_centre_id_import_batch_id_fkey" FOREIGN KEY ("centre_id", "import_batch_id") REFERENCES "import_batch"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_tombstone" ADD CONSTRAINT "import_tombstone_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_tombstone" ADD CONSTRAINT "import_tombstone_centre_id_source_id_fkey" FOREIGN KEY ("centre_id", "source_id") REFERENCES "import_source"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- agent-stack:hand-sql (data-migration design §4, §5.2, §15.1; plan P3, P8). Every table the schema cannot express or
-- that lies outside it. Forced RLS on all five; none is soft-deleted.
SELECT app_enable_tenant_rls('import_source');
SELECT app_enable_tenant_rls('import_batch');
SELECT app_enable_tenant_rls('import_external_ref');
SELECT app_enable_tenant_rls('imported_payment');
SELECT app_enable_tenant_rls('import_tombstone');

-- One generic staging table, outside the ERD and the snapshots: the catalog reads only `public`. No FK to import_batch: a
-- revert restores import_batch while these rows stay. `entity_type` is text because staged files without a ref of their
-- own (consents, notes) have no ImportEntityType.
CREATE SCHEMA import_staging;
CREATE TABLE import_staging.row (
  batch_id uuid NOT NULL,
  centre_id uuid NOT NULL,
  entity_type text NOT NULL,
  seq integer NOT NULL,
  file text NOT NULL,
  row_no integer NOT NULL,
  external_id text,
  raw jsonb NOT NULL,
  normalized jsonb,
  target_id uuid,
  checksum text,
  plan text CHECK (plan IN ('create', 'adopt', 'update', 'unchanged', 'skip', 'tombstoned')),
  problems jsonb,
  PRIMARY KEY (batch_id, entity_type, seq)
);
CREATE INDEX row_batch_id_entity_type_external_id_idx ON import_staging.row (batch_id, entity_type, external_id);
SELECT app_enable_tenant_rls('import_staging.row');

-- Plan P8: moves the customer numbers past the highest imported one, and never back. On the owner's rights, because a
-- role that can only use the sequence cannot read or set it. EXECUTE for bts_import only (next migration).
CREATE FUNCTION app_import_advance_customer_number(p_max bigint) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
DECLARE
  current_last bigint;
BEGIN
  SELECT last_value INTO current_last FROM customer_number_seq;
  IF p_max > current_last THEN
    PERFORM setval('customer_number_seq', GREATEST(p_max, current_last));
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION app_import_advance_customer_number(bigint) FROM PUBLIC;
