-- AlterEnum
ALTER TYPE "data_access_kind" ADD VALUE 'entry_view';

-- AlterTable
ALTER TABLE "customer_profile" ADD COLUMN     "entry_token" TEXT;

-- AlterTable
ALTER TABLE "checkin_attendance" ADD COLUMN     "activity_id" UUID,
ADD COLUMN     "client_request_id" TEXT,
ADD COLUMN     "membership_id" UUID,
ADD COLUMN     "pass_use_id" UUID;

-- AlterTable
ALTER TABLE "product_pass_use" ADD COLUMN     "uid" UUID NOT NULL DEFAULT gen_random_uuid();

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_centre_id_entry_token_key" ON "customer_profile"("centre_id", "entry_token");

-- CreateIndex
CREATE INDEX "checkin_attendance_centre_id_day_idx" ON "checkin_attendance"("centre_id", "day");

-- CreateIndex
CREATE INDEX "checkin_attendance_centre_id_pass_use_id_idx" ON "checkin_attendance"("centre_id", "pass_use_id");

-- CreateIndex
CREATE INDEX "checkin_attendance_centre_id_membership_id_idx" ON "checkin_attendance"("centre_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_attendance_centre_id_client_request_id_key" ON "checkin_attendance"("centre_id", "client_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_use_centre_id_uid_key" ON "product_pass_use"("centre_id", "uid");

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_pass_use_id_fkey" FOREIGN KEY ("centre_id", "pass_use_id") REFERENCES "product_pass_use"("centre_id", "uid") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_attendance" ADD CONSTRAINT "checkin_attendance_centre_id_membership_id_fkey" FOREIGN KEY ("centre_id", "membership_id") REFERENCES "product_membership"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Centre modules design §4.2: an attendance is about a booking, or is an entry taken from one thing, or was imported.
ALTER TABLE checkin_attendance ADD CONSTRAINT checkin_attendance_entry CHECK (
  (booking_id IS NULL OR (activity_id IS NULL AND pass_use_id IS NULL AND membership_id IS NULL))
  AND (pass_use_id IS NULL OR membership_id IS NULL)
  AND (booking_id IS NOT NULL OR method = 'imported' OR pass_use_id IS NOT NULL OR membership_id IS NOT NULL));
