-- AlterTable
ALTER TABLE "product_pass_use" ADD COLUMN     "client_request_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "product_pass_use_centre_id_client_request_id_key" ON "product_pass_use"("centre_id", "client_request_id");
