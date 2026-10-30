import { Module } from '@nestjs/common'

import { ClosureImpactModule } from './closures/closure-impact.module'

/**
 * Activities, resources, add-ons, opening hours, exceptions, closures and the availability resolver
 * (resources-opening-hours: RES-1–RES-5, RES-7, RES-8). T1 lands the skeleton and the RES-7 port binding; the
 * catalogue (T2), the hours and closures (T3) and the resolver with the public hours (T4) add their controllers here.
 */
@Module({
  imports: [ClosureImpactModule],
})
export class CatalogueModule {}
