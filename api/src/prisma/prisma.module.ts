import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common'

import { createPrismaClient, ExtendedPrismaClient, PRISMA_CLIENT } from './prisma.client'
import { PgSessionLock, SESSION_LOCK } from './session-lock'

@Global()
@Module({
  providers: [
    {
      provide: PRISMA_CLIENT,
      // composition root — sanctioned process.env read (mirrors main.ts exemption in the stack rules)
      useFactory: () => createPrismaClient({ url: process.env.DATABASE_URL }),
    },
    // The same database and login as PRISMA_CLIENT (composition root, as above).
    { provide: SESSION_LOCK, useFactory: () => new PgSessionLock(process.env.DATABASE_URL) },
  ],
  exports: [PRISMA_CLIENT, SESSION_LOCK],
})
export class PrismaModule implements OnApplicationShutdown {
  constructor(@Inject(PRISMA_CLIENT) private readonly client: ExtendedPrismaClient) {}
  async onApplicationShutdown() {
    await this.client.$disconnect()
  }
}
