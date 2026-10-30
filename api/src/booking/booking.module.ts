import { Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module'
import { CatalogueModule } from '../catalogue/catalogue.module'
import { CustomerModule } from '../customer/customer.module'
import { PricingModule } from '../pricing/pricing.module'
import { SalesModule } from '../sales/sales.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { BookingAvailabilityController } from './availability/booking-availability.controller'
import { BookingAvailabilityMapper } from './availability/booking-availability.mapper'
import { BookingAvailabilityService } from './availability/booking-availability.service'
import { BookingsController } from './bookings/bookings.controller'
import { BookingsMapper } from './bookings/bookings.mapper'
import { BookingsService } from './bookings/bookings.service'
import { BookingCheckoutService } from './bookings/checkout.service'
import { BookingEligibilityService } from './bookings/eligibility.service'
import { HoldExpiryService } from './bookings/hold-expiry.service'
import { MyBookingsMapper } from './me/my-bookings.mapper'

/**
 * Customer booking (customer-booking design: BKG-1–18, XC-7, XC-12, PRC-7). T1 lands the foundations: the schema, the
 * default booking rules of every centre and the outbox row helper; availability reads (T2), holds and confirmation
 * (T3), the rules (T4), my bookings, cancellation and watches (T5) add their controllers and providers here. Outside
 * `src/booking/` only this module, the cron module and task, the closure-impact binding and the default rules are
 * reachable (depcruise `booking-public-surface`).
 */
@Module({
  imports: [AuthModule, CatalogueModule, CustomerModule, PricingModule, SalesModule, TenancyModule],
  controllers: [BookingAvailabilityController, BookingsController],
  providers: [
    BookingEligibilityService,
    BookingCheckoutService,
    BookingAvailabilityService,
    BookingAvailabilityMapper,
    BookingsService,
    BookingsMapper,
    MyBookingsMapper,
    HoldExpiryService,
  ],
})
export class BookingModule {}
