import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AuthModule } from '../../auth/auth.module'
import { SalesModule } from '../../sales/sales.module'
import { ConfigScope } from '../../tenancy/config-scope'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { CompanyController } from './company.controller'
import { CompanyMapper } from './company.mapper'
import { CompanyService } from './company.service'

/** `CompanyService.isComplete` is the gate payments reads (payments design §2.10). */
@Module({
  imports: [AuditModule, AuthModule, SalesModule, TenancyModule],
  controllers: [CompanyController],
  providers: [ConfigScope, CompanyService, CompanyMapper],
  exports: [CompanyService],
})
export class CompanyModule {}
