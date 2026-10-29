// agent-stack:sample-module (deletable) — the scaffold's sample module, no domain meaning.
// To remove it: delete src/demo/ and test/demo/, the DemoItem model (marked in prisma/schema.prisma)
// with a forward migration dropping "demo_item", 'DemoItem' from SOFT_DELETE_MODELS
// (src/prisma/soft-delete.extension.ts), the DemoModule import in src/app.module.ts, then
// `npm run openapi:dump` and `npm run verify`.
import { Module } from '@nestjs/common'

import { DemoController } from './demo.controller'
import { DemoMapper } from './demo.mapper'
import { DemoService } from './demo.service'

@Module({
  controllers: [DemoController],
  providers: [DemoService, DemoMapper],
})
export class DemoModule {}
