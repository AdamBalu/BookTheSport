import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { HoldExpiryService } from '../bookings/hold-expiry.service'
import { BookingHoldsExpireTask } from './booking-holds-expire.task'

/**
 * The root module of the booking cron tasks (ADR draft F): booted by `runTask` instead of `AppModule`, like
 * `PlatformCronModule`, with only what the sweep needs. `HoldExpiryService` takes the tenant `tx` as an argument and
 * injects nothing, so it is provided here and in `BookingModule` alike.
 */
@Module({
  imports: [clsRootModule({ mountMiddleware: false }), PrismaModule, AppConfigModule, LoggingModule, TenancyModule],
  providers: [HoldExpiryService, BookingHoldsExpireTask],
})
export class BookingCronModule {}
