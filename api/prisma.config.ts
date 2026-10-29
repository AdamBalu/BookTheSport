// Required by Prisma 7: `datasource.url` is no longer read from schema.prisma, and the
// Prisma CLI no longer auto-loads `.env` — both are configured here for `migrate`/`generate`.
import { defineConfig } from 'prisma/config'

import 'dotenv/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
})
