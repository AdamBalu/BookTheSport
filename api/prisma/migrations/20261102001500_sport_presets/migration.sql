-- CreateEnum
CREATE TYPE "sport_preset" AS ENUM ('squash', 'badminton', 'tennis', 'padel', 'table_tennis', 'pickleball', 'volleyball', 'beach_volleyball', 'nohejbal', 'basketball', 'football', 'floorball', 'handball', 'bowling', 'billiards', 'climbing', 'fitness', 'group_class', 'swimming', 'ice_skating', 'sauna', 'wellness', 'massage', 'kids_club');

-- AlterTable
ALTER TABLE "catalogue_activity" ADD COLUMN     "custom_racket" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sport_preset" "sport_preset";

-- AlterTable
ALTER TABLE "catalogue_resource" ADD COLUMN     "surface_name" TEXT;

-- A preset's racket mark is in code, so only a custom sport carries one. Hand-SQL: Prisma has no CHECK.
ALTER TABLE "catalogue_activity" ADD CONSTRAINT "catalogue_activity_racket_custom"
  CHECK (sport_preset IS NULL OR NOT custom_racket);

-- A name only beside the surface `other`. IS NOT DISTINCT FROM, as `surface = 'other'` is null on a null surface, and a
-- null result is no violation. Hand-SQL: Prisma has no CHECK.
ALTER TABLE "catalogue_resource" ADD CONSTRAINT "catalogue_resource_surface_name"
  CHECK (surface_name IS NULL OR (surface IS NOT DISTINCT FROM 'other' AND char_length(surface_name) BETWEEN 1 AND 40));
