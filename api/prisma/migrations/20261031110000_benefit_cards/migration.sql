-- CreateTable
CREATE TABLE "benefit_provider" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "mark" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "benefit_provider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "benefit_coverage" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "minutes_per_card" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "benefit_coverage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "benefit_card_use" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "provider_id" UUID NOT NULL,
    "cards_declared" INTEGER NOT NULL,
    "minutes_per_card" INTEGER NOT NULL,
    "cards_used" INTEGER,
    "covered_minutes" INTEGER,
    "covered_minor" INTEGER,
    "confirmed_by_staff_id" UUID,
    "confirmed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "benefit_card_use_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "benefit_provider_centre_id_id_key" ON "benefit_provider"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "benefit_coverage_centre_id_id_key" ON "benefit_coverage"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "benefit_coverage_centre_id_provider_id_activity_id_key" ON "benefit_coverage"("centre_id", "provider_id", "activity_id");

-- CreateIndex
CREATE INDEX "benefit_card_use_centre_id_provider_id_idx" ON "benefit_card_use"("centre_id", "provider_id");

-- CreateIndex
CREATE UNIQUE INDEX "benefit_card_use_centre_id_id_key" ON "benefit_card_use"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "benefit_card_use_centre_id_booking_id_key" ON "benefit_card_use"("centre_id", "booking_id");

-- AddForeignKey
ALTER TABLE "benefit_provider" ADD CONSTRAINT "benefit_provider_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_coverage" ADD CONSTRAINT "benefit_coverage_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_coverage" ADD CONSTRAINT "benefit_coverage_centre_id_provider_id_fkey" FOREIGN KEY ("centre_id", "provider_id") REFERENCES "benefit_provider"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_coverage" ADD CONSTRAINT "benefit_coverage_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_card_use" ADD CONSTRAINT "benefit_card_use_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_card_use" ADD CONSTRAINT "benefit_card_use_centre_id_booking_id_fkey" FOREIGN KEY ("centre_id", "booking_id") REFERENCES "booking"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_card_use" ADD CONSTRAINT "benefit_card_use_centre_id_provider_id_fkey" FOREIGN KEY ("centre_id", "provider_id") REFERENCES "benefit_provider"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "benefit_card_use" ADD CONSTRAINT "benefit_card_use_centre_id_confirmed_by_staff_id_fkey" FOREIGN KEY ("centre_id", "confirmed_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-SQL (benefit-cards design §3.2): what the schema DSL cannot express.

-- An invariant, not data: every centre has a disabled MultiSport row, as new centres get in PlatformCentresService.create
-- (defaultBookingRows). Before RLS is enabled, so the owner writes every centre's row without app.centre_id.
INSERT INTO benefit_provider (id, centre_id, name, mark, enabled, updated_at)
SELECT gen_random_uuid(), c.id, 'MultiSport', 'MS', false, now()
FROM centre c;

-- All three tables are tenant data (ADR-0010).
SELECT app_enable_tenant_rls('benefit_provider');
SELECT app_enable_tenant_rls('benefit_coverage');
SELECT app_enable_tenant_rls('benefit_card_use');

-- A provider's name is unique per centre, case-insensitive (P2002 mapped to BENEFIT_PROVIDER_NAME_TAKEN, ADR-0042).
CREATE UNIQUE INDEX benefit_provider_name ON benefit_provider (centre_id, lower(name)) WHERE deleted_at IS NULL;

-- The calendar mark is up to 3 characters.
ALTER TABLE benefit_provider ADD CONSTRAINT benefit_provider_mark CHECK (char_length(mark) BETWEEN 1 AND 3);

ALTER TABLE benefit_coverage ADD CONSTRAINT benefit_coverage_minutes CHECK (minutes_per_card BETWEEN 1 AND 480);

ALTER TABLE benefit_card_use ADD CONSTRAINT benefit_card_use_amounts CHECK (
  cards_declared >= 0
  AND minutes_per_card BETWEEN 1 AND 480
  AND coalesce(cards_used, 0) >= 0
  AND coalesce(covered_minutes, 0) >= 0
  AND coalesce(covered_minor, 0) >= 0);

-- A confirmation is whole: nothing confirmed until check-in, everything set by it, everything cleared by its undo.
-- confirmed_by_staff_id stays out: an imported visit names no staff member.
ALTER TABLE benefit_card_use ADD CONSTRAINT benefit_card_use_confirmed CHECK (
  (cards_used IS NULL AND covered_minutes IS NULL AND covered_minor IS NULL AND confirmed_at IS NULL)
  OR (cards_used IS NOT NULL AND covered_minutes IS NOT NULL AND covered_minor IS NOT NULL AND confirmed_at IS NOT NULL));
