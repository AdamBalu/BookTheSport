import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { BenefitProvidersController } from './providers/benefit-providers.controller'
import { BenefitProvidersMapper } from './providers/benefit-providers.mapper'
import { BenefitProvidersService } from './providers/benefit-providers.service'
import { BenefitReportController } from './report/benefit-report.controller'
import { BenefitReportMapper } from './report/benefit-report.mapper'
import { BenefitReportService } from './report/benefit-report.service'
import { BenefitCardUsesService } from './uses/benefit-card-uses.service'

/**
 * Benefit cards (benefit-cards design §4): owns providers, coverage, uses and the report, and never writes a booking.
 * Booking calls the uses; the desk's reason source is listed in `check-in-reasons.module.ts` (ADR-0038).
 */
@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [BenefitProvidersController, BenefitReportController],
  providers: [
    ConfigScope,
    BenefitProvidersService,
    BenefitProvidersMapper,
    BenefitReportService,
    BenefitReportMapper,
    BenefitCardUsesService,
  ],
  exports: [BenefitCardUsesService],
})
export class BenefitCardsModule {}
