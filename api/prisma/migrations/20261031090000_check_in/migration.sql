-- CreateEnum
CREATE TYPE "check_in_mode" AS ENUM ('when_needed', 'off', 'everyone');

-- CreateEnum
CREATE TYPE "check_in_method" AS ENUM ('desk_scan', 'desk_manual', 'self_service');

-- AlterTable
ALTER TABLE "centre_settings" ADD COLUMN     "check_in_mode" "check_in_mode" NOT NULL DEFAULT 'when_needed',
ADD COLUMN     "self_check_in_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "checkin_attendance" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "booking_id" UUID,
    "staff_id" UUID,
    "kiosk_id" UUID,
    "day" DATE NOT NULL,
    "method" "check_in_method" NOT NULL,
    "checked_in_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "checkin_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkin_kiosk" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_by_staff_id" UUID NOT NULL,
    "last_used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "checkin_kiosk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "checkin_attendance_centre_id_booking_id_idx" ON "checkin_attendance"("centre_id", "booking_id");

-- CreateIndex
CREATE INDEX "checkin_attendance_centre_id_person_id_day_idx" ON "checkin_attendance"("centre_id", "person_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_attendance_centre_id_id_key" ON "checkin_attendance"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_kiosk_centre_id_id_key" ON "checkin_kiosk"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_kiosk_centre_id_token_hash_key" ON "checkin_kiosk"("centre_id", "token_hash");

-- CreateIndex
CREATE INDEX "booking_centre_id_status_ends_at_idx" ON "booking"("centre_id", "status", "ends_at");

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_person_id_fkey" FOREIGN KEY ("centre_id", "person_id") REFERENCES "customer_person"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_staff_id_fkey" FOREIGN KEY ("centre_id", "staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_kiosk_id_fkey" FOREIGN KEY ("centre_id", "kiosk_id") REFERENCES "checkin_kiosk"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_kiosk" ADD CONSTRAINT "checkin_kiosk_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_kiosk" ADD CONSTRAINT "checkin_kiosk_centre_id_created_by_staff_id_fkey" FOREIGN KEY ("centre_id", "created_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-SQL (check-in design §3.2): what the schema DSL cannot express.

-- Both tables are tenant data (ADR-0010).
SELECT app_enable_tenant_rls('checkin_attendance');
SELECT app_enable_tenant_rls('checkin_kiosk');

-- One live row per person, booking and day (XC-25); an undone check-in is soft-deleted, so a re-check-in writes a fresh
-- row. Camp sessions (booking_id null) get their own rule with the card that writes them.
CREATE UNIQUE INDEX checkin_attendance_one_live ON checkin_attendance (centre_id, person_id, booking_id, day)
  WHERE deleted_at IS NULL AND booking_id IS NOT NULL;

-- A self check-in names its kiosk and no staff member; a desk check-in names no kiosk (staff_id stays nullable for
-- seeded history).
ALTER TABLE checkin_attendance ADD CONSTRAINT checkin_attendance_actor CHECK (
  (method = 'self_service' AND kiosk_id IS NOT NULL AND staff_id IS NULL)
  OR (method <> 'self_service' AND kiosk_id IS NULL));

-- Only the sha256 of a kiosk token is stored, as lower-case hex (ADR draft B).
ALTER TABLE checkin_kiosk ADD CONSTRAINT checkin_kiosk_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$');

-- Self check-in cannot be on while check-in is off. Both enum types are created above, so their values may be used in
-- this transaction (the PostgreSQL limit applies only to values added to an existing type).
ALTER TABLE centre_settings ADD CONSTRAINT centre_settings_self_check_in CHECK (
  check_in_mode <> 'off' OR NOT self_check_in_enabled);
