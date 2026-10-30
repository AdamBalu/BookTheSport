import { Global, Inject, Module, OnApplicationShutdown, OnModuleInit } from '@nestjs/common'

import { loadUniqueIndexColumns } from '../common/exceptions/unique-violation'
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
export class PrismaModule implements OnModuleInit, OnApplicationShutdown {
  constructor(@Inject(PRISMA_CLIENT) private readonly client: ExtendedPrismaClient) {}

  /** `@prisma/adapter-pg` names only the violated index on a P2002; `uniqueViolationFields` needs its columns. */
  async onModuleInit(): Promise<void> {
    try {
      await loadUniqueIndexColumns(this.client)
    } catch (err: unknown) {
      // Not fatal: a P2002 then maps to the generic CONFLICT instead of its specific code.
      new CustomLogger().warn({
        message: 'Unique index catalog not loaded.',
        code: 'UNIQUE_INDEX_CATALOG_FAILED',
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  async onApplicationShutdown() {
    await this.client.$disconnect()
  }
}
