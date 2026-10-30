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
import { CustomerContactController } from './contact/customer-contact.controller'
import { CustomerContactMapper } from './contact/customer-contact.mapper'
import { CustomerContactService } from './contact/customer-contact.service'
import { CustomerDuplicatesController } from './duplicates/duplicates.controller'
import { DuplicatesMapper } from './duplicates/duplicates.mapper'
import { CustomerDuplicatesService } from './duplicates/duplicates.service'
import { CustomerListController } from './list/customer-list.controller'
import { CustomerListMapper } from './list/customer-list.mapper'
import { CustomerListService } from './list/customer-list.service'
import { CustomerMembershipsController } from './memberships/customer-memberships.controller'
import { CustomerMembershipsMapper } from './memberships/customer-memberships.mapper'
import { CustomerMembershipsService } from './memberships/customer-memberships.service'
import { MergeController } from './merge/merge.controller'
import { MergeMapper } from './merge/merge.mapper'
import { ProfileMergeModule } from './merge/profile-merge.module'
import { ProfileMergeService } from './merge/profile-merge.service'
import { CustomerNotesController } from './notes/customer-notes.controller'
import { CustomerNotesMapper } from './notes/customer-notes.mapper'
import { CustomerNotesService } from './notes/customer-notes.service'
import { CustomerSearchController } from './search/customer-search.controller'
import { CustomerSearchMapper } from './search/customer-search.mapper'
import { CustomerSearchRepository } from './search/customer-search.repository'
import { CustomerSearchService } from './search/customer-search.service'
import { CustomerStandingController } from './standing/customer-standing.controller'
import { CustomerStandingMapper } from './standing/customer-standing.mapper'
import { CustomerStandingService } from './standing/customer-standing.service'
import { SupportGrantsController } from './support/support-grants.controller'
import { SupportGrantsMapper } from './support/support-grants.mapper'
import { SupportGrantsService } from './support/support-grants.service'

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
  controllers: [
    CustomerCardController,
    CustomerBookingsController,
    CustomerDuplicatesController,
    MergeController,
    CustomerSearchController,
    CustomerListController,
    SupportGrantsController,
    CustomerContactController,
    CustomerNotesController,
    CustomerStandingController,
    CustomerMembershipsController,
  ],
  providers: [
    CustomerCardService,
    CustomerCardMapper,
    CustomerDuplicatesService,
    DuplicatesMapper,
    ProfileMergeService,
    MergeMapper,
    CustomerSearchRepository,
    CustomerSearchService,
    CustomerSearchMapper,
    CustomerListService,
    CustomerListMapper,
    SupportGrantsService,
    SupportGrantsMapper,
    CustomerContactService,
    CustomerContactMapper,
    CustomerNotesService,
    CustomerNotesMapper,
    CustomerStandingService,
    CustomerStandingMapper,
    CustomerMembershipsService,
    CustomerMembershipsMapper,
  ],
})
export class CustomerDeskModule {}
