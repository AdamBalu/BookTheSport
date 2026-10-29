-- CreateEnum
CREATE TYPE "centre_status" AS ENUM ('active', 'suspended');

-- CreateEnum
CREATE TYPE "currency" AS ENUM ('CZK', 'EUR');

-- CreateEnum
CREATE TYPE "language" AS ENUM ('cs', 'en');

-- CreateTable
CREATE TABLE "centre" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "custom_domain" TEXT,
    "name" TEXT NOT NULL,
    "status" "centre_status" NOT NULL DEFAULT 'active',
    "currency" "currency" NOT NULL,
    "default_language" "language" NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Europe/Prague',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "centre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "centre_site" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "accent_color" TEXT NOT NULL,
    "secondary_color" TEXT NOT NULL,
    "tertiary_color" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "centre_site_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "centre_slug_key" ON "centre"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "centre_custom_domain_key" ON "centre"("custom_domain");

-- CreateIndex
CREATE UNIQUE INDEX "centre_site_centre_id_key" ON "centre_site"("centre_id");

-- CreateIndex
CREATE UNIQUE INDEX "centre_site_centre_id_id_key" ON "centre_site"("centre_id", "id");

-- AddForeignKey
ALTER TABLE "centre_site" ADD CONSTRAINT "centre_site_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): not expressible in schema.prisma
CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='bts_app')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='bts_platform') THEN
    RAISE EXCEPTION 'roles bts_app and bts_platform must be provisioned first (.wiki/dev-environment.md)';
  END IF; END $$;
GRANT USAGE ON SCHEMA public TO bts_app, bts_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bts_app, bts_platform;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO bts_app, bts_platform;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bts_app, bts_platform;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO bts_app, bts_platform;
REVOKE INSERT, UPDATE, DELETE ON centre FROM bts_app;            -- platform-level: tenant role reads only
DO $$ BEGIN IF to_regclass('_prisma_migrations') IS NOT NULL THEN
  REVOKE ALL ON _prisma_migrations FROM bts_app, bts_platform; END IF; END $$;   -- absent under PGlite
CREATE FUNCTION app_current_centre_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.centre_id', true), '')::uuid $$;      -- '' after a reset must not throw
CREATE FUNCTION app_enable_tenant_rls(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (centre_id = (SELECT app_current_centre_id())) WITH CHECK (centre_id = (SELECT app_current_centre_id()))', tbl);
END $$;
SELECT app_enable_tenant_rls('centre_site');
ALTER TABLE centre ADD CONSTRAINT centre_slug_format CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$');
ALTER TABLE centre ADD CONSTRAINT centre_custom_domain_lower CHECK (custom_domain = lower(custom_domain));
ALTER TABLE centre_site ADD CONSTRAINT centre_site_colours_hex CHECK (
  accent_color ~ '^#[0-9A-F]{6}$' AND secondary_color ~ '^#[0-9A-F]{6}$'
  AND (tertiary_color IS NULL OR tertiary_color ~ '^#[0-9A-F]{6}$'));        -- XC-19: no CSS/JS injection via colours
