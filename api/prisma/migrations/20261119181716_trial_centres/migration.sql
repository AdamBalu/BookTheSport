-- CreateEnum
CREATE TYPE "centre_kind" AS ENUM ('standard', 'trial');

-- CreateEnum
CREATE TYPE "trial_status" AS ENUM ('provisioning', 'ready', 'failed');

-- AlterTable
ALTER TABLE "centre" ADD COLUMN     "kind" "centre_kind" NOT NULL DEFAULT 'standard',
ADD COLUMN     "trial_expires_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "identity_user_account" ADD COLUMN     "trial_centre_id" UUID;

-- CreateTable
CREATE TABLE "platform_trial_signup" (
    "id" UUID NOT NULL,
    "centre_id" UUID,
    "status" "trial_status" NOT NULL DEFAULT 'provisioning',
    "client_hash" BYTEA NOT NULL,
    "status_token_hash" BYTEA NOT NULL,
    "centre_name" TEXT NOT NULL,
    "language" "language" NOT NULL,
    "slug_token" TEXT NOT NULL,
    "keycloak_subject" TEXT,
    "failure_code" TEXT,
    "ready_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "platform_trial_signup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_trial_signup_centre_id_key" ON "platform_trial_signup"("centre_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_trial_signup_slug_token_key" ON "platform_trial_signup"("slug_token");

-- CreateIndex
CREATE UNIQUE INDEX "platform_trial_signup_keycloak_subject_key" ON "platform_trial_signup"("keycloak_subject");

-- CreateIndex
CREATE INDEX "platform_trial_signup_client_hash_created_at_idx" ON "platform_trial_signup"("client_hash", "created_at");

-- CreateIndex
CREATE INDEX "platform_trial_signup_status_created_at_idx" ON "platform_trial_signup"("status", "created_at");

-- CreateIndex
CREATE INDEX "identity_user_account_trial_centre_id_idx" ON "identity_user_account"("trial_centre_id");

-- AddForeignKey
ALTER TABLE "platform_trial_signup" ADD CONSTRAINT "platform_trial_signup_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_user_account" ADD CONSTRAINT "identity_user_account_trial_centre_id_fkey" FOREIGN KEY ("trial_centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- agent-stack:hand-sql (trial design §5.2): CHECK, partial index and grants, not expressible in schema.prisma.
ALTER TABLE centre ADD CONSTRAINT centre_trial_expiry CHECK (
  (kind = 'trial') = (trial_expires_at IS NOT NULL));                   -- PLT-5: the expiry is set iff a trial
CREATE INDEX centre_trial_expiry_idx ON centre (trial_expires_at)
  WHERE kind = 'trial';                                                 -- the trial lifecycle task's scan
REVOKE ALL ON platform_trial_signup FROM bts_app;                       -- XC-20: never seen by the tenant role
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_trial_signup TO bts_platform;  -- explicit, not only through the
-- default privileges of 20261029161221_tenancy_foundation, which hold for the owner that set them
