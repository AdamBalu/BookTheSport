-- AlterEnum
ALTER TYPE "data_access_kind" ADD VALUE 'booking_view';

-- AlterEnum
ALTER TYPE "order_line_kind" ADD VALUE 'reversal';

-- AlterTable
ALTER TABLE "sales_order_line" ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "sales_order_line_centre_id_booking_id_revision_idx" ON "sales_order_line"("centre_id", "booking_id", "revision");
