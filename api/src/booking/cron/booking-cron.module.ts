import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { HoldExpiryService } from '../bookings/hold-expiry.service'
import { CheckInReasonsModule } from '../check-in/check-in-reasons.module'
import { BookingCompletionService } from '../completion/booking-completion.service'
import { BookingReminders } from '../notifications/booking-reminders'
import { BookingCompleteTask } from './booking-complete.task'
import { BookingHoldsExpireTask } from './booking-holds-expire.task'
import { BookingRemindersTask } from './booking-reminders.task'

/**
 * The root module of the booking cron tasks (ADR draft F): booted by `runTask` instead of `AppModule`, like
 * `PlatformCronModule`, with only what the sweeps need. `HoldExpiryService` and `BookingCompletionService` take the
 * tenant `tx` as an argument, so they are provided here and in `BookingModule` alike; the reasons module brings the
 * settlement port.
 */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    TenancyModule,
    CheckInReasonsModule,
  ],
  providers: [
    HoldExpiryService,
    BookingHoldsExpireTask,
    BookingCompletionService,
    BookingCompleteTask,
    BookingReminders,
    BookingRemindersTask,
  ],
})
export class BookingCronModule {}
