import { NestFactory } from '@nestjs/core'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { AppModule } from '../src/app.module'
import { createBffDocument } from '../src/openapi'

// Writes openapi.json, the committed spec artifact web/ generates its client from. No listen, no database connection.
async function dump() {
  const app = await NestFactory.create(AppModule, { logger: false })
  writeFileSync(join(__dirname, '..', 'openapi.json'), `${JSON.stringify(createBffDocument(app), null, 2)}\n`)
  await app.close()
}

void dump()
