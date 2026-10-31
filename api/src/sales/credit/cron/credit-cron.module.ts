import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../../config/app-config.module'
import { LoggingModule } from '../../../logging/logging.module'
import { clsRootModule } from '../../../prisma/cls-root'
import { PrismaModule } from '../../../prisma/prisma.module'
import { TenancyModule } from '../../../tenancy/tenancy.module'
import { CreditService } from '../credit.service'
import { CreditExpiryTask } from './credit-expiry.task'

/** The root module of the credit cron task: booted by `runTask` instead of `AppModule`, like `CustomerCronModule`. */
@Module({
  imports: [clsRootModule({ mountMiddleware: false }), PrismaModule, AppConfigModule, LoggingModule, TenancyModule],
  providers: [CreditExpiryTask, CreditService],
})
export class CreditCronModule {}
