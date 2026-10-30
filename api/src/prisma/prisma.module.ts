import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common'

import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService } from '../config/app-config.service'
import { CustomLogger } from '../logging/logger.service'
import { createPrismaClient, ExtendedPrismaClient, PRISMA_CLIENT } from './prisma.client'
import { PgSessionLock, SESSION_LOCK } from './session-lock'

@Global()
@Module({
  imports: [AppConfigModule],
  providers: [
    {
      provide: PRISMA_CLIENT,
      // composition root — sanctioned process.env read (mirrors main.ts exemption in the stack rules)
      useFactory: () => createPrismaClient({ url: process.env.DATABASE_URL }),
    },
    {
      provide: SESSION_LOCK,
      // The same database and login as PRISMA_CLIENT (composition root, as above). The logger is stateless; importing
      // LoggingModule here would pull the tenancy module into the Prisma module.
      useFactory: (config: AppConfigService) => {
        const logger = new CustomLogger()
        return new PgSessionLock({
          connectionString: process.env.DATABASE_URL,
          connectTimeoutMs: config.http.timeout,
          warn: (record) => {
            logger.warn(record)
          },
        })
      },
      inject: [AppConfigService],
    },
  ],
  exports: [PRISMA_CLIENT, SESSION_LOCK],
})
export class PrismaModule implements OnApplicationShutdown {
  constructor(@Inject(PRISMA_CLIENT) private readonly client: ExtendedPrismaClient) {}
  async onApplicationShutdown() {
    await this.client.$disconnect()
  }
}
