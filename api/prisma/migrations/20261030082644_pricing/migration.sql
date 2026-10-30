-- CreateEnum
CREATE TYPE "group_join_rule" AS ENUM ('automatic', 'manual', 'desk_verified');

-- CreateEnum
CREATE TYPE "group_validity_kind" AS ENUM ('permanent', 'until_date', 'yearly', 'months', 'document');

-- CreateEnum
CREATE TYPE "group_membership_source" AS ENUM ('manual', 'desk_verified', 'customer_claimed', 'membership', 'imported');

-- CreateEnum
CREATE TYPE "price_unit" AS ENUM ('per_hour', 'per_slot');

-- CreateEnum
CREATE TYPE "price_list_status" AS ENUM ('draft', 'published', 'archived');

-- CreateTable
CREATE TABLE "pricing_customer_group" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "join_rule" "group_join_rule" NOT NULL,
    "validity_kind" "group_validity_kind" NOT NULL,
    "valid_until_date" DATE,
    "valid_until_mmdd" INTEGER,
    "validity_months" INTEGER,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "pricing_customer_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_group_membership" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "source" "group_membership_source" NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_until" DATE,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "pricing_group_membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_price_list" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "supersedes_id" UUID,
    "name" TEXT NOT NULL,
    "status" "price_list_status" NOT NULL DEFAULT 'draft',
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "unit" "price_unit" NOT NULL,
    "vat_rate_bp" INTEGER NOT NULL,
    "surface_filter" "court_surface",
    "indoor_filter" BOOLEAN,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "pricing_price_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_price_row" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "weekdays" INTEGER[],
    "public_holiday" BOOLEAN NOT NULL DEFAULT false,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "pricing_price_row_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_price_cell" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "price_row_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "pricing_price_cell_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_surcharge" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "unit" "charge_unit" NOT NULL,
    "weekdays" INTEGER[],
    "from_minute" INTEGER NOT NULL,
    "to_minute" INTEGER NOT NULL,
    "applies_indoor" BOOLEAN,
    "applies_floodlit" BOOLEAN,
    "applies_surface" "court_surface",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "pricing_surcharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pricing_customer_group_centre_id_id_key" ON "pricing_customer_group"("centre_id", "id");

-- CreateIndex
CREATE INDEX "pricing_group_membership_centre_id_customer_profile_id_idx" ON "pricing_group_membership"("centre_id", "customer_profile_id");

-- CreateIndex
CREATE INDEX "pricing_group_membership_centre_id_group_id_idx" ON "pricing_group_membership"("centre_id", "group_id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_group_membership_centre_id_id_key" ON "pricing_group_membership"("centre_id", "id");

-- CreateIndex
CREATE INDEX "pricing_price_list_centre_id_activity_id_status_idx" ON "pricing_price_list"("centre_id", "activity_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_price_list_centre_id_id_key" ON "pricing_price_list"("centre_id", "id");

-- CreateIndex
CREATE INDEX "pricing_price_row_centre_id_price_list_id_idx" ON "pricing_price_row"("centre_id", "price_list_id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_price_row_centre_id_id_key" ON "pricing_price_row"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_price_cell_centre_id_id_key" ON "pricing_price_cell"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_price_cell_centre_id_price_row_id_group_id_key" ON "pricing_price_cell"("centre_id", "price_row_id", "group_id");

-- CreateIndex
CREATE INDEX "pricing_surcharge_centre_id_price_list_id_idx" ON "pricing_surcharge"("centre_id", "price_list_id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_surcharge_centre_id_id_key" ON "pricing_surcharge"("centre_id", "id");

-- AddForeignKey
ALTER TABLE "pricing_customer_group" ADD CONSTRAINT "pricing_customer_group_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_group_membership" ADD CONSTRAINT "pricing_group_membership_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_group_membership" ADD CONSTRAINT "pricing_group_membership_centre_id_group_id_fkey" FOREIGN KEY ("centre_id", "group_id") REFERENCES "pricing_customer_group"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_group_membership" ADD CONSTRAINT "pricing_group_membership_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_list" ADD CONSTRAINT "pricing_price_list_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_list" ADD CONSTRAINT "pricing_price_list_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_list" ADD CONSTRAINT "pricing_price_list_centre_id_supersedes_id_fkey" FOREIGN KEY ("centre_id", "supersedes_id") REFERENCES "pricing_price_list"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_row" ADD CONSTRAINT "pricing_price_row_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_row" ADD CONSTRAINT "pricing_price_row_centre_id_price_list_id_fkey" FOREIGN KEY ("centre_id", "price_list_id") REFERENCES "pricing_price_list"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_cell" ADD CONSTRAINT "pricing_price_cell_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_cell" ADD CONSTRAINT "pricing_price_cell_centre_id_price_row_id_fkey" FOREIGN KEY ("centre_id", "price_row_id") REFERENCES "pricing_price_row"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_price_cell" ADD CONSTRAINT "pricing_price_cell_centre_id_group_id_fkey" FOREIGN KEY ("centre_id", "group_id") REFERENCES "pricing_customer_group"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_surcharge" ADD CONSTRAINT "pricing_surcharge_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_surcharge" ADD CONSTRAINT "pricing_surcharge_centre_id_price_list_id_fkey" FOREIGN KEY ("centre_id", "price_list_id") REFERENCES "pricing_price_list"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): CHECKs, partial uniques, exclusion constraints, the default-group backfill and RLS,
-- not expressible in schema.prisma (pricing design §3).
ALTER TABLE pricing_customer_group ADD CONSTRAINT pricing_customer_group_validity CHECK (
  CASE validity_kind
    WHEN 'permanent' THEN valid_until_date IS NULL AND valid_until_mmdd IS NULL AND validity_months IS NULL
    WHEN 'until_date' THEN valid_until_date IS NOT NULL AND valid_until_mmdd IS NULL AND validity_months IS NULL
    WHEN 'yearly' THEN valid_until_date IS NULL AND validity_months IS NULL AND valid_until_mmdd IS NOT NULL
      AND valid_until_mmdd / 100 BETWEEN 1 AND 12
      AND valid_until_mmdd % 100 BETWEEN 1 AND (ARRAY[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[valid_until_mmdd / 100]
    WHEN 'months' THEN valid_until_date IS NULL AND valid_until_mmdd IS NULL AND validity_months BETWEEN 1 AND 60
    ELSE valid_until_date IS NULL AND valid_until_mmdd IS NULL AND validity_months IS NULL
      AND join_rule = 'desk_verified'                                  -- document: the expiry entered at the desk
  END
  AND (join_rule <> 'automatic' OR validity_kind = 'permanent'));      -- the default group is permanent
ALTER TABLE pricing_group_membership ADD CONSTRAINT pricing_group_membership_window CHECK (
  valid_until IS NULL OR valid_from <= valid_until);
ALTER TABLE pricing_price_list ADD CONSTRAINT pricing_price_list_window CHECK (valid_to IS NULL OR valid_from <= valid_to);
ALTER TABLE pricing_price_list ADD CONSTRAINT pricing_price_list_vat CHECK (vat_rate_bp BETWEEN 0 AND 10000);
ALTER TABLE pricing_price_row ADD CONSTRAINT pricing_price_row_band CHECK (
  start_minute >= 0 AND start_minute < end_minute AND end_minute <= 1440
  AND start_minute % 15 = 0 AND end_minute % 15 = 0
  AND weekdays IS NOT NULL AND array_position(weekdays, NULL) IS NULL AND weekdays <@ '{1,2,3,4,5,6,7}'
  AND (cardinality(weekdays) > 0 OR public_holiday));                 -- a day set: weekdays and/or public holidays
ALTER TABLE pricing_price_cell ADD CONSTRAINT pricing_price_cell_amount CHECK (amount_minor BETWEEN 0 AND 10000000);
ALTER TABLE pricing_surcharge ADD CONSTRAINT pricing_surcharge_amount CHECK (amount_minor BETWEEN 0 AND 10000000);
ALTER TABLE pricing_surcharge ADD CONSTRAINT pricing_surcharge_window CHECK (
  from_minute >= 0 AND from_minute < to_minute AND to_minute <= 1440
  AND weekdays IS NOT NULL AND array_position(weekdays, NULL) IS NULL AND weekdays <@ '{1,2,3,4,5,6,7}'
  AND cardinality(weekdays) > 0);

CREATE UNIQUE INDEX pricing_customer_group_name_active_key ON pricing_customer_group (centre_id, lower(name))
  WHERE archived_at IS NULL;
CREATE UNIQUE INDEX pricing_customer_group_one_default ON pricing_customer_group (centre_id)
  WHERE join_rule = 'automatic';
CREATE UNIQUE INDEX pricing_price_list_one_draft_per_source ON pricing_price_list (centre_id, supersedes_id)
  WHERE status = 'draft' AND supersedes_id IS NOT NULL;

-- btree_gist is installed by 20261029161221_tenancy_foundation. Enum equality works under it; a ::text cast does not
-- (not IMMUTABLE). The IS NULL + coalesce pair makes "no filter" conflict only with "no filter" (probed on PGlite).
ALTER TABLE pricing_price_list ADD CONSTRAINT pricing_price_list_no_overlap EXCLUDE USING gist (
  centre_id WITH =,
  activity_id WITH =,
  (surface_filter IS NULL) WITH =,
  coalesce(surface_filter, 'other') WITH =,
  (indoor_filter IS NULL) WITH =,
  coalesce(indoor_filter, false) WITH =,
  daterange(valid_from, valid_to, '[]') WITH &&) WHERE (status = 'published');
ALTER TABLE pricing_group_membership ADD CONSTRAINT pricing_group_membership_no_overlap EXCLUDE USING gist (
  centre_id WITH =,
  customer_profile_id WITH =,
  group_id WITH =,
  daterange(valid_from, valid_until, '[]') WITH &&) WHERE (revoked_at IS NULL);

-- An invariant, not data: every centre has its default group (new centres get it in PlatformCentresService.create).
-- Before RLS is enabled, so the owner writes every centre's row without app.centre_id.
INSERT INTO pricing_customer_group (id, centre_id, name, sort_order, join_rule, validity_kind, updated_at)
SELECT gen_random_uuid(), c.id, CASE c.default_language WHEN 'cs' THEN 'Všichni' ELSE 'Everyone' END, 0,
  'automatic', 'permanent', now()
FROM centre c
ON CONFLICT DO NOTHING;

SELECT app_enable_tenant_rls('pricing_customer_group');
SELECT app_enable_tenant_rls('pricing_group_membership');
SELECT app_enable_tenant_rls('pricing_price_list');
SELECT app_enable_tenant_rls('pricing_price_row');
SELECT app_enable_tenant_rls('pricing_price_cell');
SELECT app_enable_tenant_rls('pricing_surcharge');
