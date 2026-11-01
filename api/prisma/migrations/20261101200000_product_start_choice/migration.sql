-- AlterTable
ALTER TABLE "product" ADD COLUMN     "start_choice" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "start_choice_days" INTEGER NOT NULL DEFAULT 90;

-- A voucher has no start, and a fixed last day leaves no room to choose one. Hand-SQL: Prisma has no CHECK.
ALTER TABLE "product" ADD CONSTRAINT product_start_choice CHECK (
  start_choice_days BETWEEN 1 AND 365
  AND (NOT start_choice OR (kind <> 'gift_voucher' AND valid_until_date IS NULL))
);
