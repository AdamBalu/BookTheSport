// Required by Prisma 7: `datasource.url` is no longer read from schema.prisma, and the
// Prisma CLI no longer auto-loads `.env` — both are configured here for `migrate`/`generate`.
// The CLI connects as the schema owner (MIGRATION_DATABASE_URL), never as the runtime role
// bts_app that DATABASE_URL names (ADR-0010).
import { defineConfig } from 'prisma/config'

import 'dotenv/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.MIGRATION_DATABASE_URL,
  },
})
