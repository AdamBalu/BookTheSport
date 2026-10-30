import { Module } from '@nestjs/common'

import { SalesModule } from '../sales/sales.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { BookingEligibilityService } from './bookings/eligibility.service'

/**
 * Customer booking (customer-booking design: BKG-1–18, XC-7, XC-12, PRC-7). T1 lands the foundations: the schema, the
 * default booking rules of every centre and the outbox row helper; availability reads (T2), holds and confirmation
 * (T3), the rules (T4), my bookings, cancellation and watches (T5) add their controllers and providers here. Outside
 * `src/booking/` only this module, the cron module and task, the closure-impact binding and the default rules are
 * reachable (depcruise `booking-public-surface`).
 */
@Module({
  imports: [SalesModule, TenancyModule],
  providers: [BookingEligibilityService],
})
export class BookingModule {}
