-- CreateEnum
CREATE TYPE "booking_pick_mode" AS ENUM ('calendar', 'time_slots');

-- CreateEnum
CREATE TYPE "court_surface" AS ENUM ('clay', 'carpet', 'concrete', 'hard', 'artificial_grass', 'wood', 'sand', 'other');

-- CreateEnum
CREATE TYPE "charge_unit" AS ENUM ('per_booking', 'per_hour');

-- CreateEnum
CREATE TYPE "opening_exception_kind" AS ENUM ('public_holiday', 'closed_day', 'changed_hours');

-- CreateEnum
CREATE TYPE "closure_reason_kind" AS ENUM ('repair', 'tournament', 'other');

-- CreateTable
CREATE TABLE "catalogue_activity" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "slot_minutes" INTEGER NOT NULL,
    "min_minutes" INTEGER NOT NULL,
    "max_minutes" INTEGER NOT NULL,
    "offered_minutes" INTEGER[],
    "horizon_days" INTEGER NOT NULL,
    "default_pick_mode" "booking_pick_mode" NOT NULL DEFAULT 'calendar',
    "calendar_mode_enabled" BOOLEAN NOT NULL DEFAULT true,
    "time_slots_mode_enabled" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_resource" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "surface" "court_surface",
    "indoor" BOOLEAN NOT NULL,
    "floodlights" BOOLEAN NOT NULL DEFAULT false,
    "season_start_mmdd" INTEGER,
    "season_end_mmdd" INTEGER,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_resource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_resource_activity" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_resource_activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_add_on" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_minor" INTEGER NOT NULL,
    "unit" "charge_unit" NOT NULL,
    "online_enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_add_on_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_opening_schedule" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "resource_id" UUID,
    "valid_from" DATE NOT NULL,
    "uses_centre_hours" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_opening_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_opening_hours" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "opens_minute" INTEGER NOT NULL,
    "closes_minute" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_opening_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_opening_exception" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "resource_id" UUID,
    "kind" "opening_exception_kind" NOT NULL,
    "date_from" DATE NOT NULL,
    "date_to" DATE NOT NULL,
    "opens_minute" INTEGER,
    "closes_minute" INTEGER,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_opening_exception_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalogue_resource_closure" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "reason_kind" "closure_reason_kind" NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "catalogue_resource_closure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_activity_centre_id_id_key" ON "catalogue_activity"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_resource_centre_id_id_key" ON "catalogue_resource"("centre_id", "id");

-- CreateIndex
CREATE INDEX "catalogue_resource_activity_centre_id_activity_id_idx" ON "catalogue_resource_activity"("centre_id", "activity_id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_resource_activity_centre_id_id_key" ON "catalogue_resource_activity"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_resource_activity_centre_id_resource_id_activity__key" ON "catalogue_resource_activity"("centre_id", "resource_id", "activity_id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_add_on_centre_id_id_key" ON "catalogue_add_on"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_opening_schedule_centre_id_id_key" ON "catalogue_opening_schedule"("centre_id", "id");

-- CreateIndex
CREATE INDEX "catalogue_opening_hours_centre_id_schedule_id_idx" ON "catalogue_opening_hours"("centre_id", "schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_opening_hours_centre_id_id_key" ON "catalogue_opening_hours"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_opening_exception_centre_id_id_key" ON "catalogue_opening_exception"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "catalogue_resource_closure_centre_id_id_key" ON "catalogue_resource_closure"("centre_id", "id");

-- AddForeignKey
ALTER TABLE "catalogue_activity" ADD CONSTRAINT "catalogue_activity_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_resource" ADD CONSTRAINT "catalogue_resource_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_resource_activity" ADD CONSTRAINT "catalogue_resource_activity_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_resource_activity" ADD CONSTRAINT "catalogue_resource_activity_centre_id_resource_id_fkey" FOREIGN KEY ("centre_id", "resource_id") REFERENCES "catalogue_resource"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_resource_activity" ADD CONSTRAINT "catalogue_resource_activity_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_add_on" ADD CONSTRAINT "catalogue_add_on_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_add_on" ADD CONSTRAINT "catalogue_add_on_centre_id_activity_id_fkey" FOREIGN KEY ("centre_id", "activity_id") REFERENCES "catalogue_activity"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_opening_schedule" ADD CONSTRAINT "catalogue_opening_schedule_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_opening_schedule" ADD CONSTRAINT "catalogue_opening_schedule_centre_id_resource_id_fkey" FOREIGN KEY ("centre_id", "resource_id") REFERENCES "catalogue_resource"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_opening_hours" ADD CONSTRAINT "catalogue_opening_hours_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_opening_hours" ADD CONSTRAINT "catalogue_opening_hours_centre_id_schedule_id_fkey" FOREIGN KEY ("centre_id", "schedule_id") REFERENCES "catalogue_opening_schedule"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_opening_exception" ADD CONSTRAINT "catalogue_opening_exception_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_opening_exception" ADD CONSTRAINT "catalogue_opening_exception_centre_id_resource_id_fkey" FOREIGN KEY ("centre_id", "resource_id") REFERENCES "catalogue_resource"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_resource_closure" ADD CONSTRAINT "catalogue_resource_closure_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalogue_resource_closure" ADD CONSTRAINT "catalogue_resource_closure_centre_id_resource_id_fkey" FOREIGN KEY ("centre_id", "resource_id") REFERENCES "catalogue_resource"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): RLS, CHECKs, partial uniques and exclusion constraints, not expressible in
-- schema.prisma (resources-opening-hours design §3).
SELECT app_enable_tenant_rls('catalogue_activity');
SELECT app_enable_tenant_rls('catalogue_resource');
SELECT app_enable_tenant_rls('catalogue_resource_activity');
SELECT app_enable_tenant_rls('catalogue_add_on');
SELECT app_enable_tenant_rls('catalogue_opening_schedule');
SELECT app_enable_tenant_rls('catalogue_opening_hours');
SELECT app_enable_tenant_rls('catalogue_opening_exception');
SELECT app_enable_tenant_rls('catalogue_resource_closure');

ALTER TABLE catalogue_activity ADD CONSTRAINT catalogue_activity_slot CHECK (slot_minutes IN (15, 30, 60));
ALTER TABLE catalogue_activity ADD CONSTRAINT catalogue_activity_lengths CHECK (
  min_minutes >= slot_minutes AND min_minutes % slot_minutes = 0 AND max_minutes % slot_minutes = 0
  AND min_minutes <= max_minutes AND max_minutes <= 480
  AND offered_minutes IS NOT NULL AND array_position(offered_minutes, NULL) IS NULL
  AND cardinality(offered_minutes) BETWEEN 1 AND 8);          -- RES-4; offered ⊆ [min, max] is the service's rule
ALTER TABLE catalogue_activity ADD CONSTRAINT catalogue_activity_horizon CHECK (horizon_days BETWEEN 1 AND 365);
ALTER TABLE catalogue_activity ADD CONSTRAINT catalogue_activity_pick_mode CHECK (
  (default_pick_mode = 'calendar' AND calendar_mode_enabled)
  OR (default_pick_mode = 'time_slots' AND time_slots_mode_enabled));   -- BKG-14: the default mode is on, so one is
ALTER TABLE catalogue_resource ADD CONSTRAINT catalogue_resource_season CHECK (
  (season_start_mmdd IS NULL AND season_end_mmdd IS NULL)
  OR (season_start_mmdd IS NOT NULL AND season_end_mmdd IS NOT NULL
      AND season_start_mmdd / 100 BETWEEN 1 AND 12 AND season_end_mmdd / 100 BETWEEN 1 AND 12
      AND season_start_mmdd % 100 BETWEEN 1 AND (ARRAY[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[season_start_mmdd / 100]
      AND season_end_mmdd % 100 BETWEEN 1 AND (ARRAY[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[season_end_mmdd / 100]));
ALTER TABLE catalogue_add_on ADD CONSTRAINT catalogue_add_on_price CHECK (price_minor BETWEEN 0 AND 10000000);
ALTER TABLE catalogue_opening_hours ADD CONSTRAINT catalogue_opening_hours_range CHECK (
  weekday BETWEEN 1 AND 7 AND opens_minute >= 0 AND opens_minute < closes_minute AND closes_minute <= 1440);
ALTER TABLE catalogue_opening_schedule ADD CONSTRAINT catalogue_opening_schedule_scope CHECK (
  resource_id IS NOT NULL OR NOT uses_centre_hours);                   -- only a resource defers to the centre
ALTER TABLE catalogue_opening_exception ADD CONSTRAINT catalogue_opening_exception_kind CHECK (
  date_from <= date_to AND date_to - date_from <= 366
  AND (opens_minute IS NULL) = (closes_minute IS NULL)
  AND (opens_minute IS NULL OR (opens_minute >= 0 AND opens_minute < closes_minute AND closes_minute <= 1440))
  AND CASE kind
        WHEN 'closed_day' THEN opens_minute IS NULL
        WHEN 'changed_hours' THEN opens_minute IS NOT NULL
        ELSE resource_id IS NULL                                       -- public_holiday: centre-wide, hours optional
      END);
ALTER TABLE catalogue_resource_closure ADD CONSTRAINT catalogue_resource_closure_window CHECK (starts_at < ends_at);

CREATE UNIQUE INDEX catalogue_activity_name_active_key ON catalogue_activity (centre_id, lower(name))
  WHERE archived_at IS NULL;
CREATE UNIQUE INDEX catalogue_add_on_name_active_key ON catalogue_add_on (centre_id, activity_id, lower(name))
  WHERE archived_at IS NULL;
CREATE UNIQUE INDEX catalogue_opening_schedule_centre_key ON catalogue_opening_schedule (centre_id, valid_from)
  WHERE resource_id IS NULL;
CREATE UNIQUE INDEX catalogue_opening_schedule_resource_key
  ON catalogue_opening_schedule (centre_id, resource_id, valid_from) WHERE resource_id IS NOT NULL;

-- btree_gist is installed by 20261029161221_tenancy_foundation. Soft-deleted rows never block (deleted_at IS NULL).
ALTER TABLE catalogue_opening_exception ADD CONSTRAINT catalogue_opening_exception_no_overlap EXCLUDE USING gist (
  centre_id WITH =,
  (coalesce(resource_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
  daterange(date_from, date_to, '[]') WITH &&) WHERE (deleted_at IS NULL);
ALTER TABLE catalogue_resource_closure ADD CONSTRAINT catalogue_resource_closure_no_overlap EXCLUDE USING gist (
  centre_id WITH =,
  resource_id WITH =,
  tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (deleted_at IS NULL);
