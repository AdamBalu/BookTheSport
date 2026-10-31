import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AuthModule } from '../../auth/auth.module'
import { ConfigScope } from '../../tenancy/config-scope'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { CreditSettingsController } from './credit-settings.controller'
import { CreditSettingsMapper } from './credit-settings.mapper'
import { CreditSettingsService } from './credit-settings.service'

@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [CreditSettingsController],
  providers: [ConfigScope, CreditSettingsService, CreditSettingsMapper],
})
export class CreditSettingsModule {}
