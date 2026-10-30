import { Inject, Module, OnApplicationShutdown } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { AppConfigService } from '../../config/app-config.service'
import { createPrismaClient, ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { PlatformDb } from './platform-db.service'
import { PLATFORM_PRISMA_CLIENT } from './platform-prisma.client'

/** The platform client, not global (ADR-0031 draft): imported inside `src/platform/` only (dependency-cruiser). */
@Module({
  imports: [AppConfigModule, TenancyModule],
  providers: [
    {
      provide: PLATFORM_PRISMA_CLIENT,
      useFactory: (config: AppConfigService) => createPrismaClient({ url: config.platformDatabaseUrl }),
      inject: [AppConfigService],
    },
    PlatformDb,
  ],
  exports: [PlatformDb],
})
export class PlatformDbModule implements OnApplicationShutdown {
  constructor(@Inject(PLATFORM_PRISMA_CLIENT) private readonly client: ExtendedPrismaClient) {}

  async onApplicationShutdown(): Promise<void> {
    await this.client.$disconnect()
  }
}
