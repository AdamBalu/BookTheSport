import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common'

import { createPrismaClient, ExtendedPrismaClient, PRISMA_CLIENT } from './prisma.client'

@Global()
@Module({
  providers: [
    {
      provide: PRISMA_CLIENT,
      // composition root — sanctioned process.env read (mirrors main.ts exemption in the stack rules)
      useFactory: () => createPrismaClient({ url: process.env.DATABASE_URL }),
    },
  ],
  exports: [PRISMA_CLIENT],
})
export class PrismaModule implements OnApplicationShutdown {
  constructor(@Inject(PRISMA_CLIENT) private readonly client: ExtendedPrismaClient) {}
  async onApplicationShutdown() {
    await this.client.$disconnect()
  }
}
