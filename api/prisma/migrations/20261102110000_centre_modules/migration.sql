-- AlterTable
ALTER TABLE "centre" ADD COLUMN     "module_benefit_cards" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "module_check_in" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "module_credit" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "module_online_payments" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "module_passes" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "module_reservations" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "module_student_status" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "module_vouchers" BOOLEAN NOT NULL DEFAULT true;

-- Hand-written (centre modules design §3, §4.1): rule 1 and rule 2, the last word under the api's own refusals.
ALTER TABLE centre ADD CONSTRAINT centre_modules_core CHECK (module_reservations OR module_passes);
ALTER TABLE centre ADD CONSTRAINT centre_modules_benefit
  CHECK (NOT module_benefit_cards OR (module_reservations AND module_check_in));
