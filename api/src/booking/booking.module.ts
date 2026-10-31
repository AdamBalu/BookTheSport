import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { BenefitCardsModule } from '../benefit-cards/benefit-cards.module'
import { CatalogueModule } from '../catalogue/catalogue.module'
import { CompanyModule } from '../centre/company/company.module'
import { CustomerModule } from '../customer/customer.module'
import { LoggingModule } from '../logging/logging.module'
import { PricingModule } from '../pricing/pricing.module'
import { ProductsModule } from '../products/products.module'
import { SalesModule } from '../sales/sales.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { BookingAvailabilityController } from './availability/booking-availability.controller'
import { BookingAvailabilityMapper } from './availability/booking-availability.mapper'
import { BookingAvailabilityService } from './availability/booking-availability.service'
import { BenefitUseMapper } from './bookings/benefit-use.mapper'
import { BookingDepositService } from './bookings/booking-deposit.service'
import { BookingPaymentService } from './bookings/booking-payment.service'
import { BookingsController } from './bookings/bookings.controller'
import { BookingsMapper } from './bookings/bookings.mapper'
import { BookingsService } from './bookings/bookings.service'
import { BookingCheckoutService } from './bookings/checkout.service'
import { CheckoutTendersService } from './bookings/checkout-tenders.service'
import { BookingEligibilityService } from './bookings/eligibility.service'
import { HoldExpiryService } from './bookings/hold-expiry.service'
import { BookingTouch } from './calendar/booking-touch'
import { CalendarController } from './calendar/calendar.controller'
import { CalendarMapper } from './calendar/calendar.mapper'
import { CalendarService } from './calendar/calendar.service'
import { CalendarStampService } from './calendar/calendar-stamp.service'
import { CancellationService } from './cancellation/cancellation.service'
import { ArrivalsMapper } from './check-in/arrivals.mapper'
import { ArrivalsService } from './check-in/arrivals.service'
import { CheckInController } from './check-in/check-in.controller'
import { CheckInService } from './check-in/check-in.service'
import { CheckInLookupService } from './check-in/check-in-lookup.service'
import { CheckInReasonsModule } from './check-in/check-in-reasons.module'
import { CheckInViewMapper } from './check-in/check-in-view.mapper'
import { BookingCompletionService } from './completion/booking-completion.service'
import { CustomerBookingsReader } from './customer-summary/customer-bookings.reader'
import { BookingFeesService } from './desk/booking-fees.service'
import { BookingHoverMapper } from './desk/booking-hover.mapper'
import { BookingHoverService } from './desk/booking-hover.service'
import { BookingMoveService } from './desk/booking-move.service'
import { BookingPassService } from './desk/booking-pass.service'
import { DeskBookingsController } from './desk/desk-bookings.controller'
import { DeskBookingsService } from './desk/desk-bookings.service'
import { ReceptionBookingMapper } from './desk/reception-booking.mapper'
import { ReceptionBookingsController } from './desk/reception-bookings.controller'
import { ReceptionBookingsService } from './desk/reception-bookings.service'
import { KioskMapper } from './kiosk/kiosk.mapper'
import { KiosksController } from './kiosk/kiosks.controller'
import { KiosksService } from './kiosk/kiosks.service'
import { SelfCheckInController } from './kiosk/self-check-in.controller'
import { SelfCheckInMapper } from './kiosk/self-check-in.mapper'
import { SelfCheckInService } from './kiosk/self-check-in.service'
import { BookingCallerService } from './me/booking-caller.service'
import { MyBookingsController } from './me/my-bookings.controller'
import { MyBookingsMapper } from './me/my-bookings.mapper'
import { MyBookingsService } from './me/my-bookings.service'
import { MyOrdersController } from './me/my-orders.controller'
import { MyOrdersService } from './me/my-orders.service'
import { BookingRulesController } from './rules/booking-rules.controller'
import { BookingRulesMapper } from './rules/booking-rules.mapper'
import { BookingRulesService } from './rules/booking-rules.service'
import { BookingSettlementService } from './settlement/booking-settlement.service'
import { WatchesController } from './watches/watches.controller'
import { WatchesMapper } from './watches/watches.mapper'
import { WatchesService } from './watches/watches.service'

/**
 * Customer booking (customer-booking design: BKG-1–18, XC-7, XC-12, PRC-7). T1 lands the foundations: the schema, the
 * default booking rules of every centre and the outbox row helper; availability reads (T2), holds and confirmation
 * (T3), the rules (T4), my bookings, cancellation and watches (T5) add their controllers and providers here. Outside
 * `src/booking/` only this module, the cron module and task, the closure-impact binding and the default rules are
 * reachable (depcruise `booking-public-surface`).
 */
@Module({
  imports: [
    AuditModule,
    AuthModule,
    BenefitCardsModule,
    CatalogueModule,
    CheckInReasonsModule,
    CompanyModule,
    CustomerModule,
    LoggingModule,
    PricingModule,
    ProductsModule,
    SalesModule,
    TenancyModule,
  ],
  controllers: [
    BookingAvailabilityController,
    BookingsController,
    BookingRulesController,
    MyBookingsController,
    MyOrdersController,
    WatchesController,
    DeskBookingsController,
    CalendarController,
    ReceptionBookingsController,
    KiosksController,
    SelfCheckInController,
    CheckInController,
  ],
  providers: [
    BookingPassService,
    BookingCompletionService,
    BookingDepositService,
    BookingPaymentService,
    BookingEligibilityService,
    CustomerBookingsReader,
    BookingCheckoutService,
    CheckoutTendersService,
    BookingAvailabilityService,
    BookingAvailabilityMapper,
    BookingsService,
    BookingsMapper,
    BenefitUseMapper,
    MyBookingsMapper,
    MyOrdersService,
    HoldExpiryService,
    ConfigScope,
    BookingRulesService,
    BookingRulesMapper,
    BookingCallerService,
    MyBookingsService,
    CancellationService,
    WatchesService,
    WatchesMapper,
    BookingSettlementService,
    BookingSettlementService,
    BookingTouch,
    DeskBookingsService,
    ReceptionBookingMapper,
    CalendarService,
    CalendarStampService,
    CalendarMapper,
    ReceptionBookingsService,
    BookingFeesService,
    BookingHoverService,
    BookingHoverMapper,
    BookingMoveService,
    KiosksService,
    KioskMapper,
    SelfCheckInService,
    SelfCheckInMapper,
    CheckInLookupService,
    CheckInViewMapper,
    CheckInService,
    ArrivalsService,
    ArrivalsMapper,
  ],
  // The customer desk's one way into bookings (customers design §7.2, depcruise booking-public-surface-desk); the
  // calendar's touch rule for the cards that change a booking's look (reception-calendar design §2.7).
  exports: [
    BookingDepositService,
    BookingPaymentService,
    CustomerBookingsReader,
    BookingTouch,
    BookingCompletionService,
    BookingSettlementService,
  ],
})
export class BookingModule {}
