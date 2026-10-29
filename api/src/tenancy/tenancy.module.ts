import { Module } from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'

import { AppConfigModule } from '../config/app-config.module'
import { CentreContextStore } from './centre-context.store'
import { CentreResolver } from './centre-resolver.service'
import { TenantDb } from './tenant-db.service'
import { TenantTransactionInterceptor } from './tenant-transaction.interceptor'

/**
 * `CentreGuard` is registered by `AuthModule` (the one ordered global guard list); the path-prefix middleware by
 * `configureApp` (before Nest routing). Import this module after `LoggingModule` so request logging stays outermost.
 */
@Module({
  imports: [AppConfigModule],
  providers: [
    CentreContextStore,
    CentreResolver,
    TenantDb,
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
  ],
  exports: [CentreContextStore, CentreResolver, TenantDb],
})
export class TenancyModule {}
