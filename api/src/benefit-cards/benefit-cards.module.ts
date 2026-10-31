import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { BenefitProvidersController } from './providers/benefit-providers.controller'
import { BenefitProvidersMapper } from './providers/benefit-providers.mapper'
import { BenefitProvidersService } from './providers/benefit-providers.service'

/**
 * Benefit cards (benefit-cards design §4): owns providers, coverage, uses and the report, and never writes a booking.
 * T1 lays the schema and the pure coverage, T2 the providers; T3–T5 add their controllers and services here.
 */
@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [BenefitProvidersController],
  providers: [ConfigScope, BenefitProvidersService, BenefitProvidersMapper],
})
export class BenefitCardsModule {}
