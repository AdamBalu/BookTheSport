-- CreateEnum
CREATE TYPE "snapshot_kind" AS ENUM ('manual', 'pre_restore', 'pre_import');

-- CreateEnum
CREATE TYPE "snapshot_status" AS ENUM ('running', 'ready', 'failed', 'expired');

-- CreateEnum
CREATE TYPE "restore_status" AS ENUM ('running', 'completed', 'failed');

-- AlterTable
ALTER TABLE "centre" ADD COLUMN     "suspended_at" TIMESTAMPTZ(3),
ADD COLUMN     "updated_by" TEXT;

-- CreateTable
CREATE TABLE "platform_centre_snapshot" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "kind" "snapshot_kind" NOT NULL,
    "status" "snapshot_status" NOT NULL DEFAULT 'running',
    "schema_fingerprint" TEXT,
    "byte_size" BIGINT,
    "sha256" TEXT,
    "counts" JSONB,
    "failure_code" TEXT,
    "requested_by_account_id" UUID,
    "finished_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "platform_centre_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_centre_restore" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "snapshot_id" UUID NOT NULL,
    "pre_restore_snapshot_id" UUID,
    "status" "restore_status" NOT NULL DEFAULT 'running',
    "counts" JSONB,
    "failure_code" TEXT,
    "requested_by_account_id" UUID,
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "platform_centre_restore_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_centre_snapshot_centre_id_created_at_idx" ON "platform_centre_snapshot"("centre_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_centre_restore_centre_id_created_at_idx" ON "platform_centre_restore"("centre_id", "created_at");

-- AddForeignKey
ALTER TABLE "platform_centre_snapshot" ADD CONSTRAINT "platform_centre_snapshot_requested_by_account_id_fkey" FOREIGN KEY ("requested_by_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_centre_restore" ADD CONSTRAINT "platform_centre_restore_requested_by_account_id_fkey" FOREIGN KEY ("requested_by_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): CHECK, partial uniques and grants, not expressible in schema.prisma.
ALTER TABLE centre ADD CONSTRAINT centre_suspension_consistent CHECK (
  (status = 'suspended') = (suspended_at IS NOT NULL));                 -- PLT-2: the date is set iff suspended
CREATE UNIQUE INDEX platform_centre_snapshot_one_running ON platform_centre_snapshot (centre_id)
  WHERE status = 'running';                                             -- one data job per centre (ADR-0034 draft)
CREATE UNIQUE INDEX platform_centre_restore_one_running ON platform_centre_restore (centre_id)
  WHERE status = 'running';
REVOKE ALL ON platform_centre_snapshot, platform_centre_restore FROM bts_app;   -- XC-20: never seen by the tenant role
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_centre_snapshot, platform_centre_restore TO bts_platform;  -- explicit,
-- not only through the default privileges of 20261029161221_tenancy_foundation, which hold for the owner that set them
