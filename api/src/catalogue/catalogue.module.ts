import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { ActivitiesController } from './activities/activities.controller'
import { ActivitiesMapper } from './activities/activities.mapper'
import { ActivitiesService } from './activities/activities.service'
import { AddOnsController } from './add-ons/add-ons.controller'
import { AddOnsMapper } from './add-ons/add-ons.mapper'
import { AddOnsService } from './add-ons/add-ons.service'
import { AvailabilityController } from './availability/availability.controller'
import { AvailabilityMapper } from './availability/availability.mapper'
import { AvailabilityService } from './availability/availability.service'
import { CatalogueScope } from './catalogue-scope'
import { ClosureImpactModule } from './closures/closure-impact.module'
import { ResourceClosuresController } from './closures/resource-closures.controller'
import { ResourceClosuresMapper } from './closures/resource-closures.mapper'
import { ResourceClosuresService } from './closures/resource-closures.service'
import { HoursScope } from './opening-hours/hours-scope'
import { OpeningExceptionsController } from './opening-hours/opening-exceptions.controller'
import { OpeningExceptionsMapper } from './opening-hours/opening-exceptions.mapper'
import { OpeningExceptionsService } from './opening-hours/opening-exceptions.service'
import { OpeningSchedulesController } from './opening-hours/opening-schedules.controller'
import { OpeningSchedulesMapper } from './opening-hours/opening-schedules.mapper'
import { OpeningSchedulesService } from './opening-hours/opening-schedules.service'
import { PublicOpeningHoursController } from './opening-hours/public-opening-hours.controller'
import { PublicOpeningHoursMapper } from './opening-hours/public-opening-hours.mapper'
import { PublicOpeningHoursService } from './opening-hours/public-opening-hours.service'
import { ResourceLookup } from './opening-hours/resource-lookup'
import { ResourcesController } from './resources/resources.controller'
import { ResourcesMapper } from './resources/resources.mapper'
import { ResourcesService } from './resources/resources.service'

/**
 * Activities, resources, add-ons, opening hours, exceptions, closures and the availability resolver
 * (resources-opening-hours: RES-1–RES-5, RES-7, RES-8). T1 lands the skeleton and the RES-7 port binding; the
 * catalogue (T2), the hours and closures (T3) and the resolver with the public hours (T4) add their controllers here.
 */
@Module({
  imports: [AuditModule, AuthModule, ClosureImpactModule, TenancyModule],
  controllers: [
    ActivitiesController,
    ResourcesController,
    AddOnsController,
    OpeningSchedulesController,
    OpeningExceptionsController,
    ResourceClosuresController,
    AvailabilityController,
    PublicOpeningHoursController,
  ],
  providers: [
    ConfigScope,
    CatalogueScope,
    ActivitiesService,
    ActivitiesMapper,
    ResourcesService,
    ResourcesMapper,
    AddOnsService,
    AddOnsMapper,
    HoursScope,
    ResourceLookup,
    OpeningSchedulesService,
    OpeningSchedulesMapper,
    OpeningExceptionsService,
    OpeningExceptionsMapper,
    ResourceClosuresService,
    ResourceClosuresMapper,
    AvailabilityService,
    AvailabilityMapper,
    PublicOpeningHoursService,
    PublicOpeningHoursMapper,
  ],
  exports: [AvailabilityService],
})
export class CatalogueModule {}
