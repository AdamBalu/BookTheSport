import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { CustomerDataModule } from '../customer-data.module'
import { CustomerAnonymiseTask } from './customer-anonymise.task'

/** The root module of the customer-data cron tasks: booted by `runTask` instead of `AppModule` (ADR-0057). */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    TenancyModule,
    DocumentsModule,
    CustomerDataModule,
  ],
  providers: [CustomerAnonymiseTask],
})
export class CustomerDataCronModule {}
