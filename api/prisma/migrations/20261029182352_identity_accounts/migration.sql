-- agent-stack:hand-sql (ADR-0010): the customer-number sequence must exist before customer_profile's column default.
CREATE SEQUENCE customer_number_seq START 100001;   -- one global series; a sequence never collides, imports keep theirs

-- CreateEnum
CREATE TYPE "staff_role" AS ENUM ('reception', 'centre_admin');

-- CreateEnum
CREATE TYPE "person_relation" AS ENUM ('self', 'child', 'partner', 'other');

-- CreateEnum
CREATE TYPE "consent_kind" AS ENUM ('terms', 'privacy', 'marketing');

-- CreateEnum
CREATE TYPE "consent_source" AS ENUM ('sign_up', 'account_settings', 'desk', 'imported');

-- AlterTable
ALTER TABLE "centre_site" ADD COLUMN     "terms_version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "identity_user_account" (
    "id" UUID NOT NULL,
    "keycloak_subject" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "first_name" TEXT,
    "last_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "identity_user_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_staff_member" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "user_account_id" UUID NOT NULL,
    "role" "staff_role" NOT NULL,
    "can_refund" BOOLEAN NOT NULL DEFAULT false,
    "can_export" BOOLEAN NOT NULL DEFAULT false,
    "invitation_sent_at" TIMESTAMPTZ(3),
    "activated_at" TIMESTAMPTZ(3),
    "last_sign_in_at" TIMESTAMPTZ(3),
    "deactivated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "identity_staff_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_profile" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "user_account_id" UUID,
    "customer_number" TEXT NOT NULL DEFAULT (nextval('customer_number_seq'::regclass))::text,
    "email_normalized" TEXT,
    "phone_e164" TEXT,
    "phone_raw" TEXT,
    "language" "language" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "customer_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_person" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "relation" "person_relation" NOT NULL DEFAULT 'self',
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "date_of_birth" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "customer_person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_consent" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "kind" "consent_kind" NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "source" "consent_source" NOT NULL,
    "terms_version" INTEGER,
    "given_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "customer_consent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "identity_user_account_keycloak_subject_key" ON "identity_user_account"("keycloak_subject");

-- CreateIndex
CREATE UNIQUE INDEX "identity_user_account_email_key" ON "identity_user_account"("email");

-- CreateIndex
CREATE UNIQUE INDEX "identity_staff_member_centre_id_user_account_id_key" ON "identity_staff_member"("centre_id", "user_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "identity_staff_member_centre_id_id_key" ON "identity_staff_member"("centre_id", "id");

-- CreateIndex
CREATE INDEX "customer_profile_centre_id_phone_e164_idx" ON "customer_profile"("centre_id", "phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_centre_id_user_account_id_key" ON "customer_profile"("centre_id", "user_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_centre_id_customer_number_key" ON "customer_profile"("centre_id", "customer_number");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_centre_id_email_normalized_key" ON "customer_profile"("centre_id", "email_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_centre_id_id_key" ON "customer_profile"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_person_centre_id_id_key" ON "customer_person"("centre_id", "id");

-- CreateIndex
CREATE INDEX "customer_consent_centre_id_customer_profile_id_kind_given_a_idx" ON "customer_consent"("centre_id", "customer_profile_id", "kind", "given_at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_consent_centre_id_id_key" ON "customer_consent"("centre_id", "id");

-- AddForeignKey
ALTER TABLE "identity_staff_member" ADD CONSTRAINT "identity_staff_member_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_staff_member" ADD CONSTRAINT "identity_staff_member_user_account_id_fkey" FOREIGN KEY ("user_account_id") REFERENCES "identity_user_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_user_account_id_fkey" FOREIGN KEY ("user_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_person" ADD CONSTRAINT "customer_person_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_person" ADD CONSTRAINT "customer_person_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_consent" ADD CONSTRAINT "customer_consent_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_consent" ADD CONSTRAINT "customer_consent_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): RLS, grants, the identity sync function, partial unique and CHECKs,
-- not expressible in schema.prisma.
SELECT app_enable_tenant_rls('identity_staff_member');
SELECT app_enable_tenant_rls('customer_profile');
SELECT app_enable_tenant_rls('customer_person');
SELECT app_enable_tenant_rls('customer_consent');
REVOKE INSERT, UPDATE, DELETE ON identity_user_account FROM bts_app;   -- platform-level: written only via the function
REVOKE UPDATE, DELETE ON customer_consent FROM bts_app;                -- append-only consent log (GDPR-3)
-- Upserts the Keycloak identity mirror; the only write path to identity_user_account for bts_app (ADR-0018 draft).
-- An e-mail held by another subject raises 23505 (identity_user_account_email_key).
CREATE FUNCTION app_sync_user_account(subject text, email text, first text, last text) RETURNS uuid
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
  INSERT INTO identity_user_account (id, keycloak_subject, email, first_name, last_name, updated_at)
  VALUES (gen_random_uuid(), $1, lower(btrim($2)), $3, $4, now())
  ON CONFLICT (keycloak_subject) DO UPDATE
    SET email = EXCLUDED.email, first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, updated_at = now()
  RETURNING id
$$;
REVOKE EXECUTE ON FUNCTION app_sync_user_account(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_sync_user_account(text, text, text, text) TO bts_app, bts_platform;
-- Version 1: exactly one self person per profile (XC-25; P4 family members are further rows).
CREATE UNIQUE INDEX customer_person_one_self ON customer_person (centre_id, customer_profile_id) WHERE relation = 'self';
ALTER TABLE identity_user_account ADD CONSTRAINT identity_user_account_email_lower CHECK (email = lower(btrim(email)));
ALTER TABLE customer_profile ADD CONSTRAINT customer_profile_email_normalized_lower
  CHECK (email_normalized = lower(btrim(email_normalized)));
ALTER TABLE customer_profile ADD CONSTRAINT customer_profile_phone_e164_format CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$');
