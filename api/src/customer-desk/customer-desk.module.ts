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
import { CustomerDuplicatesController } from './duplicates/duplicates.controller'
import { DuplicatesMapper } from './duplicates/duplicates.mapper'
import { CustomerDuplicatesService } from './duplicates/duplicates.service'
import { MergeController } from './merge/merge.controller'
import { MergeMapper } from './merge/merge.mapper'
import { ProfileMergeModule } from './merge/profile-merge.module'
import { ProfileMergeService } from './merge/profile-merge.service'

/**
 * The staff-facing customer desk (customers design §4): search and list, the card, desk writes, duplicates and merge,
 * and the centre admin's support grants. Its own module, so booking (which imports `CustomerModule`) and the desk never
 * form a cycle. T1 lands the skeleton; T2–T7 add their controllers and providers here.
 */
@Module({
  imports: [
    AuditModule,
    AuthModule,
    BookingModule,
    CustomerModule,
    LoggingModule,
    PricingModule,
    ProfileMergeModule,
    TenancyModule,
  ],
  controllers: [CustomerCardController, CustomerBookingsController, CustomerDuplicatesController, MergeController],
  providers: [
    CustomerCardService,
    CustomerCardMapper,
    CustomerDuplicatesService,
    DuplicatesMapper,
    ProfileMergeService,
    MergeMapper,
  ],
})
export class CustomerDeskModule {}
