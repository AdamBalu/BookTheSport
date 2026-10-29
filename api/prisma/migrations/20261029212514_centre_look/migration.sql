-- CreateEnum
CREATE TYPE "document_kind" AS ENUM ('centre_logo', 'centre_photo', 'centre_map', 'receipt_pdf', 'invoice_pdf', 'credit_note_pdf', 'voucher_pdf', 'data_export', 'import_report');

-- CreateEnum
CREATE TYPE "document_sensitivity" AS ENUM ('public', 'internal', 'personal', 'special_category');

-- CreateEnum
CREATE TYPE "actor_kind" AS ENUM ('customer', 'staff', 'platform_admin', 'system', 'import');

-- AlterTable
ALTER TABLE "centre_site" ADD COLUMN     "address_city" TEXT,
ADD COLUMN     "address_note" TEXT,
ADD COLUMN     "address_postal_code" TEXT,
ADD COLUMN     "address_street" TEXT,
ADD COLUMN     "contact_email" TEXT,
ADD COLUMN     "contact_phone_e164" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "font_pair_key" TEXT NOT NULL DEFAULT 'manrope',
ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "logo_document_id" UUID,
ADD COLUMN     "longitude" DOUBLE PRECISION,
ADD COLUMN     "map_document_id" UUID,
ADD COLUMN     "privacy_text" TEXT,
ADD COLUMN     "rules_text" TEXT,
ADD COLUMN     "tagline" TEXT,
ADD COLUMN     "terms_text" TEXT,
ADD COLUMN     "terms_updated_at" TIMESTAMPTZ(3),
ADD COLUMN     "updated_by" TEXT;

-- CreateTable
CREATE TABLE "centre_photo" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "centre_photo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "subject_profile_id" UUID,
    "kind" "document_kind" NOT NULL,
    "sensitivity" "document_sensitivity" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "encryption_key_ref" TEXT,
    "retain_until" DATE,
    "content_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "image_width" INTEGER,
    "image_height" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log_entry" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID,
    "actor_account_id" UUID,
    "actor_kind" "actor_kind" NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "old_values" JSONB,
    "new_values" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "audit_log_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "centre_photo_centre_id_id_key" ON "centre_photo"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "centre_photo_centre_id_document_id_key" ON "centre_photo"("centre_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_storage_key_key" ON "document"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "document_centre_id_id_key" ON "document"("centre_id", "id");

-- CreateIndex
CREATE INDEX "audit_log_entry_centre_id_entity_type_entity_id_created_at_idx" ON "audit_log_entry"("centre_id", "entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "audit_log_entry_centre_id_id_key" ON "audit_log_entry"("centre_id", "id");

-- AddForeignKey
ALTER TABLE "centre_site" ADD CONSTRAINT "centre_site_centre_id_logo_document_id_fkey" FOREIGN KEY ("centre_id", "logo_document_id") REFERENCES "document"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "centre_site" ADD CONSTRAINT "centre_site_centre_id_map_document_id_fkey" FOREIGN KEY ("centre_id", "map_document_id") REFERENCES "document"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "centre_photo" ADD CONSTRAINT "centre_photo_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "centre_photo" ADD CONSTRAINT "centre_photo_centre_id_document_id_fkey" FOREIGN KEY ("centre_id", "document_id") REFERENCES "document"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_centre_id_subject_profile_id_fkey" FOREIGN KEY ("centre_id", "subject_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log_entry" ADD CONSTRAINT "audit_log_entry_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log_entry" ADD CONSTRAINT "audit_log_entry_actor_account_id_fkey" FOREIGN KEY ("actor_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): RLS, grants and CHECKs, not expressible in schema.prisma.
SELECT app_enable_tenant_rls('document');
SELECT app_enable_tenant_rls('centre_photo');
SELECT app_enable_tenant_rls('audit_log_entry');
REVOKE UPDATE ON document FROM bts_app;                        -- immutable: a new upload is a new Document (ADR-0025 draft)
REVOKE UPDATE, DELETE ON audit_log_entry FROM bts_app;         -- append-only audit log (XC-26, ADR-0028 draft)
ALTER TABLE document ADD CONSTRAINT document_storage_key_format CHECK (
  storage_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z0-9]{1,8}$'
  AND starts_with(storage_key, centre_id::text || '/' || id::text || '.'));   -- the store's key is <centreId>/<id>.<ext>
ALTER TABLE document ADD CONSTRAINT document_sha256_hex CHECK (sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE document ADD CONSTRAINT document_byte_size_positive CHECK (byte_size > 0);
ALTER TABLE document ADD CONSTRAINT document_image_size CHECK (
  (image_width IS NULL AND image_height IS NULL) OR (image_width > 0 AND image_height > 0));
ALTER TABLE centre_photo ADD CONSTRAINT centre_photo_sort_order_positive CHECK (sort_order >= 0);
ALTER TABLE centre_site ADD CONSTRAINT centre_site_location CHECK (
  (latitude IS NULL AND longitude IS NULL)
  OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180));        -- both or neither, in range
ALTER TABLE centre_site ADD CONSTRAINT centre_site_contact_phone_e164_format
  CHECK (contact_phone_e164 ~ '^\+[1-9][0-9]{6,14}$');
ALTER TABLE centre_site ADD CONSTRAINT centre_site_contact_email_lower
  CHECK (contact_email = lower(btrim(contact_email)));
