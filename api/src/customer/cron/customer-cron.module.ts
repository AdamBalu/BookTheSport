import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { StudentStatusExpiryTask } from './student-status-expiry.task'

/** The root module of the customer cron tasks: booted by `runTask` instead of `AppModule`, like `BookingCronModule`. */
@Module({
  imports: [clsRootModule({ mountMiddleware: false }), PrismaModule, AppConfigModule, LoggingModule, TenancyModule],
  providers: [StudentStatusExpiryTask],
})
export class CustomerCronModule {}
