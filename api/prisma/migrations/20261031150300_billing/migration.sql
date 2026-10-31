-- CreateTable
CREATE TABLE "billing_document" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "number_series_id" UUID,
    "payment_id" UUID,
    "refund_id" UUID,
    "order_id" UUID,
    "subject_profile_id" UUID,
    "original_document_id" UUID,
    "document_id" UUID,
    "number" TEXT NOT NULL,
    "kind" "billing_document_kind" NOT NULL,
    "total_minor" INTEGER NOT NULL,
    "currency" "currency" NOT NULL,
    "vat_breakdown" JSONB NOT NULL,
    "snapshot" JSONB,
    "buyer" JSONB,
    "language" "language" NOT NULL,
    "test_mode" BOOLEAN NOT NULL DEFAULT false,
    "retain_until" DATE,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "rendered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "billing_document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "billing_document_centre_id_subject_profile_id_idx" ON "billing_document"("centre_id", "subject_profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_document_centre_id_id_key" ON "billing_document"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_document_centre_id_number_key" ON "billing_document"("centre_id", "number");

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_number_series_id_fkey" FOREIGN KEY ("centre_id", "number_series_id") REFERENCES "billing_number_series"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_payment_id_fkey" FOREIGN KEY ("centre_id", "payment_id") REFERENCES "payment"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_refund_id_fkey" FOREIGN KEY ("centre_id", "refund_id") REFERENCES "payment_refund"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_order_id_fkey" FOREIGN KEY ("centre_id", "order_id") REFERENCES "sales_order"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_subject_profile_id_fkey" FOREIGN KEY ("centre_id", "subject_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_original_document_id_fkey" FOREIGN KEY ("centre_id", "original_document_id") REFERENCES "billing_document"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_document" ADD CONSTRAINT "billing_document_centre_id_document_id_fkey" FOREIGN KEY ("centre_id", "document_id") REFERENCES "document"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-SQL (payments design §2.13, §3.2): what the schema DSL cannot express.

SELECT app_enable_tenant_rls('billing_document');

-- The runtime role writes only what rendering and the retention sweep need; updated_at because Prisma sets it on every
-- update. bts_platform keeps its rights for a restore (design §2.1).
REVOKE UPDATE, DELETE ON billing_document FROM bts_app;
GRANT UPDATE (document_id, rendered_at, buyer, updated_at) ON billing_document TO bts_app;

-- One receipt and one invoice per payment, one credit note per refund.
CREATE UNIQUE INDEX billing_document_one_per_payment ON billing_document (centre_id, payment_id, kind)
  WHERE kind IN ('receipt', 'invoice');
CREATE UNIQUE INDEX billing_document_one_credit_note ON billing_document (centre_id, refund_id)
  WHERE kind = 'credit_note';

-- An issued document never changes (design §2.13): document_id and rendered_at are set once; after retain_until, buyer
-- and document_id may go to null, and number and amounts stay. Only the platform restore (bts_platform with
-- app.platform_restore on, platform-administration design §14) passes: it nulls original_document_id before a delete
-- (plan P7), and a restore replaces orders, ledger and documents as a unit.
CREATE FUNCTION billing_document_immutable_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$
DECLARE
  retention_over boolean := OLD.retain_until IS NOT NULL AND OLD.retain_until < current_date;
BEGIN
  IF current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on' THEN
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - ARRAY['document_id', 'rendered_at', 'buyer', 'updated_at']
     IS DISTINCT FROM to_jsonb(OLD) - ARRAY['document_id', 'rendered_at', 'buyer', 'updated_at']
    OR (OLD.rendered_at IS NOT NULL AND NEW.rendered_at IS DISTINCT FROM OLD.rendered_at)
    OR (OLD.document_id IS NOT NULL AND NEW.document_id IS DISTINCT FROM OLD.document_id
        AND NOT (NEW.document_id IS NULL AND retention_over))
    OR (NEW.buyer IS DISTINCT FROM OLD.buyer AND NOT (NEW.buyer IS NULL AND retention_over))
  THEN
    RAISE EXCEPTION 'billing_document_immutable: an issued document cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION billing_document_immutable_guard() FROM PUBLIC;
CREATE TRIGGER billing_document_immutable BEFORE UPDATE ON billing_document
  FOR EACH ROW EXECUTE FUNCTION billing_document_immutable_guard();
