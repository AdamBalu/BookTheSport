import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { BookingModule } from '../booking/booking.module'
import { CustomerModule } from '../customer/customer.module'
import { LoggingModule } from '../logging/logging.module'
import { PricingModule } from '../pricing/pricing.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { CustomerBookingsController } from './card/customer-bookings.controller'
import { CustomerCardController } from './card/customer-card.controller'
import { CustomerCardMapper } from './card/customer-card.mapper'
import { CustomerCardService } from './card/customer-card.service'

/**
 * The staff-facing customer desk (customers design §4): search and list, the card, desk writes, duplicates and merge,
 * and the centre admin's support grants. Its own module, so booking (which imports `CustomerModule`) and the desk never
 * form a cycle. T1 lands the skeleton; T2–T7 add their controllers and providers here.
 */
@Module({
  imports: [AuditModule, AuthModule, BookingModule, CustomerModule, LoggingModule, PricingModule, TenancyModule],
  controllers: [CustomerCardController, CustomerBookingsController],
  providers: [CustomerCardService, CustomerCardMapper],
})
export class CustomerDeskModule {}
