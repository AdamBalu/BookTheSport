import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { ActivitiesController } from './activities/activities.controller'
import { ActivitiesMapper } from './activities/activities.mapper'
import { ActivitiesService } from './activities/activities.service'
import { AddOnsController } from './add-ons/add-ons.controller'
import { AddOnsMapper } from './add-ons/add-ons.mapper'
import { AddOnsService } from './add-ons/add-ons.service'
import { CatalogueScope } from './catalogue-scope'
import { ClosureImpactModule } from './closures/closure-impact.module'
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
  controllers: [ActivitiesController, ResourcesController, AddOnsController],
  providers: [
    CatalogueScope,
    ActivitiesService,
    ActivitiesMapper,
    ResourcesService,
    ResourcesMapper,
    AddOnsService,
    AddOnsMapper,
  ],
})
export class CatalogueModule {}
