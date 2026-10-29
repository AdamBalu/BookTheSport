-- agent-stack:sample-module (deletable): drop "demo_item" in a forward migration when the sample module is removed.
-- CreateTable
CREATE TABLE "demo_item" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "demo_item_pkey" PRIMARY KEY ("id")
);

-- documented exception: partial unique index is not expressible in schema.prisma
CREATE UNIQUE INDEX "demo_item_name_unique_active" ON "demo_item" ("name") WHERE "deleted_at" IS NULL;
