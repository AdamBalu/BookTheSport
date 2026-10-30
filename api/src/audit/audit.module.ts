import { Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { AuditService } from './audit.service'
import { PersonalDataAccessService } from './personal-data-access.service'

/** The audit log (XC-26, ADR-0028 draft) and the personal-data view log (XC-16, ADR draft C). */
@Module({
  imports: [AuthModule, TenancyModule],
  providers: [AuditService, PersonalDataAccessService],
  exports: [AuditService, PersonalDataAccessService],
})
export class AuditModule {}
