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

/**
 * Benefit cards (benefit-cards design §4): owns providers, coverage, uses and the report, and never writes a booking.
 * T1 lays the schema and the pure coverage, T2 the providers, T5 the report; T3 and T4 add theirs here.
 */
@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [BenefitProvidersController, BenefitReportController],
  providers: [ConfigScope, BenefitProvidersService, BenefitProvidersMapper, BenefitReportService, BenefitReportMapper],
})
export class BenefitCardsModule {}
